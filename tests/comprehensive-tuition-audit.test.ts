import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculateSubjectEnrollmentFee } from '../src/lib/subjectEnrollmentService';
import { individualSubjectQuote, monthlyDefaultFee, subjectRate, admissionsWhatsApp, ADMISSIONS_WHATSAPP_NUMBER, validateSubjectSettings } from '../src/lib/tuitionPolicy';
import { POLICY_CONTACTS } from '../src/config/policies';
import { parseEnrollmentSelection, selectionSearch, rememberEnrollment, readEnrollment, clearEnrollment, rememberPricingView, readPricingView } from '../src/lib/enrollmentSelection';
import { overlapsRegistration } from '../src/components/home/tangoCollision';
import { handleFeeSettings } from '../functions/api/fee-settings';

test('monthly published defaults and full per-subject prices, explicit packages preserved',()=>{
  assert.equal(monthlyDefaultFee('9','fbise'),3000);
  assert.equal(monthlyDefaultFee('Grade 12','punjab'),4000);
  assert.equal(monthlyDefaultFee('10','ielts','Academic'),2500);
  assert.equal(monthlyDefaultFee('12','ielts','General Training'),3000);
  assert.equal(monthlyDefaultFee('IELTS','ielts','General Training'),3000);
  assert.match(readFileSync('src/pages/student/StudentCheckoutPage.tsx','utf8'),/resolveGradeFeeConfig\(grade, classId, boardId, profile\.stream/);
  const base={baseClassFee:3000,boardId:'fbise',enrollmentMode:'custom' as const};
  assert.equal(calculateSubjectEnrollmentFee({...base,selectedSubjects:['Physics']}).fee,1000);
  assert.equal(calculateSubjectEnrollmentFee({...base,selectedSubjects:['Physics','Biology']}).fee,2000);
  assert.equal(calculateSubjectEnrollmentFee({...base,selectedSubjects:['Physics','Biology','Chemistry']}).fee,3000);
  assert.equal(calculateSubjectEnrollmentFee({...base,selectedSubjects:['Physics','Biology','Chemistry','Mathematics']}).fee,4000);
  assert.equal(calculateSubjectEnrollmentFee({...base,selectedSubjects:['Physics','Biology','Chemistry','Mathematics']}).plan_type,'custom');
  assert.equal(calculateSubjectEnrollmentFee({...base,selectedSubjects:[],enrollmentMode:'custom'}).fee,0);
  assert.equal(calculateSubjectEnrollmentFee({...base,selectedSubjects:['Physics','Biology'],enrollmentMode:'all'}).fee,3000);
  assert.equal(calculateSubjectEnrollmentFee({...base,selectedSubjects:['Physics',' physics ','Biology']}).subjectCount,2);
  assert.equal(calculateSubjectEnrollmentFee({...base,boardId:'olevel',selectedSubjects:['Physics','Biology'],perSubjectFee:1500,enrollmentMode:'all'}).fee,10000);
  assert.equal(calculateSubjectEnrollmentFee({...base,boardId:'alevel',selectedSubjects:['Physics','Biology','Chemistry']}).fee,19500);
  assert.equal(subjectRate('fbise',1700),1700);
  assert.equal(individualSubjectQuote(['Physics','Biology'],1700).fee,3400);
  assert.equal(calculateSubjectEnrollmentFee({...base,boardId:'ielts',selectedSubjects:['Reading','Writing']}).fee,3000);
});

test('verified admissions number is valid Pakistani international length; authored contact surfaces do not contain bad legacy number',()=>{
  assert.match(ADMISSIONS_WHATSAPP_NUMBER,/^923\d{9}$/);
  assert.equal(POLICY_CONTACTS.whatsappHref,admissionsWhatsApp());
  assert.equal(new URL(admissionsWhatsApp('Admissions & fees?')).searchParams.get('text'),'Admissions & fees?');
  for(const file of ['src/pages/public/LoginPage.tsx','src/components/layout/Footer.tsx','src/components/layout/Navbar.tsx','src/components/student/registration/StudentRegistrationV2.tsx','src/components/ui/ContactModal.tsx','src/components/seo/JsonLdSchema.tsx','index.html'])
    assert.doesNotMatch(readFileSync(file,'utf8'),/9230586969050/);
});

test('comparison preserves curriculum and selected subjects without trusting URL prices',()=>{
  const initial=parseEnrollmentSelection(new URLSearchParams('board=fbise&grade=9&stream=Biology&mode=custom&subject=Physics&subject=Biology&subject=unapproved&fee=1'));
  assert.ok(initial); assert.deepEqual(initial.subjects,['Physics','Biology']);
  assert.deepEqual(parseEnrollmentSelection(new URLSearchParams(selectionSearch(initial))),initial);
  const cache=new Map<string,string>();
  const prior=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{setItem:(k:string,v:string)=>cache.set(k,v),getItem:(k:string)=>cache.get(k),removeItem:(k:string)=>cache.delete(k)}});
  try{
    rememberEnrollment(initial);
    assert.deepEqual(readEnrollment(new URLSearchParams()),initial);
    assert.equal(readEnrollment(new URLSearchParams('board=invalid&grade=9')),null);
    rememberPricingView(initial);
    clearEnrollment(); assert.equal(readEnrollment(new URLSearchParams()),null);
    assert.deepEqual(readPricingView(),initial);
  }finally{if(prior)Object.defineProperty(globalThis,'sessionStorage',prior);else delete (globalThis as any).sessionStorage;}
});

