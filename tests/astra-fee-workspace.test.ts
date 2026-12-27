import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {displayRupees,feeEventDate,formatFeeDate,reviewQueueSummary,filterFeeQueue} from '../src/components/common/feeWorkspaceModel';
import {getSubjectPricingSettings,updateSubjectPricingSettings} from '../src/lib/subjectEnrollmentService';

test('fee history uses actual changed_at and PKT; unverified values are not fabricated',()=>{
 assert.equal(feeEventDate({changed_at:'2026-12-31T19:00:00Z',created_at:'2026-12-01T00:00:00Z'}),'2026-12-31T19:00:00Z');
 assert.match(formatFeeDate('2026-12-31T19:00:00Z'),/Jan.*2027|2027.*Jan/);
 assert.equal(feeEventDate({changed_at:'bogus'}),null);
 assert.equal(formatFeeDate(null),'Not available');
 assert.equal(displayRupees(undefined),'Not available');
 assert.equal(displayRupees(3000),'PKR 3,000');
});
test('queue counts only actual receipts; empty search does not imply no pending payments',()=>{
 const rows=[{proof_url:'/actual',proof_uploaded_at:'2026-12-26T10:00:00Z',board_id:'fbise',full_name:'Student one'},{proof_url:null,board_id:'punjab',full_name:'Student two'}];
 assert.deepEqual(reviewQueueSummary(rows,false),{pending:null,withReceipt:null,manual:null,oldestReceipt:null});
 assert.deepEqual(reviewQueueSummary(rows,true),{pending:2,withReceipt:1,manual:1,oldestReceipt:'2026-12-26T10:00:00Z'});
 assert.equal(filterFeeQueue(rows,'one','fbise').length,1);
 assert.equal(filterFeeQueue(rows,'absent','all').length,0);
});
test('strict shared pricing failures never report local-only saves or modify cached pricing',async()=>{
 const existingFetch=globalThis.fetch;
 const priorStorage=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 let writes=0;
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>JSON.stringify({per_subject_fee:1000,auto_upgrade_threshold:3}),setItem:()=>{writes++}}});
 try{
  globalThis.fetch=async()=>new Response('missing',{status:404});
  await assert.rejects(getSubjectPricingSettings(true),/Shared subject pricing/);
  assert.deepEqual(await getSubjectPricingSettings(),{per_subject_fee:1000,auto_upgrade_threshold:3});
  await assert.rejects(updateSubjectPricingSettings({per_subject_fee:1200,auto_upgrade_threshold:4},true,async()=> 'fixture-token'),/not confirmed/);
  assert.equal(writes,0);
  globalThis.fetch=async()=>Response.json({success:true,settings:{per_subject_fee:1100,auto_upgrade_threshold:4}});
  await assert.rejects(updateSubjectPricingSettings({per_subject_fee:1200,auto_upgrade_threshold:4},true,async()=> 'fixture-token'),/not confirmed/);assert.equal(writes,0);
  globalThis.fetch=async()=>Response.json({success:true,settings:{per_subject_fee:1200,auto_upgrade_threshold:4}});
  assert.deepEqual(await updateSubjectPricingSettings({per_subject_fee:1200,auto_upgrade_threshold:4},true,async()=> 'fixture-token'),{per_subject_fee:1200,auto_upgrade_threshold:4});assert.equal(writes,1);
 }finally{globalThis.fetch=existingFetch;if(priorStorage)Object.defineProperty(globalThis,'localStorage',priorStorage);else delete (globalThis as any).localStorage;}
});
test('retained receipt safeguards and role-scoped controls in the Astra fee layout',()=>{
 const student=readFileSync('src/pages/student/StudentCheckoutPage.tsx','utf8'),admin=readFileSync('src/pages/admin/AdminFeesPage.tsx','utf8');
 assert.match(student,/canSubmitTuitionProof\(currentStatus\)/);
 assert.match(student,/maySubmit && <div id="tuition-proof-entry"/);
 assert.match(student,/feeConfig\.paymentDetailsVerified/);
 assert.match(student,/getFeeAuditLogs\(profile.id,true\)/);
 assert.match(student,/!receiptFile && needsReplacementProof\(feeStatus\)/);
 assert.match(student,/profile\?\.id\|\|'signed-out'/);
 assert.match(admin,/handleApprovePayment\(sId,note,item.review_snapshot\)/);
 assert.match(admin,/onReject=\{\(id,reason\)=>handleRejectPayment\(id,reason,item.review_snapshot\)\}/);
 assert.match(admin,/getSubjectPricingSettings\(true\)/);
 assert.match(admin,/disabled=\{savingSubjectPricing\|\|Boolean\(queryErrors.pricing\)\}/);
 assert.doesNotMatch(admin,/setWhatsappNum\('\d/);
 assert.match(admin,/onSubmit=\{handleSaveAllClassFees\}/);
 assert.match(admin,/onSubmit=\{handleSaveConfig\}/);
 assert.match(readFileSync('src/components/common/fee-workspace.css','utf8'),/prefers-reduced-motion/);
});
