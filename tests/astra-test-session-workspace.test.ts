import test from 'node:test';
import assert from 'node:assert/strict';
import {sessionDateInScope} from '../src/lib/testSessionWorkspace';
import {readFileSync} from 'node:fs';
test('test workspace uses Monday–Sunday Pakistan date bounds across UTC midnight',()=>{
  const sundayUtc=Date.parse('2026-12-27T19:01:00Z');
  assert.equal(sessionDateInScope('2026-12-28','today',sundayUtc),true);
  assert.equal(sessionDateInScope('2026-12-27','week',sundayUtc),false);
  assert.equal(sessionDateInScope('2027-01-03','week',sundayUtc),true);
  assert.equal(sessionDateInScope('2027-01-04','week',sundayUtc),false);
  assert.equal(sessionDateInScope('2026-12-27','all',sundayUtc),true);
});
test('test workspace keeps exam guards, current lifecycle groups, responsive table and real counts',()=>{
  const source=readFileSync('src/components/tests/TestSessionsSection.tsx','utf8');
  assert.match(source,/resourceAllowed\(session\)/);
  assert.match(source,/isImportedExamOpen\(session.imported_access,now\)/);
  assert.match(source,/\[filteredSessions, nowMs\]/);
  assert.match(source,/loading \|\| errorMsg \? '—' : stats.live/);
  assert.doesNotMatch(source,/hidden md:block rounded-2xl bg-white border/);
  assert.doesNotMatch(source,/<RefreshCw|<X size=/);
});
