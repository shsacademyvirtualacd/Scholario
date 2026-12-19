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
