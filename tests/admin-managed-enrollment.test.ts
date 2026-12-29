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
 assert.match(registration,/suggestedPlan = profile\?\.id===user\?\.id && profile\?\.class_id \?/);
 assert.match(registration,/managedAcademic\s*\? \{\} : \{/);
 assert.match(registration,/if \(!assignedPlan\?\.classId\) await completeStudentOnboarding/);
 assert.match(db,/School-assigned academic plan must be preserved/);
 assert.match(auth,/!prof\.admin_academic_plan_managed_at && !prof\.plan_type && !prof\.subjects/);
});

test('registration taxonomy load cannot overwrite an assigned board, class or stream',()=>{
 const page=readFileSync('src/pages/public/UnregisteredPage.tsx','utf8');
 assert.match(page,/selectedBoardId=assignedPlan\?\.classId&&assignedPlan\.boardId\?assignedPlan\.boardId:localBoardId/);
 assert.match(page,/selectedClassId=assignedPlan\?\.classId\|\|localClassId/);
 assert.match(page,/selectedStreamId=assignedPlan\?\.classId\?assignedPlan\.streamId\|\|null:localStreamId/);
 const fetch=page.slice(page.indexOf('// Fetch taxonomy only.'),page.indexOf('// Helper to resolve available subjects'));
 assert.doesNotMatch(fetch,/setSelectedClassId|setSelectedBoardId|setSelectedStreamId/);
 assert.match(page,/firstAssigned&&!prefillReady/);
});

test('first-time assigned plan is a suggestion; only verified one-time transaction updates enrollment',()=>{
 const page=readFileSync('src/pages/public/UnregisteredPage.tsx','utf8');
 assert.match(page,/firstAssigned=Boolean\(needsOnboarding&&suggestedPlan\?\.classId\)/);
 assert.match(page,/assignedPlan=firstAssigned\?undefined:suggestedPlan/);
 assert.match(page,/fetch\('\/api\/first-registration'/);
 assert.match(page,/if\(!receipt.ok\|\|result\?\.saved!==true\)throw/);
 const route=readFileSync('functions/api/first-registration.ts','utf8');
 assert.match(route,/auth.getUser\(token\)/);
 assert.match(route,/p_student_id:uid/);
 const sql=readFileSync('supabase/migrations/20261229130000_first_registration_choice.sql','utf8');
 assert.match(sql,/pr.onboarding_complete is true then raise exception/);
 assert.match(sql,/admin_academic_plan_managed_at=clock_timestamp\(\)/);
 assert.match(sql,/update public.enrollments set retired_at=clock_timestamp\(\)/);
 assert.match(sql,/selected plan exceeds the paid subject package/i);
 assert.doesNotMatch(sql,/delete from public\.(enrollments|fee_statuses|profiles|roster)/i);
 assert.match(sql,/REVOKE ALL ON FUNCTION public.sch_complete_assigned_first_registration.*FROM PUBLIC,anon,authenticated/);
});
