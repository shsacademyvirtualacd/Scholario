import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import {
  AUTHOR_NAME_MAX_LEN,
  COMMENT_MAX_LEN,
  COMMENT_MIN_LEN,
  formatCommentDatePKT,
  getCommentInitials,
  validateAuthorName,
  validateCommentText,
} from '../src/lib/commentsService';

const read = (relPath: string) => readFileSync(new URL(`../${relPath}`, import.meta.url), 'utf8');

test('SHS comments section component, service, and pages exist and are mounted', () => {
  for (const file of [
    'src/lib/commentsService.ts',
    'src/components/home/ShsCommentsSection.tsx',
    'src/pages/admin/AdminCommentsPage.tsx',
    'src/pages/public/CommentsPage.tsx',
  ]) {
    assert.equal(existsSync(new URL(`../${file}`, import.meta.url)), true, `Missing ${file}`);
  }

  const home = read('src/pages/HomePage.tsx');
  assert.match(home, /ShsCommentsSection/);

  const router = read('src/app/router.tsx');
  assert.match(router, /path="\/comments"/);
  assert.match(router, /path="\/student\/comments"/);
  assert.match(router, /path="\/admin\/comments"/);

  const navbar = read('src/components/layout/Navbar.tsx');
  assert.match(navbar, /to="\/comments"/);

  const footer = read('src/components/layout/Footer.tsx');
  assert.match(footer, /to="\/comments"/);

  const adminShell = read('src/components/admin/AdminShell.tsx');
  assert.match(adminShell, /path:\s*'\/admin\/comments'/);

  const studentShell = read('src/components/student/StudentShell.tsx');
  assert.match(studentShell, /path:\s*'\/comments'/);
});

test('student and admin comment flows enforce validation, moderation, and backend confirmation', () => {
  const service = read('src/lib/commentsService.ts');
  assert.match(service, /export async function submitStudentOrTeacherComment/);
  assert.match(service, /export async function adminCreateComment/);
  assert.match(service, /export async function adminUpdateComment/);
  assert.match(service, /export async function adminDeleteComment/);
  // Student submissions must always be forced to pending moderation
  assert.match(service, /status:\s*'pending'/);
  assert.match(service, /is_featured:\s*false/);
  // Deletes check returned ID to detect silent RLS rejection
  assert.match(service, /\.delete\(\)[\s\S]*\.select\('id'\)/);

  const section = read('src/components/home/ShsCommentsSection.tsx');
  assert.match(section, /id="shs-comments"/);
  assert.match(section, /submitStudentOrTeacherComment/);
  assert.match(section, /formatCommentDatePKT/);
  assert.match(section, /No published comments yet/);
  assert.doesNotMatch(section, /dangerouslySetInnerHTML/);

  const adminPage = read('src/pages/admin/AdminCommentsPage.tsx');
  assert.match(adminPage, /adminCreateComment/);
  assert.match(adminPage, /adminUpdateComment/);
  assert.match(adminPage, /adminDeleteComment/);
  assert.match(adminPage, /Add Comment Manually/);
  assert.match(adminPage, /ConfirmModal/);
  assert.doesNotMatch(adminPage, /window\.confirm/);
  assert.doesNotMatch(adminPage, /dangerouslySetInnerHTML/);
});

test('SHS comments UI uses light violet palette only (no dark theme or gold accents)', () => {
  for (const file of [
    'src/components/home/ShsCommentsSection.tsx',
    'src/pages/admin/AdminCommentsPage.tsx',
    'src/pages/public/CommentsPage.tsx',
  ]) {
    const content = read(file);
    assert.doesNotMatch(content, /#F4C430/i, `${file} must not use gold accent`);
    assert.doesNotMatch(content, /\bdark:/, `${file} must stay light-only without dark: variants`);
  }
});

test('consolidated SQL migration includes safe non-destructive shs_comments table and RLS', () => {
  const sql = read('supabase/migrations/20261219150000_test_center_and_comments_complete.sql');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.shs_comments/);
  assert.match(sql, /ALTER TABLE public\.shs_comments ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /"shs_comments: read approved"/);
  assert.match(sql, /"shs_comments: member insert pending"/);
  assert.match(sql, /"shs_comments: admin insert"/);
  assert.match(sql, /"shs_comments: admin update"/);
  assert.match(sql, /"shs_comments: admin delete"/);
  // Preserves previous Test Center, Schedule, and class_session_links migration rules
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.test_sessions/);
  assert.match(sql, /"slots: admin delete"/);
  assert.match(sql, /"session_links: admin or teacher update"/);
  // Zero destructive table wipes (ignore SQL comment lines)
  const sqlStatements = sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');
  assert.doesNotMatch(sqlStatements, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sqlStatements, /\bTRUNCATE\b/i);
  assert.doesNotMatch(sqlStatements, /\bDELETE\s+FROM\b/i);
});

