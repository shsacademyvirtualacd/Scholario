import * as XLSX from 'xlsx';
import { supabase, isSupabaseConfigured } from './supabase';
import { getPKTTodayString, normalizeGradeKey } from './testSessionService';
import {
  normalizeStream,
  deriveStreamFromSubjects,
  resolveStudentNormalizedStream,
  formatStreamLabel,
} from './streamUtils';

export { normalizeStream, deriveStreamFromSubjects, resolveStudentNormalizedStream, formatStreamLabel };

export type FbisePhase =
  | 'round_1'
  | 'round_2'
  | 'half_book'
  | 'flp'
  | 'sunday_test'
  | 'custom';

export type FbiseSetupStatus =
  | 'pending_setup'
  | 'ready'
  | 'live'
  | 'completed'
  | 'overdue';

export type FbiseEntryStatus = 'draft' | 'published' | 'live' | 'closed';

export interface FbiseScheduleBatch {
  id: string;
  file_name: string;
  criteria_file_name: string | null;
  criteria_notes: string | null;
  default_grade: string | null;
  default_stream: string | null;
  total_rows: number;
  imported_rows: number;
  status: 'draft' | 'published' | 'archived';
  uploaded_by: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FbiseScheduleEntry {
  id: string;
  batch_id: string | null;
  board_id: string;
  session_name?: string;
  grade: string;
  stream: string;
  phase: FbisePhase;
  phase_label: string;
  subject: string;
  test_date: string; // YYYY-MM-DD (Asia/Karachi PKT)
  session_date?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  start_time: string | null; // HH:MM
  end_time: string | null; // HH:MM
  duration_minutes: number | null;
  total_marks: number | null;
  syllabus: string | null;
  instructions: string | null;
  teacher_id: string | null;
  teacher_user_id: string | null;
  teacher_name: string | null;
  setup_status: FbiseSetupStatus;
  linked_test_id: string | null;
  test_url: string | null;
  paper_file_path?: string | null;
  paper_file_url?: string | null;
  material_url: string | null;
  result_summary: string | null;
  status: FbiseEntryStatus;
  source_row_number: number | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ParsedScheduleDraftRow {
  tempId: string;
  sourceFileName: string;
  sheetName: string;
  sourceRowNumber: number;
  session_name: string;
  grade: string;
  stream: string;
  phase: FbisePhase;
  phase_label: string;
  subject: string;
  test_date: string;
  start_time: string;
  end_time: string;
  duration_minutes: number | null;
  total_marks: number | null;
  syllabus: string;
  instructions: string;
  teacher_id: string | null;
  teacher_user_id: string | null;
  teacher_name: string;
  included: boolean;
  warnings: string[];
  isDuplicate?: boolean;
}

export interface FbiseEntryInput {
  batch_id?: string | null;
  board_id?: string;
  session_name?: string | null;
  grade: string;
  stream: string;
  phase: FbisePhase;
  phase_label?: string;
  subject: string;
  test_date: string;
  start_time?: string | null;
  end_time?: string | null;
  duration_minutes?: number | null;
  total_marks?: number | null;
  syllabus?: string | null;
  instructions?: string | null;
  teacher_id?: string | null;
  teacher_user_id?: string | null;
  teacher_name?: string | null;
  setup_status?: FbiseSetupStatus;
  linked_test_id?: string | null;
  test_url?: string | null;
  paper_file_path?: string | null;
  paper_file_url?: string | null;
  material_url?: string | null;
  result_summary?: string | null;
  status: FbiseEntryStatus;
  source_row_number?: number | null;
}

export const FBISE_PHASE_LABELS: Record<FbisePhase, string> = {
  round_1: 'Round 1',
  round_2: 'Round 2',
  half_book: 'Half Book',
  flp: 'FLP',
  sunday_test: 'Sunday Test',
  custom: 'Scheduled Test',
};

export const FBISE_PHASE_CHIP_STYLE: Record<FbisePhase, string> = {
  round_1: 'bg-violet-50 text-violet-700 border-violet-200',
  round_2: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  half_book: 'bg-amber-50 text-amber-800 border-amber-200',
  flp: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200',
  sunday_test: 'bg-sky-50 text-sky-700 border-sky-200',
  custom: 'bg-slate-100 text-slate-700 border-slate-200',
};

export const FBISE_GRADE_CHIP_STYLE = 'bg-slate-100 text-slate-800 border-slate-200';
export const FBISE_STREAM_CHIP_STYLE = 'bg-teal-50 text-teal-800 border-teal-200';
export const FBISE_SESSION_CHIP_STYLE = 'bg-violet-50 text-violet-800 border-violet-200';

export function getScheduleStatusMeta(
  entry: Pick<FbiseScheduleEntry, 'status' | 'teacher_id' | 'teacher_user_id' | 'teacher_name'>
): { label: 'Draft' | 'Published' | 'Needs setup'; className: string } {
  const status = String(entry.status || '').trim().toLowerCase();
  if (status === 'draft') {
    return {
      label: 'Draft',
      className: 'bg-slate-100 text-slate-700 border-slate-200',
    };
  }
  const hasTeacher = Boolean(
    entry.teacher_id || entry.teacher_user_id || String(entry.teacher_name || '').trim()
  );
  if (!hasTeacher && status !== 'closed') {
    return {
      label: 'Needs setup',
      className: 'bg-rose-50 text-rose-700 border-rose-200',
    };
  }
  return {
    label: 'Published',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  };
}

export function normalizeFbiseGrade(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
  if (!cleaned) return '';

  // Direct numeric forms: "9", "Grade 9", "9th", "Class 10"
  const numMatch = cleaned.match(/^(?:grade|class|gr|std)?\s*(9|10|11|12)(?:th|st|nd|rd)?$/);
  if (numMatch) return numMatch[1];

  // Roman numerals & board equivalents
  if (/^(?:grade\s+|class\s+)?ix$/.test(cleaned) || /^(?:ssc\s*i|ssc\s*1|matric\s*part\s*1|matric\s*i)$/.test(cleaned)) {
    return '9';
  }
  if (/^(?:grade\s+|class\s+)?x$/.test(cleaned) || /^(?:ssc\s*ii|ssc\s*2|matric\s*part\s*2|matric\s*ii)$/.test(cleaned)) {
    return '10';
  }
  if (/^(?:grade\s+|class\s+)?xi$/.test(cleaned) || /^(?:hssc\s*i|hssc\s*1|f\.?sc\s*i|1st\s*year|first\s*year)$/.test(cleaned)) {
    return '11';
  }
  if (/^(?:grade\s+|class\s+)?xii$/.test(cleaned) || /^(?:hssc\s*ii|hssc\s*2|f\.?sc\s*ii|2nd\s*year|second\s*year)$/.test(cleaned)) {
    return '12';
  }

  return normalizeGradeKey(cleaned);
}

export function getGradeQueryVariants(rawGrade: unknown): string[] {
  const norm = normalizeFbiseGrade(rawGrade);
  const variantsByGrade: Record<string, string[]> = {
    '9': ['9', 'Grade 9', 'grade 9', '9th', 'Class 9', 'IX', 'ix', 'SSC-I', 'SSC I', 'SSC-1', 'SSC 1'],
    '10': ['10', 'Grade 10', 'grade 10', '10th', 'Class 10', 'X', 'x', 'SSC-II', 'SSC II', 'SSC-2', 'SSC 2'],
    '11': ['11', 'Grade 11', 'grade 11', '11th', 'Class 11', 'XI', 'xi', 'HSSC-I', 'HSSC I', 'HSSC-1', 'HSSC 1', '1st Year'],
    '12': ['12', 'Grade 12', 'grade 12', '12th', 'Class 12', 'XII', 'xii', 'HSSC-II', 'HSSC II', 'HSSC-2', 'HSSC 2', '2nd Year'],
  };
  if (norm && variantsByGrade[norm]) return variantsByGrade[norm];
  const raw = String(rawGrade ?? '').trim();
  return raw ? [raw] : [];
}

export function normalizeFbiseStreamForMatch(raw: unknown): string {
  const norm = normalizeFbiseStream(raw).trim().toLowerCase();
  if (!norm || norm === 'general' || norm === 'all' || norm === 'all streams' || norm === 'common') {
    return '';
  }
  return norm;
}

export function mapStudentStreamForMatch(raw: unknown): string {
  return normalizeStream(raw);
}

export function getStreamQueryVariants(rawStream: unknown): string[] {
  const canonical = normalizeStream(rawStream);
  if (canonical === 'general') return [];
  if (canonical === 'medical') {
    return ['medical', 'pre-medical', 'pre medical', 'biology', 'bio'];
  }
  if (canonical === 'computer') {
    return ['computer', 'computer science', 'ics', 'cs'];
  }
  if (canonical === 'pre-engineering') {
    return ['pre-engineering', 'pre engineering', 'engineering'];
  }
  const raw = String(rawStream ?? '').trim();
  return Array.from(new Set([raw, canonical].filter(Boolean)));
}

export function buildStreamOrFilter(streams: string[]): string {
  const clauses = new Set<string>([
    'stream.is.null',
    'stream.eq.""',
    'stream.ilike.general',
    'stream.ilike.all',
    'stream.ilike.common',
  ]);
  for (const raw of streams) {
    for (const v of getStreamQueryVariants(raw)) {
      const cleaned = v.replace(/[,()"]/g, '').trim();
      if (!cleaned) continue;
      if (/\s/.test(cleaned)) {
        clauses.add(`stream.ilike."${cleaned}"`);
      } else {
        clauses.add(`stream.ilike.${cleaned}`);
      }
    }
  }
  return Array.from(clauses).join(',');
}

export function normalizeBoardForMatch(raw: unknown): string {
  const low = String(raw ?? '').trim().toLowerCase();
  if (!low) return '';
  if (low.includes('fbise') || low.includes('federal')) return 'fbise';
  return low;
}

export function getNormalizedEntryPhase(
  entry: Pick<FbiseScheduleEntry, 'phase' | 'phase_label'>
): FbisePhase {
  const byPhase = normalizeFbisePhase(entry.phase);
  if (byPhase.phase !== 'custom') return byPhase.phase;
  const byLabel = normalizeFbisePhase(entry.phase_label);
  return byLabel.phase;
}

export function sortScheduleEntriesAscending<T extends Pick<FbiseScheduleEntry, 'test_date' | 'start_time' | 'subject'>>(
  entries: T[]
): T[] {
  return [...entries].sort((a, b) => {
    const da = String(a.test_date || '').trim().slice(0, 10) || '9999-12-31';
    const dbDate = String(b.test_date || '').trim().slice(0, 10) || '9999-12-31';
    if (da !== dbDate) return da.localeCompare(dbDate);
    const ta = String(a.start_time || '').trim().slice(0, 5) || '99:99';
    const tb = String(b.start_time || '').trim().slice(0, 5) || '99:99';
    if (ta !== tb) return ta.localeCompare(tb);
    return String(a.subject || '').localeCompare(String(b.subject || ''));
  });
}

export interface StudentScheduleFilterStats {
  totalPublished: number;
  droppedByBoard: number;
  droppedByGrade: number;
  droppedByStream: number;
  droppedByDate: number;
  matchedCount: number;
  streamIgnoredForGrade: boolean;
  mappedStudentStream: string;
}

export interface TeacherScheduleFilterStats {
  totalPublished: number;
  droppedByGrade: number;
  droppedBySubject: number;
  droppedByDate: number;
  matchedCount: number;
  assignedGrades: string[];
  assignedSubjects: string[];
}

export function formatScheduleDateChip(dateStr?: string | null): string {
  const clean = String(dateStr || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean || 'Date TBA';
  const dt = new Date(`${clean}T12:00:00+05:00`);
  if (Number.isNaN(dt.getTime())) return clean;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Karachi',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).formatToParts(dt);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  return `${get('weekday')}, ${get('day')} ${get('month')} ${get('year')}`;
}

export function formatScheduleTimeRangePKT(
  startTime?: string | null,
  endTime?: string | null
): string {
  const fmt = (t?: string | null) => {
    if (!t) return '';
    const [hhRaw, mmRaw] = String(t).split(':');
    const h = Number(hhRaw);
    const m = Number(mmRaw || 0);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return '';
    const period = h >= 12 ? 'PM' : 'AM';
    const hour12 = h % 12 || 12;
    return `${hour12}:${String(m).padStart(2, '0')} ${period}`;
  };
  const s = fmt(startTime);
  const e = fmt(endTime);
  if (s && e) return `${s} - ${e} PKT`;
  if (s) return `${s} PKT`;
  return 'Time TBA';
}

export function formatRelativeCountdownPKT(
  entry: Pick<FbiseScheduleEntry, 'test_date' | 'start_time' | 'end_time' | 'status'>,
  nowMs: number = Date.now()
): string {
  const cleanDate = String(entry.test_date || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return 'Scheduled';

  const status = String(entry.status || '').toLowerCase();
  const startClock = (entry.start_time || '09:00').slice(0, 5);
  const endClock = (entry.end_time || '23:59').slice(0, 5);
  const startMs = new Date(`${cleanDate}T${startClock}:00+05:00`).getTime();
  const endMs = new Date(`${cleanDate}T${endClock}:00+05:00`).getTime();

  if (status === 'live' || (!Number.isNaN(startMs) && !Number.isNaN(endMs) && nowMs >= startMs && nowMs <= endMs)) {
    return 'Live Now';
  }
  if (status === 'closed') return 'Completed';

  const todayPKT = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(nowMs));

  const targetDayMs = new Date(`${cleanDate}T00:00:00+05:00`).getTime();
  const todayDayMs = new Date(`${todayPKT}T00:00:00+05:00`).getTime();
  const dayDiff = Math.round((targetDayMs - todayDayMs) / 86400000);

  if (dayDiff === 0) {
    if (!Number.isNaN(endMs) && nowMs > endMs) return 'Completed';
    return 'Today';
  }
  if (dayDiff === 1) return 'Tomorrow';
  if (dayDiff > 1) return `in ${dayDiff} days`;
  if (dayDiff === -1) return 'Yesterday';
  return `${Math.abs(dayDiff)} days ago`;
}

export const FBISE_STREAMS_BY_GRADE: Record<string, string[]> = {
  '9': ['Biology', 'Computer'],
  '10': ['Biology', 'Computer'],
  '11': ['Pre-Medical', 'Pre-Engineering', 'ICS'],
  '12': ['Pre-Medical', 'Pre-Engineering', 'ICS'],
};

export const FBISE_GRADES = ['9', '10', '11', '12'] as const;
export const FBISE_SESSION_START_DATE = '2026-12-28';
export const DEFAULT_WINDOW_DAYS_BEFORE = 7;
export const DEFAULT_SESSION_NAME = 'General';
export const DEFAULT_DEDUPE_COLUMNS = [
  'board_id',
  'grade',
  'stream',
  'subject',
  'test_date',
  'phase',
  'session_name',
] as const;

export function normalizeSessionName(raw: unknown): string {
  const trimmed = String(raw ?? '').trim();
  return trimmed || DEFAULT_SESSION_NAME;
}

export function buildDedupeKey(row: Record<string, any>, columns: readonly string[]): string {
  return columns
    .map((col) => String(row?.[col] ?? '').trim().toLowerCase())
    .join('|');
}

export function dedupeSchedulePayloads<T extends Record<string, any>>(
  rows: T[],
  columns: readonly string[] = DEFAULT_DEDUPE_COLUMNS
): { unique: T[]; skippedCount: number } {
  const seen = new Set<string>();
  const unique: T[] = [];
  let skippedCount = 0;
  for (const row of rows) {
    const key = buildDedupeKey(row, columns);
    if (seen.has(key)) {
      skippedCount += 1;
      continue;
    }
    seen.add(key);
    unique.push(row);
  }
  return { unique, skippedCount };
}

export function parseUniqueConstraintColumns(err: any): string[] {
  const text = `${String(err?.details || '')} ${String(err?.message || '')}`;
  const match = text.match(/Key\s*\((.+?)\)\s*=/i);
  if (!match) return [];
  return match[1]
    .split(',')
    .map((part) =>
      part
        .trim()
        .replace(/^(lower|upper|btrim|trim)\s*\(/i, '')
        .replace(/\)+$/g, '')
        .replace(/::[a-z0-9_\s]+$/i, '')
        .replace(/^"|"$/g, '')
        .trim()
    )
    .filter((col) => /^[a-z_][a-z0-9_]*$/i.test(col));
}

export function validateDraftRowsForSave(
  rows: ParsedScheduleDraftRow[]
): { rowNumber: number; missing: string[] }[] {
  const issues: { rowNumber: number; missing: string[] }[] = [];
  rows.forEach((r, idx) => {
    if (!r.included) return;
    const missing: string[] = [];
    if (!String(r.test_date || '').trim()) missing.push('Date');
    if (!String(r.subject || '').trim()) missing.push('Subject');
    const normGrade = normalizeGradeKey(r.grade);
    if (!normGrade || !['9', '10', '11', '12'].includes(normGrade)) missing.push('Grade (9–12)');
    if (!String(r.session_name ?? '').trim()) missing.push('Session');
    if (missing.length > 0) {
      issues.push({ rowNumber: r.sourceRowNumber || idx + 1, missing });
    }
  });
  return issues;
}

export function formatDraftValidationError(
  issues: { rowNumber: number; missing: string[] }[]
): string {
  const preview = issues
    .slice(0, 5)
    .map((item) => `Row ${item.rowNumber} (missing ${item.missing.join(', ')})`)
    .join('; ');
  const extra = issues.length > 5 ? ` and ${issues.length - 5} more row(s)` : '';
  return `Cannot save yet: ${preview}${extra}. Fill in the required fields or untick those rows.`;
}

export interface FbiseScheduleSettings {
  window_days_before: number;
  allow_sunday_override: boolean;
  session_start_date: string;
}

export function getTeacherWindowOpenDatePKT(
  testDate: string,
  windowDaysBefore: number = DEFAULT_WINDOW_DAYS_BEFORE
): string {
  const ms = new Date(`${testDate}T00:00:00+05:00`).getTime();
  if (Number.isNaN(ms)) return testDate;
  const openMs = ms - Math.max(0, windowDaysBefore) * 86400000;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(openMs));
}

export function isTeacherWindowOpenPKT(
  testDate: string,
  windowDaysBefore: number = DEFAULT_WINDOW_DAYS_BEFORE,
  todayPKT: string = getPKTTodayString()
): boolean {
  if (!testDate) return false;
  const openDate = getTeacherWindowOpenDatePKT(testDate, windowDaysBefore);
  return todayPKT >= openDate;
}

export function isSundayDatePKT(dateStr: string): boolean {
  const dt = new Date(`${dateStr}T12:00:00+05:00`);
  if (Number.isNaN(dt.getTime())) return false;
  const day = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Karachi',
    weekday: 'short',
  }).format(dt);
  return day.toLowerCase().startsWith('sun');
}

export function formatFbiseError(err: any, fallback: string): string {
  const raw = String(err?.message || err?.error_description || '');
  const code = String(err?.code || '');
  if (
    code === '42P01' ||
    code === 'PGRST205' ||
    /relation .*(test_schedule_|fbise_schedule_).* does not exist/i.test(raw) ||
    /could not find the table .*(test_schedule_|fbise_schedule_)/i.test(raw)
  ) {
    return 'The test schedule tables are not ready yet. Please contact the administrator.';
  }
  if (
    code === '42703' ||
    code === 'PGRST204' ||
    /column .*(test_schedule_|fbise_schedule_).* does not exist/i.test(raw) ||
    /could not find the .* column of .*(test_schedule_|fbise_schedule_)/i.test(raw)
  ) {
    return 'The test schedule table is missing a required column. Please run supabase/migrations/20261219190000_align_test_schedule_tables.sql in Supabase SQL Editor.';
  }
  if (code === '23514' || /violates check constraint/i.test(raw)) {
    const match = raw.match(/check constraint "([^"]+)"/i);
    const constraint = match ? match[1] : 'validation rule';
    if (/status/i.test(constraint)) {
      return `Schedule status was rejected by database rule "${constraint}". Please update the status constraint in Supabase and retry.`;
    }
    return `A schedule value was rejected by database rule "${constraint}". Please check phase, grade, stream, session, or status.`;
  }
  if (code === '23502' || /violates not-null constraint/i.test(raw)) {
    const match = raw.match(/column "([^"]+)"/i);
    const col = match ? match[1] : 'a required field';
    return `Missing required field "${col}". Please fill it in and try again.`;
  }
  if (code === '23505' || /violates unique constraint|duplicate key value/i.test(raw)) {
    const match = raw.match(/unique constraint "([^"]+)"/i);
    const constraint = match ? match[1] : 'ux_tse_dedupe';
    return `Some rows duplicate existing schedule entries ("${constraint}"). Review duplicates and try again.`;
  }
  if (code === '42501' || /row-level security|permission denied/i.test(raw)) {
    return 'You do not have permission to access or update these schedule rows yet.';
  }
  return fallback;
}

