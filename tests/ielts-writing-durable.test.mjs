import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import fs from 'node:fs';
let rpcResponse={data:null,error:{message:'fixture unavailable'}}, rpcCalls=[];
let selectResponse={data:[],error:null}, calls=[];
globalThis.__ieltsMock={
 rpc:async(name,args)=>{rpcCalls.push([name,args]);return rpcResponse},
 from:(t)=>{const q=new Proxy({}, {get(_,k){if(k==='then')return resolve=>Promise.resolve(selectResponse).then(resolve);return (...a)=>{calls.push([t,k,a]);return q}}});return q},
};
const local=new Map();
globalThis.localStorage={getItem:k=>local.get(k)??null,setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)};
const out=await build({entryPoints:['src/lib/ieltsWritingService.ts'],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent',
plugins:[{name:'mock',setup(b){b.onResolve({filter:/^\.\/supabase$/},()=>({path:'supabase',namespace:'mock'}));b.onResolve({filter:/^\.\/db$/},()=>({path:'db',namespace:'mock'}));b.onLoad({filter:/^supabase$/,namespace:'mock'},()=>({contents:'export const supabase=globalThis.__ieltsMock;',loader:'js'}));b.onLoad({filter:/^db$/,namespace:'mock'},()=>({contents:'export const isSubjectAuthorizedForTeacher=(s,t)=>t?.hasIelts===true&&t?.isAssigned===true;',loader:'js'}));}}]});
const {submitIELTSWriting,getStudentIELTSWritingSubmissions,getAllIELTSWritingSubmissions,gradeIELTSWritingSubmission,readIELTSDraft,writeIELTSDraft,clearIELTSDraft,getLegacyIELTSWriting}=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
const input={id:'id1',student_id:'student1',prompt_id:'prompt',prompt_title:'Title',prompt_category:'Academic',prompt_text:'Prompt',student_response:'ten words as an isolated fixture to verify persistence output',student_stream:'Academic',time_spent_seconds:10};
test('failed IELTS insert cannot become submitted or silently succeed; retry uses same ID',async()=>{
 rpcResponse={data:null,error:{message:'fail'}};
 await assert.rejects(submitIELTSWriting(input),/fail/);
 rpcResponse={data:{id:'id1',student_id:'student2',prompt_id:'prompt',student_response:input.student_response,status:'submitted'},error:null};
 await assert.rejects(submitIELTSWriting(input),/not confirmed/);
 rpcResponse={data:{id:'id1',student_id:'student1',prompt_id:'prompt',student_response:input.student_response,status:'submitted'},error:null};
 assert.equal((await submitIELTSWriting(input)).id,'id1');
 assert.equal(rpcCalls.at(-1)[1].p_id,'id1');assert.ok(!('student_id' in rpcCalls.at(-1)[1]));
});
test('legacy local-only answers remain owner-scoped and are not teacher history',async()=>{
 local.set('scholario_ielts_writing_submissions',JSON.stringify([{id:'old1',student_id:'student1',student_response:'old draft'},{id:'old2',student_id:'student2',student_response:'other draft'}]));
 selectResponse={data:[{id:'verified',student_id:'student1'}],error:null};
 assert.deepEqual((await getStudentIELTSWritingSubmissions('student1')).map(r=>r.id),['verified']);
 assert.deepEqual(getLegacyIELTSWriting('student1').map(r=>r.id),['old1']);
 assert.deepEqual((await getAllIELTSWritingSubmissions({role:'admin'})).map(r=>r.id),['verified']);
 await assert.rejects(getAllIELTSWritingSubmissions({role:'teacher',teacherScope:null}),/access required/);
 selectResponse={data:null,error:{message:'history failure'}};
 await assert.rejects(getStudentIELTSWritingSubmissions('student1'),/history failure/);
});
test('drafts stay distinct by account and prompt, and only matching receipt clears them',()=>{
 writeIELTSDraft('student1','prompt1',{id:'a',text:'first',seconds:10});
 writeIELTSDraft('student1','prompt2',{id:'b',text:'second',seconds:20});
 writeIELTSDraft('student2','prompt1',{id:'c',text:'other',seconds:30});
 assert.equal(readIELTSDraft('student1','prompt1').text,'first');
 clearIELTSDraft('student1','prompt1','wrong');assert.equal(readIELTSDraft('student1','prompt1').id,'a');
 clearIELTSDraft('student1','prompt1','a');assert.equal(readIELTSDraft('student1','prompt1'),null);
 assert.equal(readIELTSDraft('student1','prompt2').text,'second');
 assert.equal(readIELTSDraft('student2','prompt1').text,'other');
});
test('failed or spoofed grade never reports published; exact server receipt required',async()=>{
 const grade={teacher_id:'teacher1',role:'teacher',teacherScope:{hasIelts:true,isAssigned:true},overall_band:7,task_achievement_band:7,coherence_cohesion_band:7,lexical_resource_band:7,grammatical_accuracy_band:7,teacher_feedback:'Fixture'};
 rpcResponse={data:null,error:{message:'save fails'}};
 await assert.rejects(gradeIELTSWritingSubmission('sub',grade),/save fails/);
 rpcResponse={data:{id:'sub',teacher_id:'teacher2',status:'graded',...grade},error:null};
 rpcResponse.data.teacher_id='wrong';
 await assert.rejects(gradeIELTSWritingSubmission('sub',grade),/not confirmed/);
 rpcResponse.data.teacher_id='teacher1';
 assert.equal((await gradeIELTSWritingSubmission('sub',grade)).status,'graded');
 assert.ok(!('teacher_id' in rpcCalls.at(-1)[1]));
});
test('UI restores prompt-specific drafts, distinguishes missing history and does not show old cache as published',()=>{
 const student=fs.readFileSync('src/components/ielts/IELTSWritingCenter.tsx','utf8');
 const teacher=fs.readFileSync('src/components/ielts/TeacherIELTSWritingGrading.tsx','utf8');
 assert.match(student,/readIELTSDraft\(studentId,prompt.id\)/);
 assert.match(student,/not verified as submitted/);
 assert.match(student,/key=\{studentId\}/);
 assert.match(teacher,/key=\{user.id\}/);
 assert.match(teacher,/return normRole === 'teacher' && isSubjectAuthorizedForTeacher/);
});
