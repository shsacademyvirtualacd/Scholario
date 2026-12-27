import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXAMINATION_BOARDS, examinationBoardLabel, examinationBoardOptions, normalizeExaminationBoard, matchesExaminationBoard } from '../src/lib/examinationBoards';
import { BOARDS } from '../src/lib/taxonomy';
import { parseEnrollmentSelection, selectionSearch } from '../src/lib/enrollmentSelection';
test('all 25 official provincial SSC/HSSC boards are unique tags, not curriculum groups',()=>{
  assert.equal(EXAMINATION_BOARDS.length,25);
  assert.equal(new Set(EXAMINATION_BOARDS.map(b=>b.id)).size,25);
  assert.deepEqual(['punjab','kpk','sindh','balochistan'].map(group=>examinationBoardOptions(group).length),[9,8,7,1]);
  assert.ok(EXAMINATION_BOARDS.every(b=>!BOARDS.some(g=>g.id===b.id)));
  assert.deepEqual(BOARDS.map(b=>b.id).sort(),['alevel','balochistan','fbise','ielts','kpk','olevel','punjab','sindh']);
});
test('Karachi SSC and HSSC tags only match relevant grades; invalid group and null are safe',()=>{
  assert.equal(normalizeExaminationBoard('sindh','bse-karachi','9'), 'bse-karachi');
  assert.equal(normalizeExaminationBoard('sindh','bse-karachi','11'), null);
  assert.equal(normalizeExaminationBoard('sindh','bie-karachi','12'), 'bie-karachi');
  assert.equal(normalizeExaminationBoard('punjab','bie-karachi'),null);
  assert.equal(examinationBoardLabel('balochistan',null),'Not specified');
  assert.equal(matchesExaminationBoard('punjab','bise-lahore','bise-lahore'),true);
  assert.equal(matchesExaminationBoard('punjab',null,'unknown'),true);
  assert.equal(matchesExaminationBoard('fbise',null,'unknown'),false);
});
test('enrollment roundtrip preserves optional tag without changing curriculum, grade or stream',()=>{
  const selection=parseEnrollmentSelection(new URLSearchParams('board=punjab&grade=9&stream=Biology&mode=all&examinationBoard=bise-lahore'));
  assert.ok(selection);assert.equal(selection.examinationBoard,'bise-lahore');assert.equal(selection.board,'punjab');
  assert.deepEqual(parseEnrollmentSelection(new URLSearchParams(selectionSearch(selection))),selection);
  const invalid=parseEnrollmentSelection(new URLSearchParams('board=punjab&grade=9&examinationBoard=bse-karachi'));
  assert.ok(invalid);assert.equal(invalid.examinationBoard,undefined);
});
