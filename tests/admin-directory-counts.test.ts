import test from 'node:test';
import assert from 'node:assert/strict';
import {registeredStudentCount,teacherIdentity} from '../src/lib/adminDirectory';
test('registered student count uses distinct profile ids and student roles',()=>{
 assert.equal(registeredStudentCount([{id:'a',role:'student'},{id:'a',role:'student'},{id:'b',role:'teacher'},{id:'c',role:'student'}]),2);
});
test('teacher identity is the verified auth user, not faculty row id',()=>{
 const t:any={id:'teacher-row',user_id:'real-user',email:'',is_active:true};
 const roster:any=[{role:'teacher',profile_id:'real-user',email:'staff@example.invalid'}];
 const profiles:any=[{id:'teacher-row',role:'student'},{id:'real-user',role:'teacher',phone:'123'}];
 assert.equal(teacherIdentity(t,roster,profiles).status,'active');
 assert.equal(teacherIdentity(t,roster,profiles).email,'staff@example.invalid');
 assert.equal(teacherIdentity({...t,user_id:null},[],profiles).status,'not_signed_in');
});
