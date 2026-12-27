import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {safeInbox,groupInbox,filterInbox,notificationDestination,notificationTime,notificationCategory} from '../src/lib/notificationWorkspaceModel';
import type {NotificationRow} from '../src/lib/db';
const make=(id:string,overrides:Partial<NotificationRow>={}):NotificationRow=>({id,recipient_id:'one',is_read:false,created_at:'2026-12-26T20:30:00Z',type:'announcement',title:'Actual notice',...overrides});
test('inbox contains only own recent records; dedupes and preserves latest-first ordering',()=>{
 const rows=[make('old',{created_at:'2026-12-26T17:00:00Z'}),make('foreign',{recipient_id:'two'}),make('new'),make('new',{is_read:true}),make('legacy',{recipient_id:undefined,user_id:'one',created_at:'2026-12-26T19:00:00Z'})];
 assert.deepEqual(safeInbox(rows,'one').map(x=>x.id),['new','legacy','old']);assert.equal(safeInbox(rows,'one')[0].is_read,true);
 assert.equal(safeInbox(Array.from({length:56},(_,i)=>make(String(i))),'one').length,50);
 assert.equal(safeInbox(rows,'').length,0);
});
test('Today and Earlier are Pakistan calendar days, including midnight boundary',()=>{
 const now=Date.parse('2026-12-26T20:00:00Z');
 const rows=[make('today',{created_at:'2026-12-26T19:00:00Z'}),make('earlier',{created_at:'2026-12-26T18:59:59Z'}),make('bad',{created_at:'not-a-date'})];
 assert.deepEqual(groupInbox(rows,now).today.map(r=>r.id),['today']);assert.deepEqual(groupInbox(rows,now).earlier.map(r=>r.id),['earlier','bad']);
 assert.equal(notificationTime('2026-12-26T19:59:30Z',now),'Just now');assert.equal(notificationTime('invalid',now),'Time unavailable');
 const data=[make('a'),make('b',{type:'class_reminder'}),make('c',{is_read:true})];
 assert.deepEqual(filterInbox(data,'unread').map(x=>x.id),['a','b']);assert.deepEqual(filterInbox(data,'classes').map(x=>x.id),['b']);assert.equal(notificationCategory(make('payment',{type:'payment_review'})),'payment');
});
test('notification targets stay in correct role workspace, external links require HTTPS',()=>{
 const route=(url:string,role:'teacher'|'admin'|'student'='student',type='announcement')=>notificationDestination(make('n',{url,type}),role);
 assert.deepEqual(route('/admin/schedule','teacher','class_started'),{kind:'internal',url:'/teacher/schedule'});
 assert.deepEqual(route('/teacher#live-link-editor-abc','teacher','teacher_reminder'),{kind:'internal',url:'/teacher#live-link-editor-abc'});
 assert.deepEqual(route('','admin','payment_review'),{kind:'internal',url:'/admin/fees'});
 assert.deepEqual(route('','student','exam_reminder'),{kind:'internal',url:'/student/tests'});
 assert.deepEqual(route('/student/tests'),{kind:'internal',url:'/student/tests'});
 assert.deepEqual(route('/teacher/profile'),{kind:'internal',url:'/student/announcements'});
 assert.deepEqual(route('//external.example/path'),{kind:'internal',url:'/student/announcements'});
 assert.deepEqual(route('javascript:alert(1)'),{kind:'internal',url:'/student/announcements'});
 assert.deepEqual(route('https://meet.google.com/example'),{kind:'external',url:'https://meet.google.com/example'});
 assert.deepEqual(route('https://scholario.me/student/notes'),{kind:'internal',url:'/student/notes'});
});
test('inbox and bell reject stale requests and false delete success; permission is not delivery confirmation',()=>{
 const inbox=readFileSync('src/pages/common/NotificationsPage.tsx','utf8'),bell=readFileSync('src/components/common/NotificationBell.tsx','utf8'),banner=readFileSync('src/components/student/NotificationPermissionBanner.tsx','utf8');
 assert.match(inbox,/key=\{owner\+'\|'\+role\}/);assert.match(inbox,/request!==generation.current/);assert.match(inbox,/delete\(\).eq\('id',row.id\)/);assert.match(inbox,/data\?\.id!==row.id/);assert.match(inbox,/getNotificationsForUser\(owner\)/);
 assert.match(inbox,/Inbox unavailable/);assert.match(inbox,/Showing the latest 50/);assert.doesNotMatch(inbox,/Live Now|RefreshCw/);
 assert.match(bell,/safeInbox\(data,owner\)/);assert.match(bell,/request!==fetchGeneration.current/);assert.doesNotMatch(bell,/backupNotifications/);
 assert.match(banner,/await subscribeUserToPush\(\{id:owner,role\},true\)/);assert.match(banner,/if\(!subscription\)throw/);assert.match(banner,/identity.data.user\?\.id!==owner/);assert.doesNotMatch(banner,/<X\b/);
 assert.match(readFileSync('src/pages/common/notification-workspace.css','utf8'),/prefers-reduced-motion/);
});
