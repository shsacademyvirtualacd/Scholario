import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createNoticeInboxService,scopeAllowsNotice,isLiveNotice,noticeLocalDateInput,parseNoticeDateInput,noticeActionTarget} from '../src/lib/noticeInbox';
import type {Announcement,Role} from '../src/types';

const owner='account-one',other='account-two',now=Date.parse('2026-12-27T01:00:00Z');
const base:Announcement={id:'notice-general',title:'Notice',body:'Actual school notice',announcement_type:'dashboard',target_roles:['all'],scope:'system',severity:'normal',is_active:true,starts_at:'2026-12-26T00:00:00Z',created_at:'2026-12-26T00:00:00Z',updated_at:'2026-12-26T00:00:00Z'};
const make=(id:string,extra:Partial<Announcement>={}):Announcement=>({...base,id,...extra});
const general=base,own=make('notice-own',{scope:'class',class_id:'grade-9',stream_id:'bio'}),otherClass=make('notice-other',{scope:'class',class_id:'grade-10',stream_id:'bio'}),otherStream=make('notice-stream',{scope:'class',class_id:'grade-9',stream_id:'cs'}),teacherOnly=make('notice-teacher',{target_roles:['teacher']}),publicNotice=make('notice-public',{announcement_type:'public'}),future=make('notice-future',{starts_at:'2026-12-28T00:00:00Z'}),ended=make('notice-ended',{ends_at:'2026-12-26T01:00:00Z'}),inactive=make('notice-paused',{is_active:false});
type FixtureOptions={uid?:string;role?:Role;scopeError?:boolean;readError?:boolean;writeError?:boolean;noCommit?:boolean;foreignRead?:boolean;inactiveTeacher?:boolean;rows?:Announcement[];dismissed?:string[]};
function fixture(opts:FixtureOptions={}){
 const uid=opts.uid||owner,role=opts.role||'student';
 const records=new Map((opts.dismissed||[]).map(id=>[id,{announcement_id:id,user_id:uid,dismissed_at:'2026-12-25T01:00:00Z'}]));
 const reads:any[]=[],writes:any[]=[];
 const all=opts.rows||[general,own,otherClass,otherStream,teacherOnly,publicNotice,future,ended,inactive];
 const db={auth:{getUser:async()=>({data:{user:{id:uid}},error:null})},from(table:string){
  const f:Record<string,any>={};
  let pending:any[]|undefined;
  const q:any={
   select(columns:string){f.columns=columns;return q;},eq(k:string,v:any){f[k]=v;return q;},lte(k:string,v:any){f.lte=[k,v];return q;},
   in(k:string,v:any){f[k]=v;return q;},or(v:string){f.or=v;return q;},order(){return q;},limit(){return q;},
   maybeSingle:async()=>{reads.push({table,...f});return{data:{id:uid,role,class_id:'grade-9',stream_id:'bio'},error:null};},
   upsert(data:any[],options:any){pending=data;writes.push({data,options});return q;},
   then(resolve:any,reject:any){return Promise.resolve().then(()=>{
    reads.push({table,...f});
    if(table==='enrollments')return opts.scopeError?{error:{message:'failure'}}:{data:[{offering:{class_id:'grade-9',stream_id:'bio'}}]};
    if(table==='teachers')return{data:[{id:'teacher-record',user_id:uid,is_active:!opts.inactiveTeacher,directory_archived_at:opts.inactiveTeacher?'2026-12-26':null}]};
    if(table==='roster')return{data:[{profile_id:uid,role:'teacher',class_ids:[],suspended:false}]};
    if(table==='class_offerings')return{data:[{id:'offer-one',class_id:'grade-9',stream_id:'bio',teacher_id:'teacher-record'},{id:'foreign',class_id:'grade-10',stream_id:null,teacher_id:'another-teacher'}]};
    if(table==='announcements')return{data:all.filter(r=>!f.id||f.id.includes(r.id))}; // inject excess rows; client must fail closed
    if(table==='announcement_dismissals'){
      if(pending){if(opts.writeError)return{error:{message:'denied'}};if(!opts.noCommit)for(const r of pending)if(!records.has(r.announcement_id))records.set(r.announcement_id,r);return{error:null};}
      if(opts.readError)return{error:{message:'unavailable'}};
      const res=[...records.values()].filter(x=>f.announcement_id?.includes(x.announcement_id));
      if(opts.foreignRead&&f.announcement_id?.length)res.push({announcement_id:f.announcement_id[0],user_id:other,dismissed_at:new Date(now).toISOString()});
      return {data:res};
    }
    throw Error('unexpected table '+table);
   }).then(resolve,reject);}
  };return q;
 }};
 return{service:createNoticeInboxService(db),records,reads,writes};
}