export function normalizeFbisePhase(raw: unknown): { phase: FbisePhase; label: string } {
  const text = String(raw ?? '').trim();
  const low = text.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (!low) return { phase: 'custom', label: 'Scheduled Test' };
  if (/\bsunday\b/.test(low)) return { phase: 'sunday_test', label: text || 'Sunday Test' };
  if (/\bflp\b|full\s*length|full\s*book|full\s*paper/.test(low)) {
    return { phase: 'flp', label: text || 'FLP' };
  }
  if (/half\s*book|1\/2\s*book|mid\s*book/.test(low)) {
    return { phase: 'half_book', label: text || 'Half Book' };
  }
  if (/round\s*1|\br1\b|phase\s*1|first\s*round/.test(low)) {
    return { phase: 'round_1', label: text || 'Round 1' };
  }
  if (/round\s*2|\br2\b|phase\s*2|second\s*round/.test(low)) {
    return { phase: 'round_2', label: text || 'Round 2' };
  }
  return { phase: 'custom', label: text };
}

export function normalizeFbiseStream(raw: unknown): string {
  const text = String(raw ?? '').trim();
  const low = text.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (!low) return '';
  if (/pre\s*med/.test(low)) return 'Pre-Medical';
  if (/pre\s*eng/.test(low)) return 'Pre-Engineering';
  if (/\bics\b|computer\s*science/.test(low)) return 'ICS';
  if (/\bbio/.test(low)) return 'Biology';
  if (/\bcomp|\bcs\b/.test(low)) return 'Computer';
  return text;
}