test('comment validation and PKT formatting helpers behave properly', () => {
  assert.equal(validateAuthorName(''), 'Display name is required.');
  assert.equal(validateAuthorName('A'), 'Display name must be at least 2 characters long.');
  assert.equal(validateAuthorName('A'.repeat(AUTHOR_NAME_MAX_LEN + 1)) !== null, true);
  assert.equal(validateAuthorName('Ayesha Khan'), null);

  assert.equal(validateCommentText('   '), 'Please write your comment before submitting.');
  assert.equal(validateCommentText('hi'), `Comment must be at least ${COMMENT_MIN_LEN} characters long.`);
  assert.equal(validateCommentText('x'.repeat(COMMENT_MAX_LEN + 1)) !== null, true);
  assert.equal(validateCommentText('Great live classes and helpful teachers!'), null);

  assert.equal(getCommentInitials('Ayesha Khan'), 'AK');
  assert.equal(getCommentInitials('Bilal'), 'BI');
  assert.equal(getCommentInitials(''), 'S');

  const formatted = formatCommentDatePKT('2026-12-19T08:00:00Z');
  assert.match(formatted, /PKT$/);
  assert.match(formatted, /2026/);
});

test('live schema alignment migration adds all missing columns additively with zero destructive SQL', () => {
  const migrationPath = 'supabase/migrations/20261219160000_align_live_schema_complete.sql';
  assert.equal(existsSync(new URL(`../${migrationPath}`, import.meta.url)), true, `Missing ${migrationPath}`);
  const sql = read(migrationPath);

  for (const col of ['is_featured', 'author_name', 'author_class', 'comment_text', 'created_by']) {
    assert.match(sql, new RegExp(`ADD COLUMN IF NOT EXISTS\\s+${col}\\b`), `Missing ADD COLUMN IF NOT EXISTS ${col} for shs_comments`);
  }

  for (const col of ['session_date', 'start_time', 'end_time', 'board_id', 'grade', 'stream_id', 'test_link', 'material_link']) {
    assert.match(sql, new RegExp(`ADD COLUMN IF NOT EXISTS\\s+${col}\\b`), `Missing ADD COLUMN IF NOT EXISTS ${col} for test_sessions`);
  }

  assert.match(sql, /AT TIME ZONE 'Asia\/Karachi'/);
  assert.match(sql, /NOTIFY pgrst,\s*'reload schema'/);

  const sqlStatements = sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');
  assert.doesNotMatch(sqlStatements, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sqlStatements, /\bTRUNCATE\b/i);
  assert.doesNotMatch(sqlStatements, /\bDELETE\s+FROM\b/i);
});

test('codebase and recent migrations contain no posted_by or meeting_url references and dual-write legacy+new fields', () => {
  for (const file of [
    'src/lib/db.ts',
    'src/lib/commentsService.ts',
    'src/lib/testSessionService.ts',
    'functions/api/student-class-meeting.ts',
    'supabase/migrations/20261219150000_test_center_and_comments_complete.sql',
    'supabase/migrations/20261219160000_align_live_schema_complete.sql',
  ]) {
    const content = read(file);
    assert.doesNotMatch(content, /\bposted_by\b/, `${file} must not reference posted_by`);
    assert.doesNotMatch(content, /\bmeeting_url\b/, `${file} must not reference meeting_url`);
  }

  const commentsService = read('src/lib/commentsService.ts');
  for (const key of ['display_name', 'author_name', 'body', 'comment_text']) {
    assert.match(commentsService, new RegExp(`\\b${key}\\b`), `commentsService must support ${key}`);
  }

  const testSessionService = read('src/lib/testSessionService.ts');
  for (const key of [
    'starts_at',
    'ends_at',
    'session_date',
    'start_time',
    'end_time',
    'board',
    'board_id',
    'test_url',
    'test_link',
    'material_url',
    'material_link',
  ]) {
    assert.match(testSessionService, new RegExp(`\\b${key}\\b`), `testSessionService must support ${key}`);
  }
});

