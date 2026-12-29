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
test('Assessment Centre uses verified access, current stages and responsive cards',()=>{
  const source=readFileSync('src/components/tests/AssessmentCentre.tsx','utf8');
  const css=readFileSync('src/components/tests/assessment-centre.css','utf8');
  assert.match(source,/role!=='student'\|\|!isImportedExamOpen\(e,Date.now\(\)\)/);
  assert.match(source,/await onOpenLinkedTest\(e.linked_test_id\)/);
  assert.match(source,/stage:assessmentStage\(entry,now\)/);
  assert.match(source,/windowBounds.start,windowBounds.end\+1/);
  assert.match(source,/loading\|\|error\?'—':counts\[/);
  assert.match(source,/stageRank\[a.stage\]-stageRank\[b.stage\]/);
  assert.match(source,/subjects.find\(o=>o.id===form.offering\)/);
  assert.match(source,/c.board===form.board&&c.grade===form.grade/);
  assert.match(source,/role==='admin'\?e.status==='published'/);
  assert.match(source,/\.showModal\(\)/);
  assert.match(css,/@media\(max-width:400px\)/);
  assert.match(css,/\.ac-card-actions>\*\{width:100%\}/);
  assert.doesNotMatch(source,/hidden md:block rounded-2xl bg-white border|<RefreshCw|<X size=/);
});
