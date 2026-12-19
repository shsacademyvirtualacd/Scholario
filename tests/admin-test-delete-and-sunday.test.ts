import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = (relPath: string) => readFileSync(new URL(`../${relPath}`, import.meta.url), 'utf8');

test('WeeklyGrid and ScheduleManagerPage support Sunday (day_of_week 6, Mon-first 0..6)', () => {
  const weeklyGrid = read('src/components/admin/schedule/WeeklyGrid.tsx');
  assert.match(weeklyGrid, /'Sunday'/);
  assert.match(weeklyGrid, /'Sun'/);
  assert.match(weeklyGrid, /visibleDayIndices\s*=\s*isTablet[\s\S]*?:\s*\[0,\s*1,\s*2,\s*3,\s*4,\s*5,\s*6\]/);
  assert.match(weeklyGrid, /day_of_week\s*<=\s*6/);
  assert.match(weeklyGrid, /6:\s*0/);
  assert.doesNotMatch(weeklyGrid, /day_of_week\s*<\s*6\b/);
  assert.doesNotMatch(weeklyGrid, /dayIndex\s*<\s*6\b/);

  const scheduleMgr = read('src/pages/admin/ScheduleManagerPage.tsx');
  assert.match(scheduleMgr, /DAYS_OF_WEEK_FULL/);
  assert.doesNotMatch(scheduleMgr, /const\s+dayNames\s*=\s*\[\s*'Monday',\s*'Tuesday',\s*'Wednesday',\s*'Thursday',\s*'Friday',\s*'Saturday'\s*\]/);
});

test('src/lib/db.ts filters out soft-deleted slots across admin, teacher, and student queries', () => {
  const db = read('src/lib/db.ts');
  const matches = db.match(/\.filter\(\s*\(\s*r\s*:\s*any\s*\)\s*=>\s*r\.is_deleted\s*!==\s*true\s*\)/g) || [];
  assert.ok(matches.length >= 3, `Expected >= 3 is_deleted filters in db.ts, found ${matches.length}`);
  assert.match(db, /force\?:\s*boolean/);
  assert.match(db, /err\.code\s*=\s*parsed\?\.code/);
  assert.match(db, /err\.submissionCount\s*=\s*parsed\?\.submissionCount/);
  assert.match(db, /err\.canForceDelete\s*=\s*parsed\?\.canForceDelete/);
});

test('test deletion endpoint enforces JWT auth, profiles.role RBAC, 409 submission guard, row count check, and R2 cleanup order', () => {
  const workerDel = read('functions/api/tests/del/[testId].ts');
  assert.match(workerDel, /extractBearerToken/);
  assert.match(workerDel, /auth\.getUser\(token\)/);
  assert.match(workerDel, /\.from\('profiles'\)\s*\n\s*\.select\('role'\)/);
  assert.doesNotMatch(workerDel, /\.from\('profiles'\)[\s\S]{0,80}\bemail\b/);
  assert.match(workerDel, /role\s*===\s*'super_admin'/);
  assert.match(workerDel, /HAS_SUBMISSIONS/);
  assert.match(workerDel, /409/);
  assert.match(workerDel, /searchParams\.get\('force'\)\s*===\s*'true'/);
  assert.match(workerDel, /\.delete\(\)\s*\n\s*\.eq\('id',\s*testId\)\s*\n\s*\.select\('id'\)/);
  assert.ok(
    workerDel.indexOf('.from(\'tests\')') < workerDel.indexOf('NOTES_BUCKET.delete'),
    'R2 delete must happen AFTER database delete succeeds'
  );

  const scholarshipHandlers = read('functions/_lib/scholarshipHandlers.ts');
  assert.match(scholarshipHandlers, /super_admin/);
  assert.match(scholarshipHandlers, /HAS_SUBMISSIONS/);
  assert.match(scholarshipHandlers, /\.select\('id'\)/);

  const server = read('server.ts');
  assert.match(server, /app\.delete\(['"]\/api\/tests\/del\/:testId['"]/);
  assert.match(server, /super_admin/);
  assert.match(server, /HAS_SUBMISSIONS/);
  assert.match(server, /\.select\('id'\)/);
});

test('writtenTestService and AdminTestsPage propagate delete errors and require force confirmation for submissions', () => {
  const writtenSvc = read('src/lib/writtenTestService.ts');
  assert.match(writtenSvc, /super_admin/);
  assert.match(writtenSvc, /force\?:\s*boolean/);
  assert.match(writtenSvc, /err\.code\s*=\s*parsed\?\.code/);
  assert.match(writtenSvc, /err\.submissionCount\s*=\s*parsed\?\.submissionCount/);
  assert.match(writtenSvc, /err\.canForceDelete\s*=\s*parsed\?\.canForceDelete/);

  const adminPage = read('src/pages/admin/AdminTestsPage.tsx');
  assert.match(adminPage, /HAS_SUBMISSIONS/);
  assert.match(adminPage, /Permanently Delete All/);
  assert.match(adminPage, /await fetchData\(\)/);
  assert.doesNotMatch(adminPage, /window\.confirm/);
});

test('20261219180000 migration is strictly additive, zero-JOIN RLS, and enables Sunday day_of_week', () => {
  const sql = read('supabase/migrations/20261219180000_admin_test_delete_and_sunday_classes.sql');
  const codeOnly = sql
    .split('\n')
    .map((l) => l.replace(/--.*$/, ''))
    .join('\n');

  assert.doesNotMatch(codeOnly, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(codeOnly, /\bTRUNCATE\b/i);
  assert.doesNotMatch(codeOnly, /\bDELETE\s+FROM\b/i);
  assert.match(codeOnly, /"tests: admin delete"/);
  assert.match(codeOnly, /"tests: teacher delete own"/);
  assert.match(codeOnly, /"test_submissions: admin delete"/);
  assert.match(codeOnly, /BETWEEN 0 AND 7/);
  assert.match(codeOnly, /NOTIFY pgrst,\s*'reload schema'/);

  const policyBodies = codeOnly.match(/CREATE\s+POLICY[\s\S]*?;/gi) || [];
  assert.ok(policyBodies.length >= 2);
  for (const body of policyBodies) {
    assert.doesNotMatch(body, /\bJOIN\b/i);
    assert.doesNotMatch(body, /\bFROM\s+public\./i);
  }
});