test('20261219160000 migration is simple (<350 lines), zero-JOIN in policies, and never references missing columns', () => {
  const sql = read('supabase/migrations/20261219160000_align_live_schema_complete.sql');
  const lineCount = sql.split('\n').length;
  assert.ok(lineCount < 350, `Expected <350 lines, got ${lineCount}`);

  // Header enumerates added columns per table
  assert.match(sql, /COLUMNS ADDED PER TABLE:/);
  assert.match(sql, /public\.shs_comments:/);
  assert.match(sql, /public\.test_sessions:/);
  assert.match(sql, /public\.class_slots/);
  assert.match(sql, /public\.class_session_links/);

  // Helper my_profile_role() uses only profiles.id and profiles.role
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.my_profile_role\(\)/);

  const codeOnly = sql
    .split('\n')
    .map((line) => line.replace(/--.*$/, ''))
    .join('\n');

  // Explicitly forbidden patterns anywhere in code
  for (const forbidden of [
    /\beco\./,
    /\brco\./,
    /\bsc\.board\b/,
    /\bpc\.board\b/,
    /\bec\.board\b/,
    /\brc\.board\b/,
    /\bc\.board\b/,
    /\br\.board_id\b/,
    /\broster\.board_id\b/,
    /\bp\.grade\b/,
    /\bprofiles\.grade\b/,
    /\bp\.board\b/,
    /\bprofiles\.board\b/,
    /\bp\.email\b/,
    /\bprofiles\.email\b/,
    /\br\.suspended\b/,
    /\br\.email\b/,
    /\bshs_comments\.board\b/,
    /\bposted_by\b/,
    /\bmeeting_url\b/,
    /\bpublic\.roster\b/,
    /\bpublic\.enrollments\b/,
    /\bpublic\.classes\b/,
    /\bpublic\.class_offerings\b/,
    /\bpublic\.teachers\b/,
  ]) {
    assert.doesNotMatch(codeOnly, forbidden, `Forbidden pattern matched ${forbidden}`);
  }

  // Assert zero JOIN keywords inside any CREATE POLICY body
  const policyBodies = codeOnly.match(/CREATE\s+POLICY[\s\S]*?;/gi) || [];
  assert.ok(policyBodies.length >= 15, `Expected policies to be defined, found ${policyBodies.length}`);
  for (const body of policyBodies) {
    assert.doesNotMatch(body, /\bJOIN\b/i, `Policy must not contain JOIN: ${body.slice(0, 80)}`);
    assert.doesNotMatch(body, /\bFROM\s+public\./i, `Policy must not query other tables directly: ${body.slice(0, 80)}`);
  }

  // Updated app queries must not select non-existent email/grade from profiles
  const testSessionService = read('src/lib/testSessionService.ts');
  assert.doesNotMatch(testSessionService, /student:profiles\([^)]*\bemail\b/);
  assert.doesNotMatch(testSessionService, /\.from\('profiles'\)\s*\.select\([^)]*\bemail\b/);

  const chatService = read('src/lib/chatService.ts');
  assert.doesNotMatch(chatService, /\.from\('profiles'\)\s*\.select\([^)]*\bemail\b/);

  const pushService = read('src/lib/serverPushService.ts');
  assert.doesNotMatch(pushService, /\.from\('profiles'\)\s*\.select\('[^']*(?<!classes\()\bgrade\b[^']*'\)/);
  assert.match(pushService, /class:classes\(grade,\s*name\)/);
});

