import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import {
  DEFAULT_WINDOW_DAYS_BEFORE,
  FBISE_SESSION_START_DATE,
  computeTeacherSetupState,
  doesEntryMatchStudent,
  getFbiseEntryCountdownPKT,
  getTeacherWindowOpenDatePKT,
  isSundayDatePKT,
  isTeacherWindowOpenPKT,
  normalizeFbisePhase,
  normalizeFbiseStream,
  parseSpreadsheetDateToISO,
  parseSpreadsheetTime,
  parseWorkbookBuffer,
} from '../src/lib/fbiseScheduleImportService';

const read = (relPath: string) => readFileSync(new URL(`../${relPath}`, import.meta.url), 'utf8');

test('FBISE phase and stream normalizers preserve all required categories', () => {
  assert.equal(normalizeFbisePhase('Round 1').phase, 'round_1');
  assert.equal(normalizeFbisePhase('R2').phase, 'round_2');
  assert.equal(normalizeFbisePhase('Half Book Test').phase, 'half_book');
  assert.equal(normalizeFbisePhase('FLP').phase, 'flp');
  assert.equal(normalizeFbisePhase('Full Length Paper').phase, 'flp');
  assert.equal(normalizeFbisePhase('Sunday Test').phase, 'sunday_test');

  assert.equal(normalizeFbiseStream('bio'), 'Biology');
  assert.equal(normalizeFbiseStream('Computer Science'), 'ICS');
  assert.equal(normalizeFbiseStream('CS'), 'Computer');
  assert.equal(normalizeFbiseStream('Pre Med'), 'Pre-Medical');
  assert.equal(normalizeFbiseStream('Pre-Engineering'), 'Pre-Engineering');
});

test('FBISE date and time parsers handle ISO, DD/MM/YYYY, Excel serial, and 12h clock formats', () => {
  assert.equal(parseSpreadsheetDateToISO('2027-01-15'), '2027-01-15');
  assert.equal(parseSpreadsheetDateToISO('15/01/2027'), '2027-01-15');
  assert.equal(parseSpreadsheetDateToISO(46402), '2027-01-15');

  assert.equal(parseSpreadsheetTime('4:30 PM'), '16:30');
  assert.equal(parseSpreadsheetTime('09:05'), '09:05');
  assert.equal(parseSpreadsheetTime(0.5), '12:00');
});

test('parseWorkbookBuffer parses real xlsx sheets with phase dividers and flags duplicates', () => {
  const wb = XLSX.utils.book_new();
  const rows = [
    ['Date', 'Subject', 'Total Marks', 'Syllabus', 'Stream'],
    ['ROUND 1'],
    ['15/01/2027', 'Biology', 60, 'Ch 1-2', 'Biology'],
    ['15/01/2027', 'Biology', 60, 'Ch 1-2', 'Biology'],
    ['SUNDAY TESTS'],
    ['17/01/2027', 'Physics', 75, 'Ch 1', 'Biology'],
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Grade 9 Biology');
  const ab = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  const parsed = parseWorkbookBuffer(ab, 'grade9_schedule.xlsx');
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].grade, '9');
  assert.equal(parsed[0].phase, 'round_1');
  assert.equal(parsed[0].test_date, '2027-01-15');
  assert.equal(parsed[0].total_marks, 60);
  assert.equal(parsed[0].isDuplicate, true);
  assert.equal(parsed[1].isDuplicate, true);
  assert.equal(parsed[2].phase, 'sunday_test');
  assert.equal(parsed[2].isDuplicate, false);
});

