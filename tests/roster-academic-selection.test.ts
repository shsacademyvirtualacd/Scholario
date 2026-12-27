import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveRosterClass, resolveRosterStream, classForBoardChange, streamForClassChange, rosterPlanSubjects, retainRosterSubjects, rosterPlanError, UNRESOLVED_STREAM } from '../src/lib/rosterAcademicSelection';
const classes=[{id:'p10',board_id:'punjab',grade:'10'},{id:'f10',board_id:'fbise',grade:'10'},{id:'f11',board_id:'fbise',grade:'11'}];
const streams=[{id:'p10b',class_id:'p10',name:'Biology'},{id:'f10b',class_id:'f10',name:'Biology'},{id:'f11m',class_id:'f11',name:'Pre-Medical'},{id:'f11ics',class_id:'f11',name:'ICS'}];
const map=[{stream_id:'f10b',subject_id:'bio'},{stream_id:'f10b',subject_id:'eng'},{stream_id:'f11m',subject_id:'bio'},{stream_id:'f11ics',subject_id:'math'},{stream_id:'f11ics',subject_id:'cs'},{stream_id:'f11ics',subject_id:'eng'}];
const offering=(id:string,class_id:string,stream_id:string|null,subject_id:string,subject_name:string)=>({id,class_id,stream_id,subject_id,subject_name,teacher_id:null,created_at:''});
const offerings=[offering('x','p10',null,'eng','English'),offering('b','f10','f10b','bio','Biology'),offering('f','f10',null,'eng','English'),offering('m','f11','f11m','bio','Biology'),offering('math','f11','f11ics','math','Mathematics'),offering('cs','f11','f11ics','cs','Computer Science'),offering('eng','f11',null,'eng','English'),offering('duplicate','f11','f11ics','eng','English'),offering('bad','f11',null,'bio','Biology')];
test('General profile stays General, rather than first Biology stream; class resolves its own board',()=>{
 assert.equal(resolveRosterClass(classes,'p10',['f10'])?.board_id,'punjab');
 assert.equal(resolveRosterStream('p10',streams,null,'General Stream'),'');
 assert.equal(resolveRosterStream('p10',streams,null,'Biology'),'p10b');
 assert.equal(resolveRosterStream('p10',streams,'unknown','unmapped'),UNRESOLVED_STREAM);
 assert.deepEqual(rosterPlanSubjects('p10','',streams,map,offerings),['English']);
});
test('changing boards retains grade when exact and class changes do not auto-pick first stream',()=>{
 assert.equal(classForBoardChange(classes,'fbise','p10'),'f10');
 assert.equal(streamForClassChange('f10',streams,'p10b'),'f10b');
 assert.equal(streamForClassChange('f11',streams,'f10b'),UNRESOLVED_STREAM);
 assert.deepEqual(rosterPlanSubjects('f11',UNRESOLVED_STREAM,streams,map,offerings),[]);
});
test('ICS only lists exact mapped offerings; stale biology dropped, common English retained',()=>{
 const available=rosterPlanSubjects('f11','f11ics',streams,map,offerings);
 assert.deepEqual(available,['Computer Science','English','Mathematics']);
 assert.deepEqual(retainRosterSubjects(['Biology','english','Chemistry'],available),['English']);
 assert.equal(rosterPlanError('custom',['English','Biology'],available)?.includes('no longer'),true);
 assert.equal(rosterPlanError('custom',['Mathematics','Computer Science'],available),null);
 assert.notEqual(rosterPlanError('custom',[],available),null);
 assert.deepEqual(rosterPlanSubjects('f10','f11ics',streams,map,offerings),[]);
});
test('actual Grade 10 Biology mapped choices are allowed without using static taxonomy argument order',()=>{
 const available=rosterPlanSubjects('f10','f10b',streams,map,offerings);
 assert.deepEqual(available,['Biology','English']);
 assert.equal(rosterPlanError('custom',['Biology','English'],available),null);
});
