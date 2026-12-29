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
  MAX_TEST_PAPER_BYTES,
  buildTestPaperStoragePath,
  extractPdfFilenameFromPath,
  normalizeTestPaperObjectPath,
  parseSpreadsheetDateToISO,
  parseSpreadsheetTime,
  parseWorkbookBuffer,
  validateTestPaperPdf,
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
  // Grades 9 and 10 MUST filter by stream strictly (Biology student never sees Computer)
  assert.equal(
    doesEntryMatchStudent(
      { board_id: 'fbise', grade: '10', stream: 'Computer', status: 'published' },
      { boardId: 'fbise', grade: '10', stream: 'Biology' }
    ),
    false
  );
  // Grades 11 and 12 also filter by mapped stream strictly
  assert.equal(
    doesEntryMatchStudent(
      { board_id: 'fbise', grade: '11', stream: 'ICS', status: 'published' },
      { boardId: 'fbise', grade: '11', stream: 'Pre-Medical' }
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

test('Timetable import and Assessment Centre avoid unsafe rendering and native confirm prompts', () => {
  for (const file of [
    'src/components/tests/FbiseScheduleAdminPanel.tsx',
    'src/components/tests/AssessmentCentre.tsx',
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

test('ux_tse_dedupe helpers dedupe batch keeping first occurrence, parse constraint columns, and format readable errors', async () => {
  const {
    dedupeSchedulePayloads,
    formatFbiseError,
    parseUniqueConstraintColumns,
  } = await import('../src/lib/fbiseScheduleImportService');

  const deduped = dedupeSchedulePayloads([
    { board_id: 'fbise', grade: '9', stream: 'Biology', subject: 'Physics', test_date: '2027-01-15', phase: 'round_1', session_name: 'General', syllabus: 'FIRST' },
    { board_id: 'fbise', grade: '9', stream: 'biology', subject: 'physics', test_date: '2027-01-15', phase: 'round_1', session_name: 'general', syllabus: 'SECOND' },
    { board_id: 'fbise', grade: '9', stream: 'Biology', subject: 'Chemistry', test_date: '2027-01-16', phase: 'round_1', session_name: 'General', syllabus: 'THIRD' },
  ]);
  assert.equal(deduped.unique.length, 2);
  assert.equal(deduped.skippedCount, 1);
  assert.equal(deduped.unique[0].syllabus, 'FIRST');

  const cols = parseUniqueConstraintColumns({
    code: '23505',
    message: 'duplicate key value violates unique constraint "ux_tse_dedupe"',
    details: 'Key (board_id, grade, lower(stream::text), subject, test_date)=(fbise, 9, biology, Physics, 2027-01-15) already exists.',
  });
  assert.deepEqual(cols, ['board_id', 'grade', 'stream', 'subject', 'test_date']);

  const msg = formatFbiseError(
    { code: '23505', message: 'duplicate key value violates unique constraint "ux_tse_dedupe"' },
    'Failed to save'
  );
  assert.match(msg, /ux_tse_dedupe/);
  assert.match(msg, /duplicate/i);
});

test('visibility normalization, teacher scope matching, shared formatters, and RLS migration work cleanly', async () => {
  const {
    doesEntryMatchTeacherScope,
    formatRelativeCountdownPKT,
    formatScheduleDateChip,
    formatScheduleTimeRangePKT,
    getScheduleStatusMeta,
    normalizeFbiseGrade,
    normalizeFbiseStreamForMatch,
  } = await import('../src/lib/fbiseScheduleImportService');

  assert.equal(normalizeFbiseGrade('9'), '9');
  assert.equal(normalizeFbiseGrade('Grade 9'), '9');
  assert.equal(normalizeFbiseGrade('IX'), '9');
  assert.equal(normalizeFbiseGrade('X'), '10');
  assert.equal(normalizeFbiseGrade('XI'), '11');
  assert.equal(normalizeFbiseGrade('HSSC-II'), '12');

  assert.equal(normalizeFbiseStreamForMatch('General'), '');
  assert.equal(normalizeFbiseStreamForMatch(''), '');
  assert.equal(normalizeFbiseStreamForMatch('bio'), 'biology');

  assert.equal(
    doesEntryMatchStudent(
      { board_id: 'fbise', grade: 'IX', stream: 'General', status: 'Published' as any },
      { boardId: 'fbise', grade: 'Grade 9', stream: 'Biology' }
    ),
    true
  );
  assert.equal(
    doesEntryMatchStudent(
      { board_id: 'fbise', grade: '9', stream: '', status: 'published' },
      { boardId: 'fbise', grade: '9', stream: 'Computer' }
    ),
    true
  );

  // Teacher sees published rows for grades & subjects they teach without requiring teacher_id
  assert.equal(
    doesEntryMatchTeacherScope(
      { grade: 'Grade 9', subject: 'Physics', status: 'published', teacher_user_id: null, teacher_id: null },
      { teacherUserId: 'u-1', grades: ['IX'], subjects: ['Physics'] }
    ),
    true
  );
  assert.equal(
    doesEntryMatchTeacherScope(
      { grade: '10', subject: 'Chemistry', status: 'published', teacher_user_id: null, teacher_id: null },
      { teacherUserId: 'u-1', grades: ['9'], subjects: ['Physics'] }
    ),
    false
  );

  assert.equal(formatScheduleDateChip('2027-04-17'), 'Sat, 17 Apr 2027');
  assert.equal(formatScheduleTimeRangePKT('16:00', '17:30'), '4:00 PM - 5:30 PM PKT');

  const nowMs = new Date('2027-04-14T10:00:00+05:00').getTime();
  assert.equal(
    formatRelativeCountdownPKT(
      { test_date: '2027-04-15', start_time: '16:00', end_time: '17:30', status: 'published' },
      nowMs
    ),
    'Tomorrow'
  );
  assert.equal(
    formatRelativeCountdownPKT(
      { test_date: '2027-04-17', start_time: '16:00', end_time: '17:30', status: 'published' },
      nowMs
    ),
    'in 3 days'
  );

  assert.equal(
    getScheduleStatusMeta({ status: 'draft', teacher_id: null, teacher_user_id: null, teacher_name: null }).label,
    'Draft'
  );
  assert.equal(
    getScheduleStatusMeta({ status: 'published', teacher_id: null, teacher_user_id: null, teacher_name: null }).label,
    'Needs setup'
  );
  assert.equal(
    getScheduleStatusMeta({ status: 'published', teacher_id: 't-1', teacher_user_id: null, teacher_name: 'Ms. Ali' }).label,
    'Published'
  );

  const sql = read('supabase/migrations/20261219200000_fbise_schedule_visibility_rls.sql');
  const codeOnly = sql
    .split('\n')
    .map((l) => l.replace(/--.*$/, ''))
    .join('\n');
  assert.doesNotMatch(codeOnly, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(codeOnly, /\bTRUNCATE\b/i);
  assert.doesNotMatch(codeOnly, /\bDELETE\s+FROM\b/i);
  assert.match(codeOnly, /NOTIFY pgrst,\s*'reload schema'/);
  const policyBodies = codeOnly.match(/CREATE\s+POLICY[\s\S]*?;/gi) || [];
  assert.ok(policyBodies.length >= 3);
  for (const body of policyBodies) {
    assert.doesNotMatch(body, /\bJOIN\b/i);
    assert.doesNotMatch(body, /\bFROM\s+public\./i);
  }
});

test('student stream mapping, strict filtering for all grades, subject fallback, teacher stream filtering, and stream RLS work', async () => {
  const {
    buildStreamOrFilter,
    deriveStreamFromSubjects,
    doesBoardMatchForSchedule,
    doesEntryMatchTeacherScope,
    filterStudentScheduleEntriesWithStats,
    filterTeacherScheduleEntriesWithStats,
    getNormalizedEntryPhase,
    mapStudentStreamForMatch,
    normalizeStream,
  } = await import('../src/lib/fbiseScheduleImportService');

  assert.equal(normalizeStream('Biology'), 'medical');
  assert.equal(normalizeStream('  bio  '), 'medical');
  assert.equal(normalizeStream('Medical'), 'medical');
  assert.equal(normalizeStream('Pre-Medical'), 'medical');
  assert.equal(normalizeStream('Pre Medical'), 'medical');
  assert.equal(normalizeStream('Computer'), 'computer');
  assert.equal(normalizeStream('Computer Science'), 'computer');
  assert.equal(normalizeStream('CS'), 'computer');
  assert.equal(normalizeStream('ICS'), 'computer');
  assert.equal(normalizeStream('Pre-Engineering'), 'pre-engineering');
  assert.equal(normalizeStream('Engineering'), 'pre-engineering');
  assert.equal(normalizeStream('General'), 'general');
  assert.equal(normalizeStream(''), 'general');
  assert.equal(normalizeStream(null), 'general');

  assert.equal(mapStudentStreamForMatch('Biology'), 'medical');
  assert.equal(mapStudentStreamForMatch('  pre-medical  '), 'medical');
  assert.equal(mapStudentStreamForMatch('Computer Science'), 'computer');
  assert.equal(mapStudentStreamForMatch('ICS'), 'computer');
  assert.equal(mapStudentStreamForMatch('Pre-Engineering'), 'pre-engineering');
  assert.equal(mapStudentStreamForMatch('General'), 'general');
  assert.equal(mapStudentStreamForMatch(null), 'general');

  assert.equal(deriveStreamFromSubjects(['Physics', 'Biology', 'Chemistry']), 'medical');
  assert.equal(deriveStreamFromSubjects(['Mathematics', 'Computer Science']), 'computer');
  assert.equal(deriveStreamFromSubjects(['Mathematics', 'Pre-Engineering']), 'pre-engineering');
  assert.equal(deriveStreamFromSubjects(['English', 'Urdu']), 'general');

  const streamOr = buildStreamOrFilter(['Biology']);
  assert.match(streamOr, /stream\.is\.null/);
  assert.match(streamOr, /stream\.eq\.""/);
  assert.match(streamOr, /stream\.ilike\.general/);
  assert.match(streamOr, /stream\.ilike\.medical/);
  assert.match(streamOr, /stream\.ilike\.pre-medical/);
  assert.match(streamOr, /stream\.ilike\."pre medical"/);
  assert.match(streamOr, /stream\.ilike\.biology/);

  // Board UUID vs slug does not falsely drop rows, federal matches fbise
  assert.equal(doesBoardMatchForSchedule('fbise', '12345678-1234-1234-1234-1234567890ab'), true);
  assert.equal(doesBoardMatchForSchedule('fbise', 'federal'), true);
  assert.equal(doesBoardMatchForSchedule('fbise', 'punjab'), false);

  // Phase normalization falls back to phase_label when phase is custom or empty
  assert.equal(getNormalizedEntryPhase({ phase: 'custom', phase_label: 'R1 Test' }), 'round_1');
  assert.equal(getNormalizedEntryPhase({ phase: '' as any, phase_label: 'Full Length Paper' }), 'flp');
  assert.equal(getNormalizedEntryPhase({ phase: 'round_2', phase_label: '' }), 'round_2');

  const mkRow = (overrides: Record<string, any>) => ({
    id: overrides.id || 'r1',
    batch_id: null,
    board_id: 'fbise',
    session_name: 'General',
    grade: '9',
    stream: '',
    phase: 'round_1',
    phase_label: 'Round 1',
    subject: 'Biology',
    test_date: '2026-01-01',
    start_time: '16:00',
    end_time: '17:30',
    duration_minutes: 90,
    total_marks: 60,
    syllabus: null,
    instructions: null,
    teacher_id: null,
    teacher_user_id: null,
    teacher_name: null,
    setup_status: 'pending_setup',
    linked_test_id: null,
    test_url: null,
    material_url: null,
    result_summary: null,
    status: 'published',
    source_row_number: 1,
    created_by: null,
    updated_by: null,
    created_at: '',
    updated_at: '',
    ...overrides,
  });

  // Grade 9 enforces strict stream matching, keeps past dates, sorts ascending
  const g9Result = filterStudentScheduleEntriesWithStats(
    [
      mkRow({ id: 'late', grade: '9', stream: 'Pre-Medical', test_date: '2027-04-17' }),
      mkRow({ id: 'past', grade: '9', stream: 'General', test_date: '2025-01-10', status: 'Published' }),
      mkRow({ id: 'empty', grade: '9', stream: null, test_date: '2026-06-01' }),
      mkRow({ id: 'ics', grade: '9', stream: 'Computer', test_date: '2027-02-01' }),
      mkRow({ id: 'g10', grade: '10', stream: 'Biology', test_date: '2027-01-15' }),
    ] as any,
    { boardId: '12345678-1234-1234-1234-1234567890ab', grade: 'Grade 9', stream: '', subjects: ['Biology', 'Chemistry'] }
  );
  assert.deepEqual(g9Result.entries.map((e) => e.id), ['past', 'empty', 'late']);
  assert.equal(g9Result.gradePublishedCount, 4);
  assert.equal(g9Result.filterStats.droppedByGrade, 1);
  assert.equal(g9Result.filterStats.droppedByStream, 1);
  assert.equal(g9Result.filterStats.droppedByBoard, 0);
  assert.equal(g9Result.filterStats.droppedByDate, 0);
  assert.equal(g9Result.filterStats.streamIgnoredForGrade, false);
  assert.equal(g9Result.filterStats.mappedStudentStream, 'medical');

  // Unknown stream student sees only General/empty/null rows, never stream-specific rows
  const unknownResult = filterStudentScheduleEntriesWithStats(
    [
      mkRow({ id: 'bio', grade: '9', stream: 'Biology' }),
      mkRow({ id: 'comp', grade: '9', stream: 'Computer' }),
      mkRow({ id: 'gen', grade: '9', stream: 'General' }),
      mkRow({ id: 'nulls', grade: '9', stream: null }),
    ] as any,
    { boardId: 'fbise', grade: '9', stream: '', subjects: ['English'] }
  );
  assert.deepEqual(unknownResult.entries.map((e) => e.id).sort(), ['gen', 'nulls']);

  // Grade 11 maps Biology -> medical and includes General/empty/null
  const g11Result = filterStudentScheduleEntriesWithStats(
    [
      mkRow({ id: 'premed', grade: '11', stream: 'Pre-Medical' }),
      mkRow({ id: 'gen', grade: '11', stream: 'General' }),
      mkRow({ id: 'empty', grade: '11', stream: null }),
      mkRow({ id: 'ics', grade: '11', stream: 'ICS' }),
    ] as any,
    { boardId: 'fbise', grade: '11', stream: 'Biology' }
  );
  assert.deepEqual(g11Result.entries.map((e) => e.id).sort(), ['empty', 'gen', 'premed']);
  assert.equal(g11Result.filterStats.droppedByStream, 1);
  assert.equal(g11Result.filterStats.mappedStudentStream, 'medical');

  // Teacher matches subject text contains (case-insensitive) AND General rows
  assert.equal(
    doesEntryMatchTeacherScope(
      { grade: '9', subject: 'Applied Physics (Part I)', status: 'published', teacher_user_id: null, teacher_id: null },
      { teacherUserId: 't-u', grades: ['9'], subjects: ['physics'] }
    ),
    true
  );
  assert.equal(
    doesEntryMatchTeacherScope(
      { grade: '9', subject: 'General', status: 'published', teacher_user_id: null, teacher_id: null },
      { teacherUserId: 't-u', grades: ['9'], subjects: ['Physics'] }
    ),
    true
  );

  const teacherResult = filterTeacherScheduleEntriesWithStats(
    [
      mkRow({ id: 'match', grade: '9', stream: 'Biology', subject: 'Physics Paper A' }),
      mkRow({ id: 'general', grade: '9', stream: 'General', subject: 'General Assembly Test' }),
      mkRow({ id: 'wrong-stream', grade: '9', stream: 'Computer', subject: 'Physics Paper A' }),
      mkRow({ id: 'wrong-sub', grade: '9', stream: 'Biology', subject: 'Urdu' }),
      mkRow({ id: 'wrong-grade', grade: '12', stream: 'Biology', subject: 'Physics' }),
    ] as any,
    't-u',
    null,
    { grades: ['9'], streams: ['Medical'], subjects: ['Physics'] }
  );
  assert.deepEqual(teacherResult.entries.map((e) => e.id).sort(), ['general', 'match']);
  assert.equal(teacherResult.filterStats.droppedByGrade, 1);
  assert.equal(teacherResult.filterStats.droppedBySubject, 2);
  assert.equal(teacherResult.filterStats.droppedByDate, 0);
});

test('student/teacher portals remove debug breakdown, queries filter server-side with pagination, strict RLS blocks drafts, and Assessment Centre includes schedule rows', async () => {
  const { getGradeQueryVariants } = await import('../src/lib/fbiseScheduleImportService');
  const { UI_VERSION_BADGE } = await import('../src/utils/version');
  assert.equal(UI_VERSION_BADGE, 'UI V3');
  assert.ok(getGradeQueryVariants('Grade 9').includes('9'));
  assert.ok(getGradeQueryVariants('Grade 9').includes('IX'));
  assert.ok(!getGradeQueryVariants('Grade 9').includes('10'));

  const studentPanel = read('src/components/tests/AssessmentCentre.tsx');
  assert.doesNotMatch(studentPanel, /Filter breakdown/i);
  assert.doesNotMatch(studentPanel, /published rows? found/i);
  assert.doesNotMatch(studentPanel, /switching phase filter/i);
  assert.match(studentPanel, /Your scheduled exams will appear when assigned to your class/);

  const teacherPanel = read('src/components/tests/AssessmentCentre.tsx');
  assert.doesNotMatch(teacherPanel, /Filter breakdown/i);
  assert.doesNotMatch(teacherPanel, /published rows? found/i);
  assert.match(teacherPanel, /Your assigned examinations will appear/);

  const adminPanel = read('src/components/tests/FbiseScheduleAdminPanel.tsx');
  assert.match(adminPanel, /isAdminRole &&/);
  assert.match(adminPanel, /Filter breakdown/);

  for (const badgeFile of [
    'src/components/student/shared/StudentPageHeader.tsx',
    'src/pages/student/StudentAnnouncementsPage.tsx',
    'src/pages/student/StudentChatPage.tsx',
    'src/pages/student/StudentSagePage.tsx',
    'src/pages/admin/AdminChatPage.tsx',
    'src/pages/admin/AdminSagePage.tsx',
    'src/pages/admin/NotesManagerPage.tsx',
    'src/pages/admin/StudentsAdminPage.tsx',
    'src/pages/admin/TeachersPage.tsx',
  ]) {
    const content = read(badgeFile);
    assert.match(content, /UI_VERSION_BADGE/);
    assert.doesNotMatch(content, /badge="UI v2"|>\s*UI v2\s*</i);
  }

  const svc = read('src/lib/fbiseScheduleImportService.ts');
  assert.match(svc, /rpc\('fbise_student_schedule'\)/);
  assert.doesNotMatch(svc.slice(svc.indexOf('export async function listFbiseEntriesForStudent('),svc.indexOf('export async function listFbiseEntriesForStudentWithStats')), /select\('\*'\)/);
  assert.match(svc, /\.range\(from,\s*from \+ SCHEDULE_PAGE_SIZE - 1\)/);

  const sessionSvc = read('src/lib/testSessionService.ts');
  assert.match(sessionSvc, /normalizeStream/);
  assert.match(sessionSvc, /resolveStudentNormalizedStream/);

  const sessions = read('src/components/tests/AssessmentCentre.tsx');
  assert.match(sessions, /listFbiseEntriesForStudent/);
  assert.match(sessions, /listFbiseEntriesForTeacher/);
  assert.match(sessions, /listFbiseEntriesAdmin/);
  assert.match(sessions, /Paper required/);
  assert.match(sessions, /formatScheduleTimeRangePKT/);
  assert.match(sessions, /assessmentStage/);

  const sql = read('supabase/migrations/20261219220000_test_schedule_strict_rls.sql');
  const codeOnly = sql
    .split('\n')
    .map((l) => l.replace(/--.*$/, ''))
    .join('\n');
  assert.doesNotMatch(codeOnly, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(codeOnly, /\bTRUNCATE\b/i);
  assert.doesNotMatch(codeOnly, /\bDELETE\s+FROM\b/i);
  assert.match(codeOnly, /student select own grade published/);
  assert.match(codeOnly, /teacher select assigned grades published/);
  assert.match(codeOnly, /admin all/);
  assert.match(codeOnly, /NOTIFY pgrst,\s*'reload schema'/);
  const policyBodies = codeOnly.match(/CREATE\s+POLICY[\s\S]*?;/gi) || [];
  assert.equal(policyBodies.length, 3);
  for (const body of policyBodies) {
    assert.doesNotMatch(body, /\bJOIN\b/i);
    assert.doesNotMatch(body, /\bFROM\s+public\./i);
  }

  const streamSql = read('supabase/migrations/20261219231000_normalize_stream_rls.sql');
  const streamCodeOnly = streamSql
    .split('\n')
    .map((l) => l.replace(/--.*$/, ''))
    .join('\n');
  assert.doesNotMatch(streamCodeOnly, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(streamCodeOnly, /\bTRUNCATE\b/i);
  assert.doesNotMatch(streamCodeOnly, /\bDELETE\s+FROM\b/i);
  assert.match(streamCodeOnly, /public\.normalize_stream\(/);
  assert.match(streamCodeOnly, /my_student_stream/);
  assert.match(streamCodeOnly, /my_teacher_assigned_streams/);
  assert.match(streamCodeOnly, /student select own grade stream published/);
  assert.match(streamCodeOnly, /teacher select assigned scope published/);
  assert.match(streamCodeOnly, /admin all/);
  assert.match(streamCodeOnly, /NOTIFY pgrst,\s*'reload schema'/);
  const streamPolicyBodies = streamCodeOnly.match(/CREATE\s+POLICY[\s\S]*?;/gi) || [];
  assert.equal(streamPolicyBodies.length, 3);
  for (const body of streamPolicyBodies) {
    assert.doesNotMatch(body, /\bJOIN\b/i);
    assert.doesNotMatch(body, /\bFROM\s+public\./i);
  }
});

test('validateTestPaperPdf and buildTestPaperStoragePath enforce PDF-only 10 MB limit and safe keys', () => {
  assert.deepEqual(
    validateTestPaperPdf({ name: 'Physics Paper.pdf', type: 'application/pdf', size: 1024 }),
    { ok: true }
  );
  assert.deepEqual(
    validateTestPaperPdf({ name: 'notes.docx', type: 'application/msword', size: 1024 }),
    { ok: false, error: 'PDF only' }
  );
  assert.deepEqual(
    validateTestPaperPdf({
      name: 'huge.pdf',
      type: 'application/pdf',
      size: MAX_TEST_PAPER_BYTES + 1,
    }),
    { ok: false, error: 'File too large' }
  );

  const nonce='12345678-1234-4321-9876-123456789abc';
  const path = buildTestPaperStoragePath('entry_123', 'Grade 9 Physics (Final).PDF', 1700000000000,nonce);
  assert.equal(path, 'entry_123/1700000000000-'+nonce+'-grade-9-physics-final.pdf');
  assert.notEqual(buildTestPaperStoragePath('entry_123','paper.pdf',1700000000000),buildTestPaperStoragePath('entry_123','paper.pdf',1700000000000));
  assert.equal(normalizeTestPaperObjectPath(`test-papers/${path}`), path);
  assert.equal(extractPdfFilenameFromPath(path), 'grade-9-physics-final.pdf');
});

test('PortalModal and TestSetupModal enforce portal, mobile sheet, tabs, helper copy, and live-replace confirm', () => {
  const portalSrc = read('src/components/common/PortalModal.tsx');
  assert.match(portalSrc, /createPortal\(/);
  assert.match(portalSrc, /document\.body/);
  assert.match(portalSrc, /fixed inset-0/);
  assert.match(portalSrc, /items-end sm:items-center/);
  assert.match(portalSrc, /max-h-\[90dvh\]/);
  assert.match(portalSrc, /useModalScrollLock/);
  assert.match(portalSrc, /useEscapeToClose/);
  assert.doesNotMatch(portalSrc, /dark:/);
  assert.doesNotMatch(portalSrc, /#F4C430/i);

  const setupSrc = read('src/components/tests/TestSetupModal.tsx');
  assert.match(setupSrc, /PortalModal/);
  assert.match(setupSrc, /ConfirmModal/);
  assert.match(setupSrc, /Existing paper/);
  assert.match(setupSrc, /Upload PDF/);
  assert.match(setupSrc, /Paste link/);
  assert.match(setupSrc, /Choose a paper you already uploaded/);
  assert.match(setupSrc, /Upload a PDF, max 10 MB/);
  assert.match(setupSrc, /Students will see this link at test time/);
  assert.match(setupSrc, /Save Ready = paper hidden; timetable remains visible\. Publish Live = paper accessible during the scheduled time/);
  assert.match(setupSrc, /teacherCanPublishReady/);
  assert.match(setupSrc, /await publishReadyFbiseEntry\(entry\)/);
  assert.match(setupSrc, /Add a paper, PDF or link/);
  assert.match(setupSrc, /Enter a valid https:\/\/ link/);
  assert.doesNotMatch(setupSrc, /dark:/);
  assert.doesNotMatch(setupSrc, /#F4C430/i);
  assert.doesNotMatch(setupSrc, /window\.confirm/);

  const teacherSrc = read('src/components/tests/AssessmentCentre.tsx');
  const adminSrc = read('src/components/tests/FbiseScheduleAdminPanel.tsx');
  assert.match(teacherSrc, /TestSetupModal/);
  assert.match(adminSrc, /TestSetupModal/);
  assert.match(adminSrc, /PortalModal/);

  const studentSrc = read('src/components/tests/AssessmentCentre.tsx');
  assert.doesNotMatch(studentSrc, /getTestPaperSignedUrl|createSignedUrl/);
  assert.match(studentSrc, /await onOpenLinkedTest\(e.linked_test_id\)/);
  assert.match(studentSrc, /!isImportedExamOpen\(e,Date.now\(\)\)/);
  assert.doesNotMatch(studentSrc, /expiresIn:\s*3600/);
  assert.doesNotMatch(studentSrc, /window\.open\(e\.paper_file_path|href=\{e\.paper_file_path/);
  assert.match(studentSrc, /stage==='live'.*Open assessment/);
});

test('test-papers storage SQL migration is additive, idempotent, private, and policy-safe', () => {
  const sql = read('supabase/migrations/20261219232000_test_papers_storage_and_columns.sql');
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
  assert.doesNotMatch(sql, /\bDELETE\s+FROM\b/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS paper_file_path text/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS paper_file_url text/i);
  assert.match(sql, /'test-papers'/);
  assert.match(sql, /public\s*=\s*false/i);
  assert.match(sql, /10485760/);
  assert.match(sql, /application\/pdf/);
  assert.match(sql, /can_student_read_test_paper/);
  assert.match(sql, /NOTIFY pgrst,\s*'reload schema';/i);

  const policies = sql.match(/CREATE POLICY[\s\S]*?;/gi) || [];
  assert.ok(policies.length >= 5, 'Expected teacher/admin CRUD + student select policies');
  for (const body of policies) {
    assert.doesNotMatch(body, /\bJOIN\b/i);
    assert.doesNotMatch(body, /\bFROM\s+public\./i);
  }
});