test('student isolation, teacher setup reminders, and PKT countdown behave correctly', () => {
  assert.equal(
    doesEntryMatchStudent(
      { board_id: 'fbise', grade: '10', stream: 'Biology', status: 'published' },
      { boardId: 'fbise', grade: '10', stream: 'Biology' }
    ),
    true
  );
  assert.equal(
    doesEntryMatchStudent(
      { board_id: 'fbise', grade: '10', stream: 'Computer', status: 'published' },
      { boardId: 'fbise', grade: '10', stream: 'Biology' }
    ),
    false
  );
  assert.equal(
    doesEntryMatchStudent(
      { board_id: 'fbise', grade: '10', stream: 'Biology', status: 'draft' },
      { boardId: 'fbise', grade: '10', stream: 'Biology' }
    ),
    false
  );

  assert.equal(
    computeTeacherSetupState(
      { test_date: '2026-12-01', setup_status: 'pending_setup', linked_test_id: null, test_url: null, status: 'published' },
      '2026-12-19'
    ),
    'overdue'
  );
  assert.equal(
    computeTeacherSetupState(
      { test_date: '2026-12-21', setup_status: 'pending_setup', linked_test_id: null, test_url: null, status: 'published' },
      '2026-12-19'
    ),
    'due_soon'
  );
  assert.equal(
    computeTeacherSetupState(
      { test_date: '2026-12-21', setup_status: 'ready', linked_test_id: 't-1', test_url: null, status: 'published' },
      '2026-12-19'
    ),
    'ready'
  );

  const liveNow = new Date('2026-12-19T16:30:00+05:00').getTime();
  assert.equal(
    getFbiseEntryCountdownPKT(
      { test_date: '2026-12-19', start_time: '16:00', end_time: '17:30' },
      liveNow
    ).isLive,
    true
  );
  const before = new Date('2026-12-19T14:00:00+05:00').getTime();
  const cd = getFbiseEntryCountdownPKT(
    { test_date: '2026-12-19', start_time: '16:00', end_time: '17:30' },
    before
  );
  assert.equal(cd.isLive, false);
  assert.match(cd.label, /02h 00m 00s/);
});

