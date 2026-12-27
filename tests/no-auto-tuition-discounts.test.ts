import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {calculateSubjectEnrollmentFee} from '../src/lib/subjectEnrollmentService';
import {individualSubjectQuote,subjectRate,monthlyDefaultFee,validateSubjectSettings} from '../src/lib/tuitionPolicy';

const subjects=['Physics','Biology','Chemistry','Mathematics','English','Urdu','Islamiyat','Pakistan Studies','Computer Science','Statistics','Economics'];
test('all custom subject selections charge exact distinct count × rate instead of automatic package or discount',()=>{
 for (const board of ['fbise','punjab','sindh','kpk','balochistan','olevel','alevel']) {
  const rate=subjectRate(board,1000);
  for(const threshold of [1,3,4,10]) for(let count=1;count<=subjects.length;count++){
   const quote=calculateSubjectEnrollmentFee({baseClassFee:monthlyDefaultFee('9',board),boardId:board,selectedSubjects:subjects.slice(0,count),enrollmentMode:'custom',threshold});
   assert.equal(quote.fee,rate*count);
   assert.equal(quote.finalFee,rate*count);
   assert.equal(quote.rawFee,rate*count);
   assert.equal(quote.discountAmount,0);
   assert.equal(quote.discountPercent,0);
   assert.equal(quote.plan_type,'custom');
   assert.equal(quote.isAutoUpgraded,false);
  }
 }
 assert.equal(individualSubjectQuote(['Physics',' Physics ','Biology'],1000).fee,2000);
 assert.equal(calculateSubjectEnrollmentFee({baseClassFee:3000,selectedSubjects:['Physics','Biology'],boardId:'fbise',enrollmentMode:'custom',isAllPlanDirectlySelected:true,threshold:1}).fee,2000);
});
test('explicit full-subject fees, IELTS and individually-priced Cambridge remain unchanged',()=>{
 for(const [grade,base] of [['9',3000],['12',4000]] as const){
  const quote=calculateSubjectEnrollmentFee({baseClassFee:monthlyDefaultFee(grade,'fbise'),boardId:'fbise',selectedSubjects:subjects,enrollmentMode:'all',threshold:1});
  assert.equal(quote.fee,base);assert.equal(quote.plan_type,'all');
 }
 const ielts=calculateSubjectEnrollmentFee({boardId:'ielts',baseClassFee:2500,selectedSubjects:['Speaking','Listening'],enrollmentMode:'custom'});
 assert.equal(ielts.fee,2500);assert.equal(ielts.plan_type,'all');
 assert.equal(calculateSubjectEnrollmentFee({boardId:'olevel',baseClassFee:5000,selectedSubjects:['Physics','Biology'],enrollmentMode:'all'}).fee,10000);
 assert.equal(calculateSubjectEnrollmentFee({boardId:'alevel',baseClassFee:6500,selectedSubjects:['Physics','Biology'],enrollmentMode:'all'}).fee,13000);
});
test('legacy or malicious fee-settings fields cannot restore automatic discounts',()=>{
 const settings=validateSubjectSettings({per_subject_fee:1700,auto_upgrade_threshold:1,discount_percent:99,discountAmount:1000,automaticDiscount:true,autoUpgrade:true});
 assert.deepEqual(settings,{per_subject_fee:1700,auto_upgrade_threshold:1});
 const quote=calculateSubjectEnrollmentFee({baseClassFee:3000,selectedSubjects:['Physics','Biology'],boardId:'fbise',enrollmentMode:'custom',perSubjectFee:settings!.per_subject_fee,threshold:settings!.auto_upgrade_threshold});
 assert.equal(quote.fee,3400);assert.equal(quote.plan_type,'custom');assert.equal(quote.discountAmount,0);
});
test('active authored UI and AI knowledge no longer promise old discount or automatic package switch',()=>{
 for(const f of ['src/pages/public/UnregisteredPage.tsx','src/pages/public/PlanComparisonPage.tsx','src/components/student/registration/StudentRegistrationV2.tsx','src/components/home/PricingSection.tsx','src/pages/admin/AdminFeesPage.tsx','src/config/policies.ts','src/data/academyKnowledge.ts','src/components/sage/sageThoughtLines.ts']){
  assert.doesNotMatch(readFileSync(f,'utf8'),/5% (?:off|(?:multi-subject )?discount)|multi-subject discount|silent auto-upgrade|Count × Rate\) × 0\.95/i,f);
 }
 assert.match(readFileSync('src/pages/public/PlanComparisonPage.tsx','utf8'),/choosePlan\('custom',selectedSubjects\)/);
 assert.match(readFileSync('src/pages/public/PlanComparisonPage.tsx','utf8'),/choosePlan\('all',availableSubjects\)/);
 const admin=readFileSync('src/pages/admin/AdminFeesPage.tsx','utf8');
 assert.doesNotMatch(admin,/value=\{autoUpgradeThreshold\}/);
 assert.match(admin,/Automatic package switching is disabled/);
});