test('20261219160000 migration parses strictly against proven live columns UNION columns added earlier in the file', () => {
  const sql = read('supabase/migrations/20261219160000_align_live_schema_complete.sql');
  const lines = sql.split('\n');
  const codeLines = lines.map((line) => line.replace(/--.*$/, ''));

  // Proven core live columns (strictly excludes classes.board/stream and class_offerings.grade/board_id)
  const liveTableColumns: Record<string, Set<string>> = {
    profiles: new Set([
      'id', 'full_name', 'role', 'avatar_url', 'phone', 'class_id', 'board_id',
      'stream_id', 'created_at', 'updated_at', 'stream', 'status', 'last_seen_at',
      'display_name', 'username', 'firebase_uid', 'class_name',
    ]),
    classes: new Set([
      'id', 'name', 'grade', 'board_id', 'stream_id', 'description', 'created_at',
      'updated_at', 'is_active', 'archived_at', 'teacher_id',
    ]),
    class_offerings: new Set(['id', 'class_id', 'teacher_id']),
    enrollments: new Set(['id', 'student_id', 'offering_id', 'enrolled_at']),
    roster: new Set(['id', 'profile_id', 'board_id', 'stream_id', 'class_ids', 'created_at', 'updated_at']),
    teachers: new Set([
      'id', 'full_name', 'email', 'phone', 'subjects', 'bio', 'avatar_url',
      'user_id', 'created_at', 'updated_at', 'is_active', 'status',
    ]),
    class_slots: new Set([
      'id', 'offering_id', 'day_of_week', 'start_time', 'end_time', 'room_or_link',
      'is_cancelled', 'created_at', 'custom_title', 'class_id', 'stream_id',
      'last_reminder_sent_at', 'link_updated_by', 'link_updated_at',
      'link_updated_by_role', 'substitute_teacher_id', 'substitute_teacher_name',
      'is_deleted', 'deleted_at', 'updated_by',
    ]),
    class_session_links: new Set([
      'id', 'slot_id', 'offering_id', 'session_date', 'link_url', 'created_by',
      'created_at', 'updated_at', 'link_updated_by', 'link_updated_at',
      'link_updated_by_role', 'substitute_teacher_id', 'substitute_teacher_name',
      'batch_group_id',
    ]),
    shs_comments: new Set([
      'id', 'user_id', 'display_name', 'author_role', 'class_id', 'body', 'rating',
      'status', 'created_at', 'updated_at', 'moderated_by', 'moderated_at',
    ]),
    test_sessions: new Set([
      'id', 'title', 'class_id', 'subject', 'teacher_id', 'test_id', 'test_title',
      'test_url', 'material_url', 'instructions', 'starts_at', 'ends_at', 'status',
      'visibility', 'created_by', 'created_at', 'updated_at', 'board', 'stream',
      'teacher_name', 'duration_minutes', 'duplicated_from', 'updated_by',
    ]),
    tests: new Set(['id']),
  };

  // Dynamically parse every ALTER TABLE public.<table> ... ADD COLUMN IF NOT EXISTS <col>
  // and record the line number where each column becomes valid.
  const addedColumnLine: Record<string, Map<string, number>> = {};
  let activeAlterTable: string | null = null;
  codeLines.forEach((line, idx) => {
    const lineNo = idx + 1;
    const alterMatch = line.match(/ALTER\s+TABLE\s+public\.([a-z_][a-z0-9_]*)\b/i);
    if (alterMatch) {
      activeAlterTable = alterMatch[1].toLowerCase();
      // Single-line ALTER TABLE ... ADD COLUMN IF NOT EXISTS ...
      const inlineAdd = line.match(/ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+([a-z_][a-z0-9_]*)\b/i);
      if (inlineAdd) {
        addedColumnLine[activeAlterTable] ??= new Map();
        addedColumnLine[activeAlterTable].set(inlineAdd[1].toLowerCase(), lineNo);
      }
      if (line.includes(';')) activeAlterTable = null;
      return;
    }
    if (activeAlterTable) {
      const addMatch = line.match(/ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+([a-z_][a-z0-9_]*)\b/i);
      if (addMatch) {
        addedColumnLine[activeAlterTable] ??= new Map();
        addedColumnLine[activeAlterTable].set(addMatch[1].toLowerCase(), lineNo);
      }
      if (line.includes(';')) activeAlterTable = null;
    }
  });

  // Scope FROM/JOIN/UPDATE alias mappings per statement (matching Postgres name resolution)
  // while checking every alias.col AND table.col against live UNION added-earlier.
  const skipKeywords = new Set(['on', 'where', 'set', 'values', 'inner', 'left', 'right', 'join', 'using', 'returning']);
  const checkAllowed = (table: string, col: string, lineNo: number, rawRef: string) => {
    const liveCols = liveTableColumns[table];
    if (!liveCols) return;
    if (liveCols.has(col)) return;
    const addedAt = addedColumnLine[table]?.get(col);
    assert.ok(
      addedAt !== undefined && addedAt < lineNo,
      `Line ${lineNo}: invalid or premature reference "${rawRef}" (table public.${table}, addedAt=${addedAt ?? 'never'})`
    );
  };

  let stmtLines: Array<{ line: string; lineNo: number }> = [];
  const flushStatement = () => {
    if (stmtLines.length === 0) return;
    const stmtText = stmtLines.map((s) => s.line).join('\n');
    const aliasToTable = new Map<string, string>();
    const defRegex = /\b(?:FROM|JOIN|UPDATE)\s+public\.([a-z_][a-z0-9_]*)(?:\s+([a-z_][a-z0-9_]*))?\b/gi;
    let defMatch: RegExpExecArray | null;
    while ((defMatch = defRegex.exec(stmtText)) !== null) {
      const table = defMatch[1].toLowerCase();
      const maybeAlias = defMatch[2]?.toLowerCase();
      if (maybeAlias && !skipKeywords.has(maybeAlias) && liveTableColumns[table]) {
        aliasToTable.set(maybeAlias, table);
      }
    }

    for (const { line, lineNo } of stmtLines) {
      const refRegex = /\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi;
      let refMatch: RegExpExecArray | null;
      while ((refMatch = refRegex.exec(line)) !== null) {
        const prefix = refMatch[1].toLowerCase();
        const col = refMatch[2].toLowerCase();
        if (prefix === 'public' || prefix === 'auth' || prefix === 'information_schema' || prefix === 'new') continue;
        if (liveTableColumns[prefix]) {
          checkAllowed(prefix, col, lineNo, refMatch[0]);
        } else if (aliasToTable.has(prefix)) {
          const table = aliasToTable.get(prefix)!;
          checkAllowed(table, col, lineNo, refMatch[0]);
        }
      }
    }
    stmtLines = [];
  };

  codeLines.forEach((line, idx) => {
    stmtLines.push({ line, lineNo: idx + 1 });
    if (line.includes(';')) flushStatement();
  });
  flushStatement();
});