test('notices remain scoped to own current class, stream, role and available dates',async()=>{
 const f=fixture({dismissed:['notice-ended','notice-paused']});
 const inbox=await f.service.load(owner,'student',now);
 assert.deepEqual(inbox.notices.map(r=>r.id),['notice-general','notice-own','notice-ended','notice-paused']);
 assert.equal(inbox.readStateVerified,true);
 assert.deepEqual(inbox.readIds,['notice-ended','notice-paused']);
 assert.ok(f.reads.some(r=>r.table==='announcements'&&r.or.includes('grade-9')&&!r.or.includes('grade-10')));
 const pending=await f.service.active(owner,'student',now);
 assert.deepEqual(pending.map(r=>r.id),['notice-general','notice-own']);
 const teacher=fixture({role:'teacher'});
 const teacherInbox=await teacher.service.load(owner,'teacher',now);
 assert.deepEqual(teacherInbox.notices.map(r=>r.id),['notice-general','notice-own','notice-teacher']);
 assert.ok(!teacher.reads.some(r=>r.table==='teachers'&&r.user_id!==owner));
 const inactiveTeacher=fixture({role:'teacher',inactiveTeacher:true});const limited=await inactiveTeacher.service.load(owner,'teacher',now);assert.equal(limited.scopeLimited,true);assert.deepEqual(limited.notices.map(r=>r.id),['notice-general','notice-teacher']);
});
test('unknown read state never replays notices; scope failures show system notices only',async()=>{
 for(const opts of [{readError:true},{foreignRead:true}]){
  const f=fixture(opts);const rows=await f.service.load(owner,'student',now);assert.equal(rows.readStateVerified,false);assert.deepEqual(await f.service.active(owner,'student',now),[]);
  await assert.rejects(f.service.acknowledge(owner,'student',[general.id],now));assert.equal(f.writes.length,0);
 }
 const f=fixture({scopeError:true});const r=await f.service.load(owner,'student',now);assert.equal(r.scopeLimited,true);assert.deepEqual(r.notices.map(x=>x.id),[general.id]);
 await assert.rejects(f.service.load(other,'student',now),/Sign in/);
 await assert.rejects(f.service.load(owner,'teacher',now),/verified/);
});
test('own acknowledgement is durable, idempotent, and an ordinary edit does not replay it',async()=>{
 const f=fixture();
 assert.deepEqual(await f.service.acknowledge(owner,'student',[general.id],now),[general.id]);
 assert.equal(f.writes.length,1);assert.equal(f.writes[0].data[0].user_id,owner);assert.equal(f.writes[0].options.ignoreDuplicates,true);
 await f.service.acknowledge(owner,'student',[general.id],now);assert.equal(f.writes.length,1);
 assert.ok(!(await f.service.active(owner,'student',now)).some(r=>r.id===general.id));
 const edited=fixture({rows:[{...general,updated_at:'2026-12-27T00:00:00Z',title:'Edited notice'}],dismissed:[general.id]});
 assert.deepEqual(await edited.service.active(owner,'student',now),[]);
 for(const id of [otherClass.id,otherStream.id,teacherOnly.id,publicNotice.id,ended.id,future.id])await assert.rejects(f.service.acknowledge(owner,'student',[id],now));
 assert.equal(f.writes.length,1);
 const failed=fixture({noCommit:true});await assert.rejects(failed.service.acknowledge(owner,'student',[general.id],now),/not confirmed/);
 const denied=fixture({writeError:true});await assert.rejects(denied.service.acknowledge(owner,'student',[general.id],now),/could not be saved/);
});
test('PKT date input round trips at midnight and links cannot cross into other roles or unsafe schemes',()=>{
 assert.equal(noticeLocalDateInput('2026-12-26T20:30:00Z'),'2026-12-27T01:30');
 assert.equal(parseNoticeDateInput('2026-12-27T01:30'),'2026-12-26T20:30:00.000Z');
 assert.throws(()=>parseNoticeDateInput('2026-02-30T12:00'));
 assert.equal(isLiveNotice(future,now),false);assert.equal(isLiveNotice(ended,now),false);
 assert.deepEqual(noticeActionTarget('/student/tests','student'),{kind:'internal',url:'/student/tests'});
 assert.deepEqual(noticeActionTarget('/test-sessions','student'),{kind:'internal',url:'/student/tests?tab=test-sessions'});
 assert.equal(noticeActionTarget('/admin/fees','student'),null);assert.equal(noticeActionTarget('javascript:alert(1)','student'),null);
 assert.deepEqual(noticeActionTarget('https://meet.google.com/abc','teacher'),{kind:'external',url:'https://meet.google.com/abc'});
});
test('admin ordinary dashboard edits preserve scope and revision; counts and transitions are confirmed',()=>{
 const service=readFileSync('src/lib/announcementService.ts','utf8'),modal=readFileSync('src/components/announcements/DashboardNoticeModal.tsx','utf8'),admin=readFileSync('src/pages/admin/AdminAnnouncementsPage.tsx','utf8'),archive=readFileSync('src/pages/common/AnnouncementInboxPage.tsx','utf8');
 assert.match(service,/delete insertData.scope/);assert.match(service,/eq\('scope',prior.data.scope\)/);assert.match(service,/Class notices cannot become public/);assert.match(service,/delete insertData.updated_at/);assert.match(service,/count:'exact',head:true/);assert.match(service,/dismissal_count:counts.get/);assert.match(service,/remaining.count!==0/);
 assert.match(admin,/noticeLocalDateInput\(Date.now\(\)\)/);assert.match(admin,/parseNoticeDateInput\(formStartsAt\)/);assert.match(admin,/Confirm reset/);assert.doesNotMatch(admin,/dismissal_count \|\| 0/);
 assert.match(modal,/dismissDashboardAnnouncement\(currentAnnouncement.id, userId,role\)/);assert.match(modal,/Account read status could not be synced/);
 assert.match(archive,/key=\{owner\+'\|'\+role\}/);assert.match(archive,/noticeInboxService.acknowledge/);assert.doesNotMatch(archive,/localStorage|pageCache/);
 assert.match(readFileSync('src/pages/common/announcement-inbox.css','utf8'),/prefers-reduced-motion/);
});