test('FBISE schedule migration is additive with zero-JOIN RLS and admin-only batches', () => {
  const sql = read('supabase/migrations/20261219170000_fbise_schedule_import.sql');
  const codeOnly = sql
    .split('\n')
    .map((l) => l.replace(/--.*$/, ''))
    .join('\n');

  assert.doesNotMatch(codeOnly, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(codeOnly, /\bTRUNCATE\b/i);
  assert.doesNotMatch(codeOnly, /\bDELETE\s+FROM\b/i);
  assert.match(codeOnly, /CREATE TABLE IF NOT EXISTS public\.fbise_schedule_batches/);
  assert.match(codeOnly, /CREATE TABLE IF NOT EXISTS public\.fbise_schedule_entries/);
  assert.match(codeOnly, /"fbise_batches: admin all"/);
  assert.match(codeOnly, /"fbise_entries: teacher select assigned"/);
  assert.match(codeOnly, /"fbise_entries: student select published"/);
  assert.match(codeOnly, /NOTIFY pgrst,\s*'reload schema'/);

  const policyBodies = codeOnly.match(/CREATE\s+POLICY[\s\S]*?;/gi) || [];
  assert.equal(policyBodies.length, 5);
  for (const body of policyBodies) {
    assert.doesNotMatch(body, /\bJOIN\b/i);
    assert.doesNotMatch(body, /\bFROM\s+public\./i);
  }
});

test('FBISE schedule UI panels use light violet palette only and avoid unsafe APIs', () => {
  for (const file of [
    'src/components/tests/FbiseScheduleAdminPanel.tsx',
    'src/components/tests/FbiseScheduleTeacherPanel.tsx',
    'src/components/tests/FbiseScheduleStudentPanel.tsx',
  ]) {
    const content = read(file);
    assert.doesNotMatch(content, /\bdark:/, `${file} must not use dark: classes`);
    assert.doesNotMatch(content, /#F4C430/i, `${file} must not use gold accents`);
    assert.doesNotMatch(content, /dangerouslySetInnerHTML/, `${file} must not use raw HTML injection`);
    assert.doesNotMatch(content, /window\.confirm/, `${file} must not use window.confirm`);
  }
});

test('FBISE 7-day teacher Add Test window, session start date, and Sunday detection work in PKT', () => {
  assert.equal(FBISE_SESSION_START_DATE, '2026-12-28');
  assert.equal(DEFAULT_WINDOW_DAYS_BEFORE, 7);

  assert.equal(getTeacherWindowOpenDatePKT('2026-12-28', 7), '2026-12-21');
  assert.equal(isTeacherWindowOpenPKT('2026-12-28', 7, '2026-12-20'), false);
  assert.equal(isTeacherWindowOpenPKT('2026-12-28', 7, '2026-12-21'), true);
  assert.equal(isTeacherWindowOpenPKT('2026-12-28', 7, '2026-12-27'), true);

  // 2027-01-17 is Sunday; 2026-12-28 is Monday
  assert.equal(isSundayDatePKT('2027-01-17'), true);
  assert.equal(isSundayDatePKT('2026-12-28'), false);

  const svc = read('src/lib/fbiseScheduleImportService.ts');
  assert.match(svc, /'test_schedule_entries'/);
  assert.match(svc, /'test_schedule_imports'/);
  assert.match(svc, /'test_schedule_settings'/);
});

test('missing test_schedule_entries.test_date column error is handled cleanly and migration aligns it safely', async () => {
  const { formatFbiseError } = await import('../src/lib/fbiseScheduleImportService');
  const msg = formatFbiseError(
    { code: '42703', message: 'column test_schedule_entries.test_date does not exist' },
    'Failed to load schedule'
  );
  assert.match(msg, /missing a required column/i);
  assert.match(msg, /20261219190000_align_test_schedule_tables\.sql/);

  const sql = read('supabase/migrations/20261219190000_align_test_schedule_tables.sql');
  const codeOnly = sql
    .split('\n')
    .map((l) => l.replace(/--.*$/, ''))
    .join('\n');

  assert.doesNotMatch(codeOnly, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(codeOnly, /\bTRUNCATE\b/i);
  assert.doesNotMatch(codeOnly, /\bDELETE\s+FROM\b/i);
  assert.match(codeOnly, /CREATE TABLE IF NOT EXISTS public\.test_schedule_imports/);
  assert.match(codeOnly, /CREATE TABLE IF NOT EXISTS public\.test_schedule_settings/);
  assert.match(codeOnly, /CREATE TABLE IF NOT EXISTS public\.test_schedule_entries/);
  assert.match(codeOnly, /ADD COLUMN IF NOT EXISTS test_date date/);
  assert.match(codeOnly, /NOTIFY pgrst,\s*'reload schema'/);

  const policyBodies = codeOnly.match(/CREATE\s+POLICY[\s\S]*?;/gi) || [];
  assert.ok(policyBodies.length >= 7);
  for (const body of policyBodies) {
    assert.doesNotMatch(body, /\bJOIN\b/i);
    assert.doesNotMatch(body, /\bFROM\s+public\./i);
  }
});

test('session_name defaults cleanly, trims whitespace, and validates missing fields before save/publish', async () => {
  const {
    DEFAULT_SESSION_NAME,
    formatDraftValidationError,
    normalizeSessionName,
    validateDraftRowsForSave,
  } = await import('../src/lib/fbiseScheduleImportService');

  assert.equal(normalizeSessionName(null), DEFAULT_SESSION_NAME);
  assert.equal(normalizeSessionName('   '), DEFAULT_SESSION_NAME);
  assert.equal(normalizeSessionName('  Morning  '), 'Morning');

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['Date', 'Subject', 'Session'],
    ['15/01/2027', 'Physics', '   '],
    ['16/01/2027', 'Chemistry', ' Morning '],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Grade 9');
  const ab = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const parsed = parseWorkbookBuffer(ab, 'g9.xlsx');
  assert.equal(parsed[0].session_name, DEFAULT_SESSION_NAME);
  assert.equal(parsed[1].session_name, 'Morning');
  assert.equal(parsed[0].included, true);
  assert.equal(parsed[1].included, true);

  const issues = validateDraftRowsForSave([
    { ...parsed[0], test_date: '', subject: '   ', session_name: '   ' },
    parsed[1],
  ]);
  assert.equal(issues.length, 1);
  assert.deepEqual(issues[0].missing, ['Date', 'Subject', 'Session']);
  assert.match(formatDraftValidationError(issues), /Row 2 \(missing Date, Subject, Session\)/);

  const { formatFbiseError } = await import('../src/lib/fbiseScheduleImportService');
  const chkMsg = formatFbiseError(
    {
      code: '23514',
      message: 'new row for relation "test_schedule_entries" violates check constraint "tse_status_chk"',
    },
    'Failed to save'
  );
  assert.match(chkMsg, /tse_status_chk/);
  assert.match(chkMsg, /status/i);
});

