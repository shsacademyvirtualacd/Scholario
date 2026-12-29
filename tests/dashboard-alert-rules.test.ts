import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAlertCountdown, isDashboardAlertRoute, confirmedPushDelivery, combineAlertExit, applyAlertExit } from '../src/lib/dashboardAlertRules';

test('dashboard alerts remain within authenticated role routes and exclude onboarding', () => {
  for (const role of ['student', 'teacher', 'admin']) {
    assert.equal(isDashboardAlertRoute('/' + role, role), true);
    assert.equal(isDashboardAlertRoute('/' + role + '/notifications', role), true);
    assert.equal(isDashboardAlertRoute('/', role), false);
    assert.equal(isDashboardAlertRoute('/store', role), false);
    assert.equal(isDashboardAlertRoute('/login', role), false);
  }
  assert.equal(isDashboardAlertRoute('/student/onboarding', 'student'), false);
  assert.equal(isDashboardAlertRoute('/admin/notifications', 'teacher'), false);
  assert.equal(isDashboardAlertRoute('/studentish', 'student'), false);
  assert.equal(isDashboardAlertRoute('/admin', ''), false);
});

test('the countdown requires a real unexpired deadline', () => {
  assert.equal(formatAlertCountdown(NaN, 1000), null);
  assert.equal(formatAlertCountdown(1000, 1000), null);
  assert.equal(formatAlertCountdown(999, 1000), null);
  assert.equal(formatAlertCountdown(61000, 1000), '01:00');
  assert.equal(formatAlertCountdown(3662000, 1000), '1:01:01');
  assert.equal(formatAlertCountdown(1001, 1000), '00:01');
});

test('push confirmation accepts both deployed response contracts and never false success',()=>{
  assert.equal(confirmedPushDelivery({success:true,sent:2}),2);
  assert.equal(confirmedPushDelivery({success:true,delivered:1,sent:1}),1);
  for(const invalid of [null,{}, {success:false,sent:2}, {success:true,delivered:0,sent:2},
      {success:true,delivered:'1'}, {success:true,delivered:NaN}, {success:true,sent:-1}])
    assert.equal(confirmedPushDelivery(invalid),0);
});

test('all internal shells omit the repeated policy strip but retain policy navigation', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { PortalPolicyFooter } = await import('../src/components/common/PortalPolicyFooter');
  assert.equal(renderToStaticMarkup(React.createElement(PortalPolicyFooter)), '');
  const { readFileSync } = await import('node:fs');
  for (const [role, shell] of [['admin','AdminShell'], ['student','StudentShell'], ['teacher','TeacherShell']]) {
    const source = readFileSync(`src/components/${role}/${shell}.tsx`, 'utf8');
    assert.match(source, /label: 'Policies', path: '\/dashboard\/policies'/);
  }
  assert.match(readFileSync('src/components/layout/Footer.tsx','utf8'), /View All Policies/);
});


test('countdown and assessment link are visually separated and timer is not a per-second live region',async()=>{
 const {readFileSync}=await import('node:fs');
 const component=readFileSync('src/components/common/DashboardFloatingAlerts.tsx','utf8');
 const css=readFileSync('src/components/common/dashboardFloatingAlerts.css','utf8');
 assert.match(component,/className="sch-floating-alert__meta"/);
 assert.match(component,/className="sch-floating-alert__timer" role="timer" aria-live="off"/);
 assert.match(css,/\.sch-floating-alert__meta\s*\{[^}]*flex-wrap:\s*wrap;[^}]*column-gap:\s*12px/);
});


test('removed assessment can never return to the queue after a pending rotation',()=>{
 const queue=[{id:'assessment-countdown:one:upcoming'},{id:'notice:a'},{id:'notice:b'}];
 const first=queue[0].id;
 const rotation=combineAlertExit(null,{id:first,rotate:true});
 assert.deepEqual(applyAlertExit(queue,rotation).map(a=>a.id),['notice:a','notice:b',first]);
 const removed=combineAlertExit(rotation,{id:first,rotate:false});
 assert.deepEqual(applyAlertExit(queue,removed).map(a=>a.id),['notice:a','notice:b']);
 assert.equal(combineAlertExit(removed,{id:first,rotate:true}).rotate,false);
});

test('mounted queue reads latest exit intent at animation completion and cancels it on reset',async()=>{
 const {readFileSync}=await import('node:fs');
 const source=readFileSync('src/components/common/DashboardFloatingAlerts.tsx','utf8');
 assert.ok(source.indexOf('exitIntent.current = combineAlertExit')<source.indexOf('if (closingRef.current) return;'));
 assert.match(source,/const intent = exitIntent.current;\s*exitIntent.current = null;\s*if \(intent\) setQueue\(prev => applyAlertExit\(prev, intent\)\)/);
 assert.ok((source.match(/exitIntent.current = null/g)||[]).length>=3);
});
