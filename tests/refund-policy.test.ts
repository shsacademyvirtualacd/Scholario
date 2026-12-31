import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CURRENT_POLICY_VERSION, FINAL_SALE_DISCLOSURE, FINAL_SALE_SCOPE, getPolicyById, getPolicyByPath } from '../src/config/policies';
import { ACADEMY_KNOWLEDGE_SYSTEM_PROMPT, getPublicGuideLocalAnswer } from '../src/data/academyKnowledge';

test('new and legacy policy routes use one prospective final-sale policy', () => {
  assert.equal(CURRENT_POLICY_VERSION, '2026.2');
  const refund = getPolicyById('refund');
  for (const path of ['/refund', '/refund-policy', '/policies/refund']) assert.equal(getPolicyByPath(path), refund);
  for (const policyId of ['terms','fees','refund'] as const) {
    const content = JSON.stringify(getPolicyById(policyId));
    assert.ok(content.includes(FINAL_SALE_DISCLOSURE));
    assert.ok(content.includes(FINAL_SALE_SCOPE));
    assert.match(content,/December 31, 2026/);
    assert.doesNotMatch(content,/may request a refund within 48 hours|refunds may be requested before/i);
  }
  const content = JSON.stringify(refund);
  assert.match(content,/duplicate transfer, excess amount, or mistaken payment/);
  assert.match(content,/mandatory remedies for defective, damaged, incorrect or undelivered products/);
  assert.match(content,/Previous purchases and existing rights remain/);
  assert.match(content,/no voluntary cooling-off refund window/i);
  assert.equal(getPolicyById('privacy').lastUpdated,'December 1, 2026');
});

test('public guide answers and system prompt match final-sale policy, exceptions and earlier purchases', () => {
  for (const q of ['Can I get a refund?', 'Wrong payment', 'Can I cancel?']) {
    const answer=getPublicGuideLocalAnswer(q);
    assert.ok(answer.includes(FINAL_SALE_DISCLOSURE),answer);
    assert.ok(answer.includes(FINAL_SALE_SCOPE),answer);
    assert.match(answer,/\/refund/);
  }
  assert.ok(ACADEMY_KNOWLEDGE_SYSTEM_PROMPT.includes(FINAL_SALE_DISCLOSURE));
  assert.doesNotMatch(ACADEMY_KNOWLEDGE_SYSTEM_PROMPT,/Refunds can be requested before first class/);
});

test('checkout disclosure is shown before transfer details in both purchase flows', () => {
  const read=(f:string)=>readFileSync(f,'utf8');
  const tuition=read('src/pages/student/StudentCheckoutPage.tsx');
  const pdf=read('src/components/store/StorePage.tsx');
  const registration=read('src/components/student/registration/StudentRegistrationV2.tsx');
  const modal=read('src/components/ui/LegalModal.tsx');
  assert.ok(tuition.indexOf('{FINAL_SALE_DISCLOSURE}') < tuition.indexOf('Verified payment accounts'));
  assert.ok(tuition.includes('{FINAL_SALE_DISCLOSURE}'));
  assert.ok(pdf.indexOf('{FINAL_SALE_DISCLOSURE}') < pdf.indexOf('1. Transfer'));
  assert.ok(pdf.includes('{FINAL_SALE_DISCLOSURE}'));
  assert.ok(pdf.includes('confirm delivery and seller terms before payment'));
  assert.ok(registration.indexOf('{FINAL_SALE_DISCLOSURE}') < registration.indexOf('Single Consent Checkbox'));
  assert.ok(modal.includes('{FINAL_SALE_DISCLOSURE}') && modal.includes('{FINAL_SALE_SCOPE}'));
  for (const f of [tuition,pdf,registration,modal]) assert.match(f,/["']\/refund["']/);
});

test('refund header omits the date label but links to dated terms; other policy headers remain dated', () => {
  const layout = readFileSync('src/components/policies/PolicyLayout.tsx', 'utf8');
  assert.match(layout, /policy\.id === 'refund' \? \([\s\S]*?to=\{getPolicyHref\(getPolicyById\('terms'\)\)\}[\s\S]*?Publication details[\s\S]*?\) : \([\s\S]*?Last updated: \{policy\.lastUpdated\}/);
  assert.equal(getPolicyById('refund').lastUpdated, getPolicyById('terms').lastUpdated);
  assert.equal(getPolicyById('refund').lastUpdated, 'December 31, 2026');
  assert.ok(JSON.stringify(getPolicyById('refund')).includes(FINAL_SALE_SCOPE));
});
