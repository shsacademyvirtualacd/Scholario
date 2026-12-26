import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardNoticeKey, isDashboardNoticeDismissed, rememberDashboardNoticeDismissal, isDismissalCurrent } from '../src/lib/dashboardNoticeDismissal';
import type { Announcement } from '../src/types';
const original:Announcement={id:'demo-a',title:'Guide',body:'Welcome',severity:'normal',scope:'system',created_at:'2026-12-20T00:00:00Z',updated_at:'2026-12-25T00:00:00Z'};
test('notice acknowledgement is account- and version-specific',()=>{
  rememberDashboardNoticeDismissal('teacher-one',original);
  assert.equal(isDashboardNoticeDismissed('teacher-one',original),true);
  assert.equal(isDashboardNoticeDismissed('teacher-two',original),false);
  const reset={...original,updated_at:'2026-12-26T00:00:00Z'};
  assert.equal(isDashboardNoticeDismissed('teacher-one',reset),false);
  assert.notEqual(dashboardNoticeKey('teacher-one',original),dashboardNoticeKey('teacher-one',reset));
});
test('persisted dismissal only applies to the acknowledged revision',()=>{
  assert.equal(isDismissalCurrent('2026-12-25T01:00:00Z',original),true);
  assert.equal(isDismissalCurrent('2026-12-24T23:59:59Z',original),false);
  assert.equal(isDismissalCurrent(undefined,original),false);
});