test('mascot footprint includes controls independently and avoids adjacent CTAs',()=>{
  const cta={left:10,right:355,top:450,bottom:500};
  assert.equal(overlapsRegistration({left:270,right:345,top:350,bottom:426},cta),false);
  assert.equal(overlapsRegistration({left:245,right:357,top:429,bottom:454},cta),true);
  assert.equal(overlapsRegistration({left:270,right:345,top:500,bottom:525},cta),true);
  assert.equal(overlapsRegistration({left:270,right:345,top:530,bottom:555},cta),false);
});

test('worker route exists, shared storage public reads, admin-only writes and invalid/upstream failure fail closed',async()=>{
  assert.match(readFileSync('src/worker.ts','utf8'),/normalizedPath === '\/api\/fee-settings'\) return handleFeeSettings/);
  let saved:unknown=null,writes=0;
  const store={read:async()=>saved,write:async(value:any)=>{saved=value;writes++;return true;}};
  const env={SUPABASE_URL:'https://db.test',SUPABASE_SERVICE_ROLE_KEY:'fixture'};
  const request=(method='GET',token?:string,body?:unknown,origin?:string)=>new Request('https://fixture.test/api/fee-settings',{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(origin?{Origin:origin}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const role=(role:string)=>((()=>({auth:{getUser:async()=>({data:{user:{id:'u'}},error:null})},from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{id:'u',role},error:null})})})})})) as any);
  const payload={per_subject_fee:1700,auto_upgrade_threshold:4};
  assert.deepEqual(await (await handleFeeSettings(request(),env,store,role('student'))).json(),{per_subject_fee:1000,auto_upgrade_threshold:3});
  assert.equal((await handleFeeSettings(request('POST',undefined,payload),env,store,role('admin'))).status,401);
  assert.equal((await handleFeeSettings(request('POST','fixture',payload),env,store,role('student'))).status,403);
  assert.equal((await handleFeeSettings(request('POST','fixture',payload,'https://other.test'),env,store,role('admin'))).status,403);
  assert.equal((await handleFeeSettings(request('POST','fixture',{per_subject_fee:0,auto_upgrade_threshold:3}),env,store,role('admin'))).status,400);
  assert.equal(writes,0);
  const success=await handleFeeSettings(request('POST','fixture',payload),env,store,role('admin'));
  assert.equal(success.status,200);assert.deepEqual(await success.json(),{success:true,settings:payload});
  assert.deepEqual(await (await handleFeeSettings(request(),env,store,role('student'))).json(),payload);
  assert.equal(writes,1);
  assert.equal((await handleFeeSettings(request(),env,{read:async()=>{throw Error('fixture');},write:async()=>false})).status,503);
  saved={per_subject_fee:-1};assert.equal((await handleFeeSettings(request(),env,store)).status,503);
  assert.equal(validateSubjectSettings({per_subject_fee:1200,auto_upgrade_threshold:100}),null);
});
