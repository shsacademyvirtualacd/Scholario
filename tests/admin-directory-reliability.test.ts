import test from 'node:test';
import assert from 'node:assert/strict';
import {readCompleteDirectory,linkedRosterProfile,teacherIdentity,teacherWorkload,registeredStudentCount,mergeRosterDirectory} from '../src/lib/adminDirectory';
import {readFileSync} from 'node:fs';

test('complete directory loads 1007 rows including beyond the old 1000 cap',async()=>{
 const source=Array.from({length:1007},(_,i)=>({id:String(i).padStart(4,'0')}));
 const pages:number[][]=[];
 const data=await readCompleteDirectory((from,to)=>{pages.push([from,to]);return Promise.resolve({count:source.length,data:source.slice(from,to+1),error:null})});
 assert.deepEqual(data,source);assert.equal(pages.length,5);assert.deepEqual(pages.at(-1),[1000,1249]);
 assert.deepEqual(await readCompleteDirectory(()=>Promise.resolve({count:0,data:[],error:null})),[]);
});
test('directory never accepts missing count, duplicate IDs, count drift, partial page or failed data',async()=>{
 const first=Array.from({length:250},(_,i)=>({id:String(i)}));
 const cases=[(f:number)=>({count:null,data:[],error:null}),(f:number)=>({count:2,data:[{id:'a'},{id:'a'}],error:null}),
 (f:number)=>f===0?({count:251,data:first,error:null}):({count:250,data:[],error:null}),
 (f:number)=>f===0?({count:251,data:first,error:null}):({count:251,data:[],error:null}),
 (f:number)=>({count:1,data:null,error:Error('unavailable')}),
 (f:number)=>({count:0,data:[{id:'x'}],error:null}),
 (f:number)=>({count:1,data:[{name:'no ID'}],error:null})];
 for(const fixture of cases)await assert.rejects(readCompleteDirectory((from)=>Promise.resolve(fixture(from) as any)));
 const fees=await readCompleteDirectory(()=>Promise.resolve({count:2,data:[{id:'x',student_id:'a'},{id:'y',student_id:'b'}],error:null}),r=>r.student_id);
 assert.equal(fees.length,2);
 await assert.rejects(readCompleteDirectory(()=>Promise.resolve({count:2,data:[{id:'x',student_id:'a'},{id:'y',student_id:'a'}],error:null}),r=>r.student_id));
});
test('roster identity never substitutes an email or name for a verified profile',()=>{
 const data={s:{id:'s',role:'student',phone:'student'},t:{id:'t',role:'teacher',phone:'teacher'}};
 assert.equal(linkedRosterProfile({profile_id:'s',role:'student'},data)?.phone,'student');
 assert.equal(linkedRosterProfile({profile_id:'s',role:'teacher'},data),null);
 assert.equal(linkedRosterProfile({profile_id:null,role:'student'},data),null);
 assert.equal(registeredStudentCount([data.s,data.t,data.s]),1);
});
test('faculty workload counts only real unique student profiles, verified teacher ID and authentic offering assignments',()=>{
 const teacher:any={id:'teacher-row',user_id:'t',email:'t@example.test',is_active:true};
 const profiles:any=[{id:'t',role:'teacher'},{id:'s',role:'student'},{id:'p',role:'student'},{id:'other-teacher',role:'teacher'}];
 const roster:any=[{profile_id:'t',role:'teacher',email:'t@example.test',class_ids:['o3']}];
 const offerings:any=[{id:'o1',teacher_id:'teacher-row',subject_name:'Math'},{id:'o2',teacher_id:'t',subject_name:'Physics'},{id:'o3',subject_name:'Math'},{id:'o4',teacher_id:'different',subject_name:'Urdu'}];
 const slots:any=[{id:'a',offering_id:'o1'},{id:'a',offering_id:'o1'},{id:'b',offering_id:'o2'},{id:'c',offering_id:'o3',is_deleted:true},{id:'d',offering_id:'o4'}];
 const enrollments:any=[{student_id:'s',offering_id:'o1'},{student_id:'s',offering_id:'o2'},{student_id:'p',offering_id:'o3'},{student_id:'t',offering_id:'o2'},{student_id:'missing',offering_id:'o1'},{student_id:'other-teacher',offering_id:'o1'}];
 const workload=teacherWorkload(teacher,offerings,slots,enrollments,profiles,roster);
 assert.equal(workload.classesCount,2);assert.equal(workload.studentCount,2);
 assert.deepEqual(workload.uniqueSubjects,['Math','Physics']);assert.deepEqual(workload.offerings.map(o=>o.id),['o1','o2','o3']);
 assert.equal(teacherIdentity({...teacher,user_id:'unknown'},roster,profiles).profileId,null);
});
test('actual admin directory pages use strict scoped complete reads, stale guards, and shared faculty workload',()=>{
 const db=readFileSync('src/lib/db.ts','utf8'),faculty=readFileSync('src/pages/admin/TeachersPage.tsx','utf8'),roster=readFileSync('src/pages/admin/RosterManagerPage.tsx','utf8'),table=readFileSync('src/components/admin/teachers/TeacherTable.tsx','utf8'),detail=readFileSync('src/components/admin/teachers/TeacherDetailPanel.tsx','utf8');
 assert.match(db,/export async function getAdminFacultyDirectory[\s\S]*await requireDirectoryAdmin\(owner\)/);
 assert.match(faculty,/seq!==sequence\.current/);assert.match(faculty,/Faculty directory unavailable/);assert.match(faculty,/writing\.current/);
 assert.match(roster,/seq!==directorySequence\.current/);assert.match(roster,/Roster data could not be verified/);assert.match(roster,/beginMutation/);assert.match(roster,/if\(!isActive\)return/);
 assert.doesNotMatch(roster,/Object\.values\(profilesMap\)\.find/);
 assert.doesNotMatch(roster,/getAllOfferings\(\)\.catch\(\(\) => \[\]\)/);
 assert.match(table,/teacherWorkload\(teacher/);assert.doesNotMatch(detail,/getStudentsForTeacher\(|getSlotsForTeacher\(/);
});

test('roster merge marks duplicate links, never invents a role, date or roster profile link',()=>{
 const teachers:any=[{id:'teacher1',user_id:'t',email:'staff@fixture.test',full_name:'Staff',is_active:true},{id:'ghost',user_id:null,email:null,full_name:'Ghost'}];
 const profiles:any=[{id:'t',role:'teacher',full_name:'Staff'}, {id:'p',role:'student',full_name:'Student'}, {id:'new',role:'student',full_name:'New'}];
 const roster:any=[{id:'r1',profile_id:'p',role:'student',class_ids:null,email:'a',full_name:'Student'}, {id:'r2',profile_id:'p',role:'teacher',class_ids:[],email:'b',full_name:'Mismatch'}, {id:'pending',profile_id:null,role:'teacher',class_ids:[],email:'staff@fixture.test',full_name:'Staff'}];
 const merged=mergeRosterDirectory(roster,profiles,teachers,[{id:'o',teacher_id:'teacher1'}]);
 assert.equal(merged.find(r=>r.id==='r1')?.directory_conflict,true);
 assert.equal(merged.find(r=>r.id==='r2')?.role,'teacher');
 assert.deepEqual(merged.find(r=>r.id==='r1')?.class_ids,[]);
 assert.equal(merged.find(r=>r.id==='new')?.directory_only,true);
 assert.equal(merged.find(r=>r.id==='new')?.created_at,'');
 assert.equal(merged.find(r=>r.id==='pending')?.profile_id,null);
 assert.equal(merged.find(r=>r.id==='ghost')?.unlinked_teacher_directory,true);
});
