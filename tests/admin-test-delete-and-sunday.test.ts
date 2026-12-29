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

  const writtenTestsHandler = read('functions/_lib/writtenTestsHandler.ts');
  assert.match(writtenTestsHandler, /super_admin/);
  assert.match(writtenTestsHandler, /HAS_SUBMISSIONS/);
  assert.match(writtenTestsHandler, /\.select\('id',\s*\{\s*count:\s*'exact'/);
  assert.match(writtenTestsHandler, /subCountRes\.error\s*\|\|\s*subCountRes\.count\s*==\s*null/);
  assert.match(writtenTestsHandler, /\.rpc\('delete_empty_written_test'/);
  assert.match(writtenTestsHandler, /receipt\.data!==true/);
  const emptySql=read('supabase/migrations/20261226061000_written_exam_compatibility.sql');
  assert.match(emptySql,/for update/);
  assert.match(emptySql,/exists\(select 1 from public\.test_submissions/);
  assert.match(emptySql,/exists\(select 1 from public\.test_schedule_entries/);

  const server = read('server.ts');
  assert.match(server, /app\.delete\(['"]\/api\/tests\/del\/:testId['"]/);
  assert.match(server, /super_admin/);
  assert.match(server, /HAS_SUBMISSIONS/);
  assert.match(server, /\.select\('id'\)/);
});

test('writtenTestService and AssessmentCentre propagate delete errors and require force confirmation for submissions', () => {
  const writtenSvc = read('src/lib/writtenTestService.ts');
  assert.match(writtenSvc, /super_admin/);
  assert.match(writtenSvc, /force\?:\s*boolean/);
  assert.match(writtenSvc, /err\.code\s*=\s*parsed\?\.code/);
  assert.match(writtenSvc, /err\.submissionCount\s*=\s*parsed\?\.submissionCount/);
  assert.match(writtenSvc, /err\.canForceDelete\s*=\s*parsed\?\.canForceDelete/);

  assert.match(read('src/pages/admin/AdminTestsPage.tsx'), /<AssessmentCentre key=\{profile.id\} role="admin"/);
  const adminPage = read('src/components/tests/AssessmentCentre.tsx');
  assert.match(adminPage, /HAS_SUBMISSIONS/);
  assert.match(adminPage, /force: isForced/);
  assert.match(adminPage, /err\?\.canForceDelete && !isForced/);
  assert.match(adminPage, /force: false/);
  assert.match(adminPage, /Delete permanently/);
  assert.match(adminPage, /Delete permanently/);
  assert.match(adminPage, /autoCloseOnConfirm=\{false\}/);
  assert.match(adminPage, /Test deleted/);
  assert.match(adminPage, /await fetchData\(\)/);
  assert.doesNotMatch(adminPage, /window\.confirm/);
  assert.doesNotMatch(adminPage, /existing student submissions\. Confirm again/);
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

test('supabaseAuth resolves SCHOLARIO_PROVISIONING_* fallbacks and names exact missing env vars', async () => {
  const { resolveAuthenticatedSupabaseClient, resolveSupabaseRuntimeConfig } = await import(
    '../functions/_lib/supabaseAuth'
  );

  // Missing env vars must be named explicitly (never generic message)
  const req = new Request('https://scholario.me/api/tests/del/t-1', {
    method: 'DELETE',
    headers: { Authorization: 'Bearer fake-token-for-unit-test' },
  });
  const prevUrl = process.env.SUPABASE_URL;
  const prevAnon = process.env.SUPABASE_ANON_KEY;
  const prevSvc = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevProvUrl = process.env.SCHOLARIO_PROVISIONING_SUPABASE_URL;
  const prevProvSvc = process.env.SCHOLARIO_PROVISIONING_SERVICE_KEY;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.SCHOLARIO_PROVISIONING_SUPABASE_URL;
  delete process.env.SCHOLARIO_PROVISIONING_SERVICE_KEY;

  try {
    const missingRes = resolveAuthenticatedSupabaseClient(req, {});
    assert.equal(missingRes.auth, null);
    assert.ok(missingRes.missingVars.some((v) => v.includes('SUPABASE_URL')));
    assert.ok(missingRes.missingVars.some((v) => v.includes('SUPABASE_ANON_KEY')));
    assert.match(missingRes.errorMessage || '', /Missing runtime environment variable\(s\)/i);

    // Provisioning env vars from wrangler.toml / Worker secrets must satisfy resolution
    const cfg = resolveSupabaseRuntimeConfig(
      {
        SCHOLARIO_PROVISIONING_SUPABASE_URL: 'https://rxgrxjlyrfzojvirkhdc.supabase.co',
        SCHOLARIO_PROVISIONING_SERVICE_KEY: 'test-service-role-key-value',
      },
      req
    );
    assert.equal(cfg.missingVars.length, 0);
    assert.equal(cfg.supabaseUrl, 'https://rxgrxjlyrfzojvirkhdc.supabase.co');
    assert.equal(cfg.usingServiceRole, true);

    const okRes = resolveAuthenticatedSupabaseClient(req, {
      SCHOLARIO_PROVISIONING_SUPABASE_URL: 'https://rxgrxjlyrfzojvirkhdc.supabase.co',
      SCHOLARIO_PROVISIONING_SERVICE_KEY: 'test-service-role-key-value',
    });
    assert.ok(okRes.auth);
    assert.equal(okRes.errorMessage, null);
  } finally {
    if (prevUrl !== undefined) process.env.SUPABASE_URL = prevUrl;
    if (prevAnon !== undefined) process.env.SUPABASE_ANON_KEY = prevAnon;
    if (prevSvc !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevSvc;
    if (prevProvUrl !== undefined) process.env.SCHOLARIO_PROVISIONING_SUPABASE_URL = prevProvUrl;
    if (prevProvSvc !== undefined) process.env.SCHOLARIO_PROVISIONING_SERVICE_KEY = prevProvSvc;
  }

  const workerDel = read('functions/api/tests/del/[testId].ts');
  assert.match(workerDel, /resolveAuthenticatedSupabaseClient/);
  assert.match(workerDel, /missingVars/);
});

