import test from 'node:test';
import assert from 'node:assert/strict';
import { getEnrolledSubjectsForStudent } from '../src/lib/taxonomy';
import {readFileSync} from 'node:fs';

test('managed full-plan display uses active actual offerings, never retired subject or local stale cache',()=>{
 const profile={id:'fixture',plan_type:'all',admin_academic_plan_managed_at:'2026-12-27',subjects:null};
 const source=[{offering:{subject_name:'Biology'},retired_at:'2026-12-27'},{offering:{subject_name:'Mathematics'}},{subject_name:'Computer Science'}];
 assert.deepEqual(getEnrolledSubjectsForStudent(profile,source),['Computer Science','Mathematics']);
 assert.deepEqual(getEnrolledSubjectsForStudent(profile,[]),[]);
 assert.deepEqual(getEnrolledSubjectsForStudent({...profile,plan_type:'custom',subjects:['English']},source),['English']);
});
test('managed registration keeps verified school plan and old client cannot route to direct fallback after locked plan error',()=>{
 const registration=readFileSync('src/pages/public/UnregisteredPage.tsx','utf8'),db=readFileSync('src/lib/db.ts','utf8'),auth=readFileSync('src/features/auth/AuthContext.tsx','utf8');
 assert.match(registration,/managedAcademic\s*&&\s*profile\s*\?/);
 assert.match(registration,/managedAcademic\s*\? \{\} : \{/);
 assert.match(registration,/if \(!assignedPlan\?\.classId\) await completeStudentOnboarding/);
 assert.match(db,/School-assigned academic plan must be preserved/);
 assert.match(auth,/!prof\.admin_academic_plan_managed_at && !prof\.plan_type && !prof\.subjects/);
});
