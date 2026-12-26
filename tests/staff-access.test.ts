import test from 'node:test';
import assert from 'node:assert/strict';
import {staffClaimConfirmed} from '../src/features/auth/staffAccess';
import {studentNeedsOnboarding} from '../src/features/auth/studentOnboarding';
test('teacher login requires a verified exact staff receipt, not merely a roster match',()=>{
 assert.equal(staffClaimConfirmed({linked:true,profile_id:'teacher-a',needs_admin_confirmation:false},'teacher-a'),true);
 for(const receipt of [null,{linked:true,profile_id:'teacher-b'},{linked:false,profile_id:'teacher-a'},{linked:true,profile_id:'teacher-a',needs_admin_confirmation:true}]) assert.equal(staffClaimConfirmed(receipt,'teacher-a'),false);
});
test('verified teachers never require student enrollment; ordinary incomplete students do',()=>{
 assert.equal(studentNeedsOnboarding({role:'teacher',onboarding_complete:false,class_id:null,stream:null}),false);
 assert.equal(studentNeedsOnboarding({role:'student',onboarding_complete:false,class_id:null,stream:null}),true);
});