export function inferGradeFromText(text: string): string {
  const low = String(text || '').toLowerCase();
  const m = low.match(/(?:grade|class|gr)?\s*(9|10|11|12)(?:th|st|nd|rd)?\b/);
  if (m) return m[1];
  if (/first\s*year|1st\s*year|hssc\s*i\b|hssc\s*1\b|f\.?sc\s*i\b/.test(low)) return '11';
  if (/second\s*year|2nd\s*year|hssc\s*ii\b|hssc\s*2\b|f\.?sc\s*ii\b/.test(low)) return '12';
  if (/ssc\s*i\b|ssc\s*1\b|matric\s*part\s*1/.test(low)) return '9';
  if (/ssc\s*ii\b|ssc\s*2\b|matric\s*part\s*2/.test(low)) return '10';
  return '';
}

export function inferStreamFromText(text: string, grade: string): string {
  const normalized = normalizeFbiseStream(text);
  if (normalized && normalized !== text) return normalized;
  const low = String(text || '').toLowerCase();
  if (/pre\s*med/.test(low)) return 'Pre-Medical';
  if (/pre\s*eng/.test(low)) return 'Pre-Engineering';
  if (/\bics\b/.test(low)) return 'ICS';
  if (/\bbio/.test(low)) return grade === '11' || grade === '12' ? 'Pre-Medical' : 'Biology';
  if (/\bcomp|\bcs\b/.test(low)) return grade === '11' || grade === '12' ? 'ICS' : 'Computer';
  return '';
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function parseSpreadsheetDateToISO(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';

  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getUTCFullYear()}-${pad2(value.getUTCMonth() + 1)}-${pad2(value.getUTCDate())}`;
  }

  if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 80000) {
    const ssf = (XLSX as any).SSF || (XLSX as any).default?.SSF;
    if (ssf && typeof ssf.parse_date_code === 'function') {
      const parsed = ssf.parse_date_code(value);
      if (parsed && parsed.y && parsed.m && parsed.d) {
        return `${parsed.y}-${pad2(parsed.m)}-${pad2(parsed.d)}`;
      }
    }
    // Excel epoch fallback (1899-12-30 UTC)
    const utcMs = Math.round((value - 25569) * 86400 * 1000);
    const dt = new Date(utcMs);
    if (!Number.isNaN(dt.getTime())) {
      return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
    }
  }

  const str = String(value).trim();
  if (!str) return '';

  // ISO YYYY-MM-DD
  const isoMatch = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${pad2(Number(isoMatch[2]))}-${pad2(Number(isoMatch[3]))}`;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmyMatch) {
    const a = Number(dmyMatch[1]);
    const b = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    // Assume DD/MM/YYYY (Pakistan convention) unless b > 12
    const day = b > 12 ? b : a;
    const month = b > 12 ? a : b;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${y}-${pad2(month)}-${pad2(day)}`;
    }
  }

  // Only attempt native Date parse if text contains a month name (avoids "ROUND 1" -> year 2001)
  if (/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/i.test(str)) {
    const dt = new Date(str);
    if (!Number.isNaN(dt.getTime())) {
      const pkt = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Karachi',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(dt);
      if (/^\d{4}-\d{2}-\d{2}$/.test(pkt)) return pkt;
    }
  }

  return '';
}

export function parseSpreadsheetTime(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 1) {
    const totalMinutes = Math.round(value * 24 * 60);
    const hh = Math.floor(totalMinutes / 60) % 24;
    const mm = totalMinutes % 60;
    return `${pad2(hh)}:${pad2(mm)}`;
  }
  const str = String(value).trim();
  const m = str.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i);
  if (!m) return '';
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  const mer = (m[3] || '').toLowerCase();
  if (mer === 'pm' && hh < 12) hh += 12;
  if (mer === 'am' && hh === 12) hh = 0;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return '';
  return `${pad2(hh)}:${pad2(mm)}`;
}

function normalizeHeaderKey(h: string): string {
  return String(h || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const HEADER_ALIASES: Record<string, string[]> = {
  test_date: ['date', 'test date', 'exam date', 'scheduled date', 'schedule date'],
  session_name: ['session', 'session name', 'shift', 'academic session', 'batch'],
  phase: ['phase', 'round', 'test phase', 'test type', 'category', 'cycle', 'term'],
  grade: ['grade', 'class', 'level', 'class grade'],
  stream: ['stream', 'group', 'track', 'program', 'discipline', 'combination'],
  subject: ['subject', 'paper', 'course', 'subject name'],
  syllabus: ['syllabus', 'chapters', 'topics', 'portion', 'course outline', 'chapter', 'content'],
  total_marks: ['total marks', 'marks', 'max marks', 'score'],
  duration_minutes: ['duration', 'duration minutes', 'duration min', 'time allowed', 'minutes'],
  start_time: ['start time', 'starts at', 'from time', 'time', 'test time'],
  end_time: ['end time', 'ends at', 'to time'],
  teacher_name: ['teacher', 'teacher name', 'assigned teacher', 'instructor', 'faculty'],
  instructions: ['instructions', 'notes', 'remarks', 'details', 'description'],
};

function matchHeaderField(header: string): string | null {
  const norm = normalizeHeaderKey(header);
  if (!norm) return null;
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.includes(norm)) return field;
  }
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.some((a) => norm.includes(a))) return field;
  }
  return null;
}

export function flagDuplicateDraftRows(rows: ParsedScheduleDraftRow[]): ParsedScheduleDraftRow[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const key = [
      normalizeGradeKey(r.grade),
      r.stream.trim().toLowerCase(),
      r.subject.trim().toLowerCase(),
      r.test_date.trim(),
      r.phase,
    ].join('|');
    if (r.subject && r.test_date) counts.set(key, (counts.get(key) || 0) + 1);
  }
  return rows.map((r) => {
    const key = [
      normalizeGradeKey(r.grade),
      r.stream.trim().toLowerCase(),
      r.subject.trim().toLowerCase(),
      r.test_date.trim(),
      r.phase,
    ].join('|');
    const isDuplicate = (counts.get(key) || 0) > 1;
    return {
      ...r,
      isDuplicate,
    };
  });
}

export function parseWorkbookBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  defaults?: {
    grade?: string;
    stream?: string;
    phase?: FbisePhase;
    startTime?: string;
    endTime?: string;
  }
): ParsedScheduleDraftRow[] {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  const results: ParsedScheduleDraftRow[] = [];
  const fileGrade = normalizeGradeKey(defaults?.grade || inferGradeFromText(fileName));
  const fileStream = defaults?.stream || inferStreamFromText(fileName, fileGrade);

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
    if (!matrix.length) continue;

    // Locate header row within the first 12 rows
    let headerIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < Math.min(12, matrix.length); i++) {
      const row = matrix[i] || [];
      let score = 0;
      for (const cell of row) {
        if (matchHeaderField(String(cell ?? ''))) score += 1;
      }
      if (score > bestScore && score >= 2) {
        bestScore = score;
        headerIdx = i;
      }
    }
    if (headerIdx === -1) continue;

    const headerRow = (matrix[headerIdx] || []).map((c) => String(c ?? ''));
    const colToField = new Map<number, string>();
    headerRow.forEach((h, idx) => {
      const f = matchHeaderField(h);
      if (f && !Array.from(colToField.values()).includes(f)) {
        colToField.set(idx, f);
      }
    });

    const sheetGrade = normalizeGradeKey(inferGradeFromText(sheetName) || fileGrade);
    const sheetStream = inferStreamFromText(sheetName, sheetGrade) || fileStream;
    let activePhase: { phase: FbisePhase; label: string } = defaults?.phase
      ? { phase: defaults.phase, label: FBISE_PHASE_LABELS[defaults.phase] }
      : { phase: 'custom', label: 'Scheduled Test' };

    for (let r = headerIdx + 1; r < matrix.length; r++) {
      const rawRow = matrix[r] || [];
      const nonEmpty = rawRow.some((cell) => String(cell ?? '').trim() !== '');
      if (!nonEmpty) continue;

      const record: Record<string, unknown> = {};
      colToField.forEach((field, idx) => {
        record[field] = rawRow[idx];
      });

      // Handle section divider rows like "ROUND 1" / "HALF BOOK" / "FLP" / "SUNDAY TESTS"
      const joined = rawRow
        .map((c) => String(c ?? '').trim())
        .filter(Boolean)
        .join(' ');
      const subjectStr = String(record.subject ?? '').trim();
      const dateStr = parseSpreadsheetDateToISO(record.test_date);
      if (!subjectStr && !dateStr && joined) {
        const maybePhase = normalizeFbisePhase(joined);
        if (maybePhase.phase !== 'custom') {
          activePhase = maybePhase;
        }
        continue;
      }

      const rawPhase = record.phase;
      const phaseInfo =
        rawPhase !== undefined && String(rawPhase).trim() !== ''
          ? normalizeFbisePhase(rawPhase)
          : activePhase;

      const grade = normalizeGradeKey(String(record.grade ?? '').trim() || sheetGrade);
      const stream = normalizeFbiseStream(String(record.stream ?? '').trim()) || sheetStream;
      const sessionName = normalizeSessionName(record.session_name);
      const startTime = parseSpreadsheetTime(record.start_time) || defaults?.startTime || '16:00';
      const endTime = parseSpreadsheetTime(record.end_time) || defaults?.endTime || '17:30';
      const marksNum = Number(String(record.total_marks ?? '').replace(/[^\d.]/g, ''));
      const totalMarks =
        Number.isFinite(marksNum) && marksNum > 0 ? Math.round(marksNum) : null;
      const durNum = Number(String(record.duration_minutes ?? '').replace(/[^\d.]/g, ''));
      const durationMinutes =
        Number.isFinite(durNum) && durNum > 0 ? Math.round(durNum) : null;

      const warnings: string[] = [];
      if (!dateStr) warnings.push('Missing or invalid date');
      if (!subjectStr) warnings.push('Missing subject');
      if (!grade || !['9', '10', '11', '12'].includes(grade)) warnings.push('Grade should be 9–12');

      results.push({
        tempId: `${fileName}-${sheetName}-${r + 1}-${results.length}`,
        sourceFileName: fileName,
        sheetName,
        sourceRowNumber: r + 1,
        session_name: sessionName,
        grade: grade || '9',
        stream: stream || '',
        phase: phaseInfo.phase,
        phase_label: phaseInfo.label,
        subject: subjectStr,
        test_date: dateStr,
        start_time: startTime,
        end_time: endTime,
        duration_minutes: durationMinutes,
        total_marks: totalMarks,
        syllabus: String(record.syllabus ?? '').trim(),
        instructions: String(record.instructions ?? '').trim(),
        teacher_id: null,
        teacher_user_id: null,
        teacher_name: String(record.teacher_name ?? '').trim(),
        included: true,
        warnings,
      });
    }
  }

  return flagDuplicateDraftRows(results);
}

export async function parseSpreadsheetFile(
  file: File,
  defaults?: {
    grade?: string;
    stream?: string;
    phase?: FbisePhase;
    startTime?: string;
    endTime?: string;
  }
): Promise<ParsedScheduleDraftRow[]> {
  const buffer = await file.arrayBuffer();
  return parseWorkbookBuffer(buffer, file.name, defaults);
}

export function getFbiseEntryCountdownPKT(
  entry: Pick<FbiseScheduleEntry, 'test_date' | 'start_time' | 'end_time'>,
  nowMs: number = Date.now()
): { label: string; msUntilStart: number; isToday: boolean; isLive: boolean; isPast: boolean } {
  const todayPKT = getPKTTodayString();
  const isToday = entry.test_date === todayPKT;
  const startClock = (entry.start_time || '09:00').slice(0, 5);
  const endClock = (entry.end_time || '23:59').slice(0, 5);
  const startMs = new Date(`${entry.test_date}T${startClock}:00+05:00`).getTime();
  const endMs = new Date(`${entry.test_date}T${endClock}:00+05:00`).getTime();

  if (Number.isNaN(startMs)) {
    return { label: entry.test_date, msUntilStart: Infinity, isToday, isLive: false, isPast: false };
  }
  if (nowMs >= startMs && nowMs <= endMs) {
    return { label: 'Live Now', msUntilStart: 0, isToday, isLive: true, isPast: false };
  }
  if (nowMs > endMs) {
    return { label: 'Completed', msUntilStart: startMs - nowMs, isToday, isLive: false, isPast: true };
  }

  const diff = Math.max(0, startMs - nowMs);
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hrs = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const label =
    days > 0 ? `${days}d ${hrs}h ${mins}m` : `${pad2(hrs)}h ${pad2(mins)}m ${pad2(secs)}s`;
  return { label, msUntilStart: diff, isToday, isLive: false, isPast: false };
}

export function computeTeacherSetupState(
  entry: Pick<FbiseScheduleEntry, 'test_date' | 'setup_status' | 'linked_test_id' | 'test_url' | 'status'>,
  todayPKT: string = getPKTTodayString()
): 'overdue' | 'due_soon' | 'ready' | 'live' | 'completed' | 'pending' {
  if (entry.status === 'closed' || entry.setup_status === 'completed') return 'completed';
  if (entry.status === 'live' || entry.setup_status === 'live') return 'live';
  const hasTestConfigured = Boolean(entry.linked_test_id || entry.test_url);
  if (hasTestConfigured || entry.setup_status === 'ready') return 'ready';
  if (entry.test_date < todayPKT) return 'overdue';
  const diffDays = Math.round(
    (new Date(`${entry.test_date}T00:00:00+05:00`).getTime() -
      new Date(`${todayPKT}T00:00:00+05:00`).getTime()) /
      86400000
  );
  if (diffDays <= 3) return 'due_soon';
  return 'pending';
}

export function isPublishedScheduleStatus(status: unknown): boolean {
  const s = String(status || '').trim().toLowerCase();
  return s === 'published' || s === 'live' || s === 'closed';
}

function isUuidString(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function doesBoardMatchForSchedule(
  entryBoard: unknown,
  studentBoard: unknown
): boolean {
  const eRaw = String(entryBoard ?? '').trim().toLowerCase();
  const sRaw = String(studentBoard ?? '').trim().toLowerCase();
  if (!eRaw || !sRaw) return true;
  // Avoid dropping slug rows like 'fbise' when profile holds a board UUID
  if (isUuidString(eRaw) !== isUuidString(sRaw)) return true;
  const eBoard = normalizeBoardForMatch(eRaw);
  const sBoard = normalizeBoardForMatch(sRaw);
  if (!eBoard || !sBoard) return true;
  return eBoard === sBoard || eBoard.includes(sBoard) || sBoard.includes(eBoard);
}

export function doesStreamMatchStudent(
  entryStream: unknown,
  studentStream: unknown,
  _grade?: unknown
): boolean {
  const eNorm = normalizeStream(entryStream);
  // Empty / null / General / All / Common stream matches every student in the grade
  if (eNorm === 'general') return true;

  const sNorm = normalizeStream(studentStream);
  // Unknown student stream sees ONLY General/empty/null rows, never stream-specific rows
  if (sNorm === 'general') return false;

  return eNorm === sNorm;
}

export function doesStreamMatchTeacher(
  entryStream: unknown,
  teacherStreams: string[]
): boolean {
  const eNorm = normalizeStream(entryStream);
  if (eNorm === 'general') return true;
  const specificTeacherStreams = teacherStreams.map(normalizeStream).filter((s) => s !== 'general');
  if (specificTeacherStreams.length === 0) return true;
  return specificTeacherStreams.includes(eNorm);
}

export function doesEntryMatchStudent(
  entry: Pick<FbiseScheduleEntry, 'board_id' | 'grade' | 'stream' | 'status'>,
  student: { boardId?: string | null; grade?: string | null; stream?: string | null; subjects?: string[] | null }
): boolean {
  if (!isPublishedScheduleStatus(entry.status)) return false;
  if (!doesBoardMatchForSchedule(entry.board_id, student.boardId)) return false;

  const sGrade = normalizeFbiseGrade(student.grade);
  const eGrade = normalizeFbiseGrade(entry.grade);
  if (sGrade && eGrade && sGrade !== eGrade) return false;

  const effectiveStream = resolveStudentNormalizedStream(student.stream, student.subjects);
  return doesStreamMatchStudent(entry.stream, effectiveStream);
}

export function normalizeSubjectForMatch(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isGeneralSubjectText(raw: unknown): boolean {
  const norm = normalizeSubjectForMatch(raw);
  return !norm || norm === 'general' || norm.includes('general') || norm === 'all' || norm === 'common';
}

export function doesSubjectMatchTeacher(
  entrySubject: unknown,
  teacherSubjects: string[]
): boolean {
  if (teacherSubjects.length === 0) return true;
  if (isGeneralSubjectText(entrySubject)) return true;

  const eSubject = normalizeSubjectForMatch(entrySubject);
  return teacherSubjects.some((rawSub) => {
    const tSub = normalizeSubjectForMatch(rawSub);
    if (!tSub) return false;
    return eSubject.includes(tSub) || tSub.includes(eSubject);
  });
}

export function doesEntryMatchTeacherScope(
  entry: Pick<FbiseScheduleEntry, 'grade' | 'stream' | 'subject' | 'status' | 'teacher_user_id' | 'teacher_id'>,
  scope: {
    teacherUserId?: string | null;
    teacherRecordId?: string | null;
    grades?: string[];
    streams?: string[];
    subjects?: string[];
  }
): boolean {
  const isAssignedToTeacher = Boolean(
    (scope.teacherUserId &&
      (entry.teacher_user_id === scope.teacherUserId || entry.teacher_id === scope.teacherUserId)) ||
      (scope.teacherRecordId && entry.teacher_id === scope.teacherRecordId)
  );
  if (isAssignedToTeacher && isPublishedScheduleStatus(entry.status)) return true;

  // Published rows are visible to teachers for their assigned grades, streams, and subjects (+ General)
  if (!isPublishedScheduleStatus(entry.status)) return false;

  const normGrades = (scope.grades || []).map(normalizeFbiseGrade).filter(Boolean);
  const normStreams = (scope.streams || []).map(normalizeStream).filter((s) => s !== 'general');
  const normSubjects = (scope.subjects || []).map(normalizeSubjectForMatch).filter(Boolean);

  if (normGrades.length === 0 && normSubjects.length === 0) return false;

  const eGrade = normalizeFbiseGrade(entry.grade);
  const gradeOk = normGrades.length === 0 || (Boolean(eGrade) && normGrades.includes(eGrade));
  if (!gradeOk) return false;

  if (!doesStreamMatchTeacher(entry.stream, normStreams)) return false;

  return doesSubjectMatchTeacher(entry.subject, normSubjects);
}

const db = supabase as any;

const LIVE_ENTRIES_TABLE = 'test_schedule_entries';
const LIVE_IMPORTS_TABLE = 'test_schedule_imports';
const LIVE_SETTINGS_TABLE = 'test_schedule_settings';
const LEGACY_ENTRIES_TABLE = 'fbise_schedule_entries';
const LEGACY_BATCHES_TABLE = 'fbise_schedule_batches';

function isMissingSchemaElement(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === '42703' ||
    code === 'PGRST204' ||
    /relation .* does not exist|could not find the table|column .* does not exist|could not find the .* column/i.test(msg)
  );
}

export async function getFbiseScheduleSettings(): Promise<FbiseScheduleSettings> {
  const defaults: FbiseScheduleSettings = {
    window_days_before: DEFAULT_WINDOW_DAYS_BEFORE,
    allow_sunday_override: true,
    session_start_date: FBISE_SESSION_START_DATE,
  };
  if (!isSupabaseConfigured) return defaults;
  try {
    const { data, error } = await db.from(LIVE_SETTINGS_TABLE).select('*').limit(1).maybeSingle();
    if (error || !data) return defaults;
    const rawDays = Number(
      data.window_days_before ?? data.teacher_window_days ?? data.add_test_window_days ?? DEFAULT_WINDOW_DAYS_BEFORE
    );
    return {
      window_days_before: Number.isFinite(rawDays) && rawDays >= 0 ? Math.round(rawDays) : DEFAULT_WINDOW_DAYS_BEFORE,
      allow_sunday_override:
        typeof data.allow_sunday_override === 'boolean' ? data.allow_sunday_override : true,
      session_start_date: String(data.session_start_date || FBISE_SESSION_START_DATE),
    };
  } catch {
    return defaults;
  }
}

export async function saveFbiseScheduleSettings(
  settings: Partial<FbiseScheduleSettings>
): Promise<FbiseScheduleSettings> {
  const current = await getFbiseScheduleSettings();
  const next: FbiseScheduleSettings = {
    window_days_before:
      settings.window_days_before !== undefined
        ? Math.max(0, Math.round(settings.window_days_before))
        : current.window_days_before,
    allow_sunday_override:
      settings.allow_sunday_override !== undefined
        ? settings.allow_sunday_override
        : current.allow_sunday_override,
    session_start_date: settings.session_start_date || current.session_start_date,
  };
  if (!isSupabaseConfigured) return next;
  const { data: existing } = await db.from(LIVE_SETTINGS_TABLE).select('id').limit(1).maybeSingle();
  if (existing?.id) {
    const { error } = await db
      .from(LIVE_SETTINGS_TABLE)
      .update({
        window_days_before: next.window_days_before,
        allow_sunday_override: next.allow_sunday_override,
      })
      .eq('id', existing.id);
    if (error) throw new Error(formatFbiseError(error, 'Failed to update schedule settings.'));
  } else {
    const { error } = await db.from(LIVE_SETTINGS_TABLE).insert({
      window_days_before: next.window_days_before,
      allow_sunday_override: next.allow_sunday_override,
    });
    if (error) throw new Error(formatFbiseError(error, 'Failed to save schedule settings.'));
  }
  return next;
}

export async function listFbiseBatches(): Promise<FbiseScheduleBatch[]> {
  if (!isSupabaseConfigured) return [];
  let res = await db
    .from(LIVE_IMPORTS_TABLE)
    .select('*')
    .order('created_at', { ascending: false });
  if (res.error && isMissingSchemaElement(res.error)) {
    const fallbackRes = await db
      .from(LEGACY_BATCHES_TABLE)
      .select('*')
      .order('created_at', { ascending: false });
    if (!fallbackRes.error || !isMissingSchemaElement(fallbackRes.error)) {
      res = fallbackRes;
    }
  }
  if (res.error) throw new Error(formatFbiseError(res.error, 'Failed to load import batches.'));
  return (res.data || []) as FbiseScheduleBatch[];
}

const SCHEDULE_PAGE_SIZE = 1000;
const PUBLISHED_STATUS_VARIANTS = ['published', 'Published', 'PUBLISHED', 'live', 'Live', 'LIVE', 'closed', 'Closed', 'CLOSED'];

async function fetchPaginatedScheduleRows(
  buildQuery: (table: string) => any,
  table: string
): Promise<{ data: FbiseScheduleEntry[]; error: any }> {
  const collected: FbiseScheduleEntry[] = [];
  let from = 0;
  while (true) {
    const res = await buildQuery(table).range(from, from + SCHEDULE_PAGE_SIZE - 1);
    if (res.error) return { data: [], error: res.error };
    const batch = (res.data || []) as FbiseScheduleEntry[];
    collected.push(...batch);
    if (batch.length < SCHEDULE_PAGE_SIZE) break;
    from += SCHEDULE_PAGE_SIZE;
    if (from > 20000) break;
  }
  return { data: collected, error: null };
}

export async function listFbiseEntriesAdmin(): Promise<FbiseScheduleEntry[]> {
  if (!isSupabaseConfigured) return [];
  const build = (table: string) =>
    db.from(table).select('*').order('test_date', { ascending: true });
  let res = await fetchPaginatedScheduleRows(build, LIVE_ENTRIES_TABLE);
  if (res.error && isMissingSchemaElement(res.error)) {
    const fallbackRes = await fetchPaginatedScheduleRows(build, LEGACY_ENTRIES_TABLE);
    if (!fallbackRes.error || !isMissingSchemaElement(fallbackRes.error)) {
      res = fallbackRes;
    }
  }
  if (res.error) throw new Error(formatFbiseError(res.error, 'Failed to load FBISE schedule entries.'));
  return sortScheduleEntriesAscending(res.data);
}

export async function listPublishedFbiseEntries(): Promise<FbiseScheduleEntry[]> {
  if (!isSupabaseConfigured) return [];
  const build = (table: string) =>
    db
      .from(table)
      .select('*')
      .in('status', PUBLISHED_STATUS_VARIANTS)
      .order('test_date', { ascending: true });
  let res = await fetchPaginatedScheduleRows(build, LIVE_ENTRIES_TABLE);
  if (res.error && isMissingSchemaElement(res.error)) {
    const fallbackRes = await fetchPaginatedScheduleRows(build, LEGACY_ENTRIES_TABLE);
    if (!fallbackRes.error || !isMissingSchemaElement(fallbackRes.error)) {
      res = fallbackRes;
    }
  }
  if (res.error) throw new Error(formatFbiseError(res.error, 'Could not load published schedule rows.'));
  return sortScheduleEntriesAscending(
    res.data.filter((row) => isPublishedScheduleStatus(row.status))
  );
}

export function filterTeacherScheduleEntriesWithStats(
  allRows: FbiseScheduleEntry[],
  teacherUserId: string,
  teacherRecordId?: string | null,
  scope?: { grades?: string[]; streams?: string[]; subjects?: string[] }
): { entries: FbiseScheduleEntry[]; filterStats: TeacherScheduleFilterStats } {
  const assignedGrades = Array.from(
    new Set((scope?.grades || []).map(normalizeFbiseGrade).filter(Boolean))
  ).sort();
  const assignedStreams = Array.from(
    new Set((scope?.streams || []).map(normalizeStream).filter((s) => s !== 'general'))
  ).sort();
  const assignedSubjects = Array.from(
    new Set((scope?.subjects || []).map((s) => String(s || '').trim()).filter(Boolean))
  ).sort();
  const normSubjects = assignedSubjects.map(normalizeSubjectForMatch).filter(Boolean);

  const publishedRows = allRows.filter((row) => isPublishedScheduleStatus(row.status));
  let droppedByGrade = 0;
  let droppedBySubject = 0;
  const matched: FbiseScheduleEntry[] = [];

  for (const row of allRows) {
    if (!isPublishedScheduleStatus(row.status)) continue;

    const isAssigned = Boolean(
      (teacherUserId &&
        (row.teacher_user_id === teacherUserId || row.teacher_id === teacherUserId)) ||
        (teacherRecordId && row.teacher_id === teacherRecordId)
    );
    if (isAssigned) {
      matched.push(row);
      continue;
    }

    if (assignedGrades.length === 0 && normSubjects.length === 0) {
      droppedByGrade += 1;
      continue;
    }

    const eGrade = normalizeFbiseGrade(row.grade);
    const gradeOk = assignedGrades.length === 0 || (Boolean(eGrade) && assignedGrades.includes(eGrade));
    if (!gradeOk) {
      droppedByGrade += 1;
      continue;
    }

    if (!doesStreamMatchTeacher(row.stream, assignedStreams)) {
      droppedBySubject += 1;
      continue;
    }

    if (!doesSubjectMatchTeacher(row.subject, normSubjects)) {
      droppedBySubject += 1;
      continue;
    }

    matched.push(row);
  }

  const sorted = sortScheduleEntriesAscending(matched);
  return {
    entries: sorted,
    filterStats: {
      totalPublished: publishedRows.length,
      droppedByGrade,
      droppedBySubject,
      droppedByDate: 0,
      matchedCount: sorted.length,
      assignedGrades,
      assignedSubjects,
    },
  };
}

export async function listFbiseEntriesForTeacher(
  teacherUserId: string,
  teacherRecordId?: string | null,
  scope?: { grades?: string[]; streams?: string[]; subjects?: string[] }
): Promise<FbiseScheduleEntry[]> {
  if (!isSupabaseConfigured) return [];
  const normalizedGrades = Array.from(
    new Set((scope?.grades || []).map(normalizeFbiseGrade).filter(Boolean))
  );
  if (normalizedGrades.length === 0) return [];

  const gradeVariants = Array.from(
    new Set(normalizedGrades.flatMap((g) => getGradeQueryVariants(g)))
  );
  if (gradeVariants.length === 0) return [];

  const normalizedStreams = Array.from(
    new Set((scope?.streams || []).map(normalizeStream).filter((s) => s !== 'general'))
  );

  // Server-side filter: ONLY published/live/closed rows for teacher's assigned grades & streams (+ General)
  const build = (table: string) => {
    let q = db
      .from(table)
      .select('*')
      .in('grade', gradeVariants)
      .in('status', PUBLISHED_STATUS_VARIANTS);
    if (normalizedStreams.length > 0) {
      q = q.or(buildStreamOrFilter(normalizedStreams));
    }
    return q.order('test_date', { ascending: true });
  };

  let res = await fetchPaginatedScheduleRows(build, LIVE_ENTRIES_TABLE);
  if (res.error && isMissingSchemaElement(res.error)) {
    const fallbackRes = await fetchPaginatedScheduleRows(build, LEGACY_ENTRIES_TABLE);
    if (!fallbackRes.error || !isMissingSchemaElement(fallbackRes.error)) {
      res = fallbackRes;
    }
  }
  if (res.error) throw new Error(formatFbiseError(res.error, 'Could not load your test schedule.'));

  const result = filterTeacherScheduleEntriesWithStats(
    res.data.filter((row) => isPublishedScheduleStatus(row.status)),
    teacherUserId,
    teacherRecordId,
    { grades: normalizedGrades, streams: normalizedStreams, subjects: scope?.subjects }
  );
  return result.entries;
}

export async function listFbiseEntriesForTeacherWithStats(
  teacherUserId: string,
  teacherRecordId?: string | null,
  scope?: { grades?: string[]; streams?: string[]; subjects?: string[] }
): Promise<{ entries: FbiseScheduleEntry[]; filterStats: TeacherScheduleFilterStats }> {
  const entries = await listFbiseEntriesForTeacher(teacherUserId, teacherRecordId, scope);
  return {
    entries,
    filterStats: {
      totalPublished: entries.length,
      droppedByGrade: 0,
      droppedBySubject: 0,
      droppedByDate: 0,
      matchedCount: entries.length,
      assignedGrades: Array.from(new Set((scope?.grades || []).map(normalizeFbiseGrade).filter(Boolean))).sort(),
      assignedSubjects: Array.from(new Set((scope?.subjects || []).map((s) => String(s || '').trim()).filter(Boolean))).sort(),
    },
  };
}

export function filterStudentScheduleEntriesWithStats(
  allRows: FbiseScheduleEntry[],
  student: { boardId?: string | null; grade?: string | null; stream?: string | null; subjects?: string[] | null }
): { entries: FbiseScheduleEntry[]; gradePublishedCount: number; filterStats: StudentScheduleFilterStats } {
  const publishedRows = allRows.filter((row) => isPublishedScheduleStatus(row.status));
  const sGrade = normalizeFbiseGrade(student.grade);
  const effectiveStream = resolveStudentNormalizedStream(student.stream, student.subjects);
  const mappedStudentStream = effectiveStream;

  const gradePublishedCount = sGrade
    ? publishedRows.filter((row) => normalizeFbiseGrade(row.grade) === sGrade).length
    : publishedRows.length;

  let droppedByBoard = 0;
  let droppedByGrade = 0;
  let droppedByStream = 0;
  const matched: FbiseScheduleEntry[] = [];

  for (const row of publishedRows) {
    if (!doesBoardMatchForSchedule(row.board_id, student.boardId)) {
      droppedByBoard += 1;
      continue;
    }
    const eGrade = normalizeFbiseGrade(row.grade);
    if (sGrade && eGrade && sGrade !== eGrade) {
      droppedByGrade += 1;
      continue;
    }
    if (!doesStreamMatchStudent(row.stream, effectiveStream)) {
      droppedByStream += 1;
      continue;
    }
    matched.push(row);
  }

  const sorted = sortScheduleEntriesAscending(matched);
  return {
    entries: sorted,
    gradePublishedCount,
    filterStats: {
      totalPublished: publishedRows.length,
      droppedByBoard,
      droppedByGrade,
      droppedByStream,
      droppedByDate: 0,
      matchedCount: sorted.length,
      streamIgnoredForGrade: false,
      mappedStudentStream,
    },
  };
}

export async function listFbiseEntriesForStudent(student: {
  boardId?: string | null;
  grade?: string | null;
  stream?: string | null;
  subjects?: string[] | null;
}): Promise<FbiseScheduleEntry[]> {
  if (!isSupabaseConfigured) return [];
  const sGrade = normalizeFbiseGrade(student.grade);
  if (!sGrade) return [];

  const gradeVariants = getGradeQueryVariants(sGrade);
  if (gradeVariants.length === 0) return [];

  const effectiveStream = resolveStudentNormalizedStream(student.stream, student.subjects);
  const streamOrFilter = buildStreamOrFilter(effectiveStream !== 'general' ? [effectiveStream] : []);

  // Server-side filter: ONLY published/live/closed rows for student's grade AND matching stream or General/empty/null
  const build = (table: string) =>
    db
      .from(table)
      .select('*')
      .in('grade', gradeVariants)
      .in('status', PUBLISHED_STATUS_VARIANTS)
      .or(streamOrFilter)
      .order('test_date', { ascending: true });

  let res = await fetchPaginatedScheduleRows(build, LIVE_ENTRIES_TABLE);
  if (res.error && isMissingSchemaElement(res.error)) {
    const fallbackRes = await fetchPaginatedScheduleRows(build, LEGACY_ENTRIES_TABLE);
    if (!fallbackRes.error || !isMissingSchemaElement(fallbackRes.error)) {
      res = fallbackRes;
    }
  }
  if (res.error) throw new Error(formatFbiseError(res.error, 'Could not load your test schedule.'));

  const filtered = res.data.filter((row) =>
    doesEntryMatchStudent(row, { ...student, grade: sGrade, stream: effectiveStream })
  );
  return sortScheduleEntriesAscending(filtered);
}

export async function listFbiseEntriesForStudentWithStats(student: {
  boardId?: string | null;
  grade?: string | null;
  stream?: string | null;
  subjects?: string[] | null;
}): Promise<{ entries: FbiseScheduleEntry[]; gradePublishedCount: number; filterStats: StudentScheduleFilterStats }> {
  const entries = await listFbiseEntriesForStudent(student);
  const effectiveStream = resolveStudentNormalizedStream(student.stream, student.subjects);
  return {
    entries,
    gradePublishedCount: entries.length,
    filterStats: {
      totalPublished: entries.length,
      droppedByBoard: 0,
      droppedByGrade: 0,
      droppedByStream: 0,
      droppedByDate: 0,
      matchedCount: entries.length,
      streamIgnoredForGrade: false,
      mappedStudentStream: effectiveStream,
    },
  };
}

export async function saveFbiseImportBatch(params: {
  fileName: string;
  criteriaFileName?: string | null;
  criteriaNotes?: string | null;
  defaultGrade?: string | null;
  defaultStream?: string | null;
  rows: ParsedScheduleDraftRow[];
  publishImmediately: boolean;
  uploadedBy: string;
}): Promise<{
  batch: FbiseScheduleBatch;
  insertedCount: number;
  updatedCount: number;
  skippedDuplicates: number;
}> {
  const selectedRows = params.rows.filter((r) => r.included);
  if (selectedRows.length === 0) {
    throw new Error('Select at least one row to import.');
  }
  const issues = validateDraftRowsForSave(params.rows);
  if (issues.length > 0) {
    throw new Error(formatDraftValidationError(issues));
  }
  const includedRows = selectedRows;

  const ALLOWED_STATUSES: FbiseEntryStatus[] = ['draft', 'published', 'live', 'closed'];
  const ALLOWED_PHASES: FbisePhase[] = ['round_1', 'round_2', 'half_book', 'flp', 'sunday_test', 'custom'];
  const targetStatus: FbiseEntryStatus = params.publishImmediately ? 'published' : 'draft';
  if (!ALLOWED_STATUSES.includes(targetStatus)) {
    throw new Error(`Invalid schedule status: ${targetStatus}`);
  }

  const rawPayloads = includedRows.map((r) => {
    const safePhase: FbisePhase = ALLOWED_PHASES.includes(r.phase) ? r.phase : 'custom';
    return {
      board_id: 'fbise',
      session_name: normalizeSessionName(r.session_name),
      grade: normalizeGradeKey(r.grade) || '9',
      stream: normalizeFbiseStream(r.stream),
      phase: safePhase,
      phase_label: r.phase_label || FBISE_PHASE_LABELS[safePhase],
      subject: r.subject.trim(),
      test_date: r.test_date.trim(),
      start_time: r.start_time || null,
      end_time: r.end_time || null,
      duration_minutes: r.duration_minutes,
      total_marks: r.total_marks,
      syllabus: r.syllabus.trim() || null,
      instructions: r.instructions.trim() || null,
      teacher_id: r.teacher_id || null,
      teacher_user_id: r.teacher_user_id || null,
      teacher_name: r.teacher_name.trim() || null,
      setup_status: 'pending_setup' as FbiseSetupStatus,
      status: targetStatus,
      source_row_number: r.sourceRowNumber,
      created_by: params.uploadedBy,
      updated_by: params.uploadedBy,
    };
  });

  // Remove duplicates inside the imported batch (keep first occurrence)
  const initialDedupe = dedupeSchedulePayloads(rawPayloads, DEFAULT_DEDUPE_COLUMNS);
  let skippedDuplicates = initialDedupe.skippedCount;

  const nowIso = new Date().toISOString();
  const batchPayload = {
    file_name: params.fileName,
    criteria_file_name: params.criteriaFileName || null,
    criteria_notes: params.criteriaNotes || null,
    default_grade: params.defaultGrade || null,
    default_stream: params.defaultStream || null,
    total_rows: params.rows.length,
    imported_rows: initialDedupe.unique.length,
    status: params.publishImmediately ? 'published' : 'draft',
    uploaded_by: params.uploadedBy,
    published_at: params.publishImmediately ? nowIso : null,
  };

  let batchRes = await db.from(LIVE_IMPORTS_TABLE).insert(batchPayload).select('*').single();
  let useLegacy = false;
  if (batchRes.error && isMissingSchemaElement(batchRes.error)) {
    const fallbackBatchRes = await db.from(LEGACY_BATCHES_TABLE).insert(batchPayload).select('*').single();
    if (!fallbackBatchRes.error || !isMissingSchemaElement(fallbackBatchRes.error)) {
      useLegacy = true;
      batchRes = fallbackBatchRes;
    }
  }
  if (batchRes.error || !batchRes.data) {
    throw new Error(formatFbiseError(batchRes.error, 'Failed to create import batch.'));
  }

  const targetEntries = useLegacy ? LEGACY_ENTRIES_TABLE : LIVE_ENTRIES_TABLE;
  const entryPayloads = initialDedupe.unique.map((row) => ({
    ...row,
    batch_id: batchRes.data.id,
    updated_at: nowIso,
  }));

  const uniqueDates = Array.from(new Set(entryPayloads.map((r) => r.test_date).filter(Boolean)));
  const existingMap = new Map<string, string>();
  if (uniqueDates.length > 0) {
    const { data: existingRows } = await db
      .from(targetEntries)
      .select('id, board_id, grade, stream, subject, test_date, phase, session_name')
      .in('test_date', uniqueDates);
    if (Array.isArray(existingRows)) {
      for (const existing of existingRows) {
        const key = buildDedupeKey(existing, DEFAULT_DEDUPE_COLUMNS);
        if (existing?.id && !existingMap.has(key)) {
          existingMap.set(key, existing.id);
        }
      }
    }
  }

  let updatedCount = 0;
  let insertedCount = 0;
  const toInsert: typeof entryPayloads = [];

  for (const payload of entryPayloads) {
    const key = buildDedupeKey(payload, DEFAULT_DEDUPE_COLUMNS);
    const existingId = existingMap.get(key);
    if (existingId) {
      const { created_by: _ignoredCreatedBy, ...updateFields } = payload;
      const { error: updErr } = await db
        .from(targetEntries)
        .update(updateFields)
        .eq('id', existingId);
      if (updErr) {
        throw new Error(formatFbiseError(updErr, 'Failed to update duplicate schedule row.'));
      }
      updatedCount += 1;
    } else {
      toInsert.push(payload);
    }
  }

  if (toInsert.length > 0) {
    const { data: inserted, error: entriesErr } = await db
      .from(targetEntries)
      .insert(toInsert)
      .select('id');

    if (!entriesErr) {
      insertedCount += (inserted || []).length;
    } else if (
      String(entriesErr?.code || '') === '23505' ||
      /violates unique constraint|duplicate key value/i.test(String(entriesErr?.message || ''))
    ) {
      // Discover exact conflict columns from Postgres error details (e.g. ux_tse_dedupe)
      const detectedCols = parseUniqueConstraintColumns(entriesErr);
      const conflictCols = detectedCols.length > 0 ? detectedCols : [...DEFAULT_DEDUPE_COLUMNS];
      const retryDedupe = dedupeSchedulePayloads(toInsert, conflictCols);
      skippedDuplicates += retryDedupe.skippedCount;

      const upsertRes = await db
        .from(targetEntries)
        .upsert(retryDedupe.unique, {
          onConflict: conflictCols.join(','),
          ignoreDuplicates: false,
        })
        .select('id');

      if (!upsertRes.error) {
        insertedCount += (upsertRes.data || []).length;
      } else {
        // Fallback for expression/partial unique indexes where ON CONFLICT (cols) returns 42P10
        const selectCols = Array.from(new Set(['id', ...conflictCols])).join(', ');
        const { data: existingByConflict, error: lookupErr } = await db
          .from(targetEntries)
          .select(selectCols)
          .in('test_date', uniqueDates);
        if (lookupErr) {
          throw new Error(formatFbiseError(upsertRes.error, 'Failed to upsert duplicate schedule rows.'));
        }
        const conflictMap = new Map<string, string>();
        for (const existing of existingByConflict || []) {
          const key = buildDedupeKey(existing, conflictCols);
          if (existing?.id && !conflictMap.has(key)) {
            conflictMap.set(key, existing.id);
          }
        }
        for (const payload of retryDedupe.unique) {
          const key = buildDedupeKey(payload, conflictCols);
          const matchId = conflictMap.get(key);
          if (matchId) {
            const { created_by: _ignoredCreatedBy, ...updateFields } = payload;
            const { error: rowUpdErr } = await db
              .from(targetEntries)
              .update(updateFields)
              .eq('id', matchId);
            if (rowUpdErr) {
              throw new Error(formatFbiseError(rowUpdErr, 'Failed to update existing schedule row.'));
            }
            updatedCount += 1;
          } else {
            const { error: rowInsErr } = await db
              .from(targetEntries)
              .insert(payload);
            if (rowInsErr) {
              if (String(rowInsErr?.code || '') === '23505') {
                skippedDuplicates += 1;
              } else {
                throw new Error(formatFbiseError(rowInsErr, 'Failed to save schedule row.'));
              }
            } else {
              insertedCount += 1;
            }
          }
        }
      }
    } else {
      throw new Error(formatFbiseError(entriesErr, 'Failed to save parsed schedule rows.'));
    }
  }

  return {
    batch: batchRes.data as FbiseScheduleBatch,
    insertedCount,
    updatedCount,
    skippedDuplicates,
  };
}

export async function createFbiseEntry(
  input: FbiseEntryInput,
  actorId: string
): Promise<FbiseScheduleEntry> {
  const payload = {
    ...input,
    board_id: input.board_id || 'fbise',
    session_name: normalizeSessionName(input.session_name),
    grade: normalizeGradeKey(input.grade) || input.grade,
    stream: normalizeFbiseStream(input.stream),
    phase_label: input.phase_label || FBISE_PHASE_LABELS[input.phase],
    created_by: actorId,
    updated_by: actorId,
  };
  let res = await db.from(LIVE_ENTRIES_TABLE).insert(payload).select('*').single();
  if (res.error && isMissingSchemaElement(res.error)) {
    const fallbackRes = await db.from(LEGACY_ENTRIES_TABLE).insert(payload).select('*').single();
    if (!fallbackRes.error || !isMissingSchemaElement(fallbackRes.error)) {
      res = fallbackRes;
    }
  }
  if (res.error || !res.data) {
    throw new Error(formatFbiseError(res.error, 'Failed to create schedule entry.'));
  }
  return res.data as FbiseScheduleEntry;
}

export async function updateFbiseEntry(
  id: string,
  patch: Partial<FbiseEntryInput>,
  actorId: string
): Promise<FbiseScheduleEntry> {
  const payload = {
    ...patch,
    ...(patch.session_name !== undefined
      ? { session_name: normalizeSessionName(patch.session_name) }
      : {}),
    updated_by: actorId,
    updated_at: new Date().toISOString(),
  };
  let res = await db.from(LIVE_ENTRIES_TABLE).update(payload).eq('id', id).select('*').single();
  if (res.error && isMissingSchemaElement(res.error)) {
    const fallbackRes = await db.from(LEGACY_ENTRIES_TABLE).update(payload).eq('id', id).select('*').single();
    if (!fallbackRes.error || !isMissingSchemaElement(fallbackRes.error)) {
      res = fallbackRes;
    }
  }
  if (res.error || !res.data) {
    throw new Error(formatFbiseError(res.error, 'Failed to update schedule entry (check permissions).'));
  }
  return res.data as FbiseScheduleEntry;
}

export async function deleteFbiseEntry(id: string): Promise<void> {
  let res = await db.from(LIVE_ENTRIES_TABLE).delete().eq('id', id).select('id');
  if (res.error && isMissingSchemaElement(res.error)) {
    const fallbackRes = await db.from(LEGACY_ENTRIES_TABLE).delete().eq('id', id).select('id');
    if (!fallbackRes.error || !isMissingSchemaElement(fallbackRes.error)) {
      res = fallbackRes;
    }
  }
  if (res.error) throw new Error(formatFbiseError(res.error, 'Failed to delete schedule entry.'));
  if (!res.data || res.data.length === 0) {
    throw new Error('Entry could not be deleted (not found or blocked by security policy).');
  }
}

export async function deleteFbiseBatch(id: string): Promise<{ deletedRowsCount: number }> {
  let deletedRowsCount = 0;

  // Delete only rows belonging to this batch first (avoid orphaned schedule entries)
  let entryDel = await db.from(LIVE_ENTRIES_TABLE).delete().eq('batch_id', id).select('id');
  if (entryDel.error && isMissingSchemaElement(entryDel.error)) {
    const fallbackEntryDel = await db.from(LEGACY_ENTRIES_TABLE).delete().eq('batch_id', id).select('id');
    if (!fallbackEntryDel.error || !isMissingSchemaElement(fallbackEntryDel.error)) {
      entryDel = fallbackEntryDel;
    }
  }
  if (entryDel.error) {
    throw new Error(formatFbiseError(entryDel.error, 'Could not remove rows for this batch.'));
  }
  deletedRowsCount = Array.isArray(entryDel.data) ? entryDel.data.length : 0;

  let res = await db.from(LIVE_IMPORTS_TABLE).delete().eq('id', id).select('id');
  if (res.error && isMissingSchemaElement(res.error)) {
    const fallbackRes = await db.from(LEGACY_BATCHES_TABLE).delete().eq('id', id).select('id');
    if (!fallbackRes.error || !isMissingSchemaElement(fallbackRes.error)) {
      res = fallbackRes;
    }
  }
  if (res.error) throw new Error(formatFbiseError(res.error, 'Could not delete import batch.'));
  if (!res.data || res.data.length === 0) {
    throw new Error('Batch could not be deleted (not found or blocked by permissions).');
  }
  return { deletedRowsCount };
}

export const TEST_PAPERS_BUCKET = 'test-papers';
export const MAX_TEST_PAPER_BYTES = 10 * 1024 * 1024; // 10 MB

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function validateTestPaperPdf(file: {
  name?: string;
  type?: string;
  size?: number;
}): { ok: true } | { ok: false; error: 'PDF only' | 'File too large' } {
  const name = String(file?.name || '').trim().toLowerCase();
  const type = String(file?.type || '').trim().toLowerCase();
  const isPdf = name.endsWith('.pdf') || type === 'application/pdf';
  if (!isPdf) {
    return { ok: false, error: 'PDF only' };
  }
  const size = Number(file?.size ?? 0);
  if (size > MAX_TEST_PAPER_BYTES) {
    return { ok: false, error: 'File too large' };
  }
  return { ok: true };
}

export function sanitizePdfFilename(fileName: string): string {
  const raw = String(fileName || 'paper.pdf').trim();
  const withoutExt = raw.replace(/\.pdf$/i, '');
  const cleaned = withoutExt
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_.]+|[-_.]+$/g, '')
    .slice(0, 80);
  return `${cleaned || 'paper'}.pdf`;
}

export function buildTestPaperStoragePath(
  scheduleEntryId: string,
  fileName: string,
  timestamp: number = Date.now()
): string {
  const safeId = String(scheduleEntryId || 'entry')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-');
  return `${safeId}/${timestamp}-${sanitizePdfFilename(fileName)}`;
}

export function normalizeTestPaperObjectPath(path: string | null | undefined): string {
  const raw = String(path || '').trim().replace(/^\/+/, '');
  if (!raw) return '';
  if (raw.startsWith(`${TEST_PAPERS_BUCKET}/`)) {
    return raw.slice(TEST_PAPERS_BUCKET.length + 1);
  }
  return raw;
}

export function extractPdfFilenameFromPath(path: string | null | undefined): string {
  const objectPath = normalizeTestPaperObjectPath(path);
  if (!objectPath) return 'Test Paper.pdf';
  const last = objectPath.split('/').pop() || 'Test Paper.pdf';
  return last.replace(/^\d{10,}-/, '') || last;
}

function formatStorageError(err: any, fallback: string): string {
  const msg = String(err?.message || '').toLowerCase();
  if (msg.includes('mime') || msg.includes('content type') || msg.includes('invalid file')) {
    return 'PDF only';
  }
  if (msg.includes('exceeded the maximum') || msg.includes('too large') || msg.includes('413')) {
    return 'File too large';
  }
  if (msg.includes('bucket') && msg.includes('not found')) {
    return 'Storage bucket is not set up yet. Run the SQL migration.';
  }
  if (msg.includes('permission') || msg.includes('policy') || msg.includes('unauthorized') || msg.includes('403')) {
    return 'You do not have permission to access this PDF.';
  }
  return fallback;
}

export async function uploadTestPaperPdf(
  scheduleEntryId: string,
  file: File,
  onProgress?: (percent: number) => void
): Promise<{ path: string; url: string | null; fileName: string; size: number }> {
  const check = validateTestPaperPdf(file);
  if (!check.ok) {
    throw new Error(check.error);
  }
  if (!isSupabaseConfigured) {
    throw new Error('Could not upload PDF. Please check your connection.');
  }

  const objectPath = buildTestPaperStoragePath(scheduleEntryId, file.name);
  onProgress?.(5);

  const supabaseUrl = (import.meta as any).env?.VITE_SUPABASE_URL as string | undefined;
  const supabaseAnonKey = (import.meta as any).env?.VITE_SUPABASE_ANON_KEY as string | undefined;

  let uploadedViaXhr = false;
  if (typeof XMLHttpRequest !== 'undefined' && supabaseUrl && supabaseAnonKey) {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData?.session?.access_token;
      if (accessToken) {
        const cleanBase = supabaseUrl.replace(/\/+$/, '');
        const encodedPath = objectPath.split('/').map(encodeURIComponent).join('/');
        const endpoint = `${cleanBase}/storage/v1/object/${TEST_PAPERS_BUCKET}/${encodedPath}`;

        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', endpoint, true);
          xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
          xhr.setRequestHeader('apikey', supabaseAnonKey);
          xhr.setRequestHeader('x-upsert', 'true');
          xhr.setRequestHeader('Content-Type', 'application/pdf');
          xhr.upload.onprogress = (ev) => {
            if (ev.lengthComputable && ev.total > 0) {
              const pct = Math.min(95, Math.max(5, Math.round((ev.loaded / ev.total) * 95)));
              onProgress?.(pct);
            }
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              resolve();
            } else {
              let parsedMessage = '';
              try {
                const body = JSON.parse(xhr.responseText || '{}');
                parsedMessage = String(body?.message || body?.error || '');
              } catch {
                parsedMessage = String(xhr.status);
              }
              reject(new Error(formatStorageError({ message: parsedMessage }, 'Upload failed. Please try again.')));
            }
          };
          xhr.onerror = () => reject(new Error('Upload failed. Please try again.'));
          xhr.send(file);
        });
        uploadedViaXhr = true;
      }
    } catch (err: any) {
      if (err?.message && ['PDF only', 'File too large', 'Storage bucket is not set up yet. Run the SQL migration.', 'You do not have permission to access this PDF.'].includes(err.message)) {
        throw err;
      }
    }
  }

  if (!uploadedViaXhr) {
    onProgress?.(35);
    const { error } = await supabase.storage
      .from(TEST_PAPERS_BUCKET)
      .upload(objectPath, file, {
        upsert: true,
        contentType: 'application/pdf',
        cacheControl: '3600',
      });
    if (error) {
      throw new Error(formatStorageError(error, 'Upload failed. Please try again.'));
    }
  }

  onProgress?.(100);
  return {
    path: objectPath,
    url: null,
    fileName: file.name,
    size: file.size,
  };
}

export async function deleteTestPaperPdf(path: string | null | undefined): Promise<void> {
  const objectPath = normalizeTestPaperObjectPath(path);
  if (!objectPath || !isSupabaseConfigured) return;
  const { error } = await supabase.storage.from(TEST_PAPERS_BUCKET).remove([objectPath]);
  if (error) {
    throw new Error(formatStorageError(error, 'Could not remove PDF file.'));
  }
}

export async function getTestPaperSignedUrl(
  path: string,
  options?: { download?: boolean | string; expiresIn?: number }
): Promise<string> {
  const objectPath = normalizeTestPaperObjectPath(path);
  if (!objectPath) {
    throw new Error('PDF file not found.');
  }
  if (!isSupabaseConfigured) {
    throw new Error('Could not open PDF right now.');
  }
  const expiresIn = options?.expiresIn ?? 3600;
  const { data, error } = await supabase.storage
    .from(TEST_PAPERS_BUCKET)
    .createSignedUrl(
      objectPath,
      expiresIn,
      options?.download ? { download: options.download } : undefined
    );
  if (error || !data?.signedUrl) {
    throw new Error(formatStorageError(error, 'Could not open PDF right now.'));
  }
  return data.signedUrl;
}

