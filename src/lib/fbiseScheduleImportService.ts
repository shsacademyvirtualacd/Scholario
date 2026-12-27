import * as XLSX from 'xlsx';
import { importedExamBounds, isImportedExamOpen } from './importedExamWindow';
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
  if (!isValidScheduleDate(clean)) return 'Date TBA';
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
    if (!Number.isInteger(h) || h<0 || h>23 || !Number.isInteger(m)||m<0||m>59) return '';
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
  entry: Pick<FbiseScheduleEntry, 'test_date' | 'start_time' | 'end_time' | 'status'> &
    Partial<Pick<FbiseScheduleEntry,'setup_status'|'starts_at'|'ends_at'|'session_date'>>,
  nowMs: number = Date.now()
): string {
  const date = String(entry.test_date || '').trim();
  if (entry.status === 'closed' || entry.setup_status === 'completed') return 'Completed';
  if (!isValidScheduleDate(date)) return 'Date TBA';
  const bounds = importedExamBounds(entry);
  if (!bounds) return 'Time TBA';
  if (nowMs > bounds.end) return 'Completed';
  if (nowMs >= bounds.start && nowMs <= bounds.end) {
    return isImportedExamOpen(entry, nowMs) ? 'Live Now' : 'Awaiting publication';
  }
  const today = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Karachi',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(nowMs));
  const dayDiff = Math.round((Date.parse(date+'T00:00:00+05:00')-Date.parse(today+'T00:00:00+05:00'))/86400000);
  if (dayDiff === 0) return 'Today';
  if (dayDiff === 1) return 'Tomorrow';
  if (dayDiff > 1) return `in ${dayDiff} days`;
  return 'Scheduled';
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

export function isValidScheduleDate(value: unknown): boolean {
  const raw=String(value??'').trim();
  if(!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const dt=new Date(raw+'T00:00:00Z');
  return Number.isFinite(dt.getTime()) && dt.toISOString().slice(0,10)===raw;
}

export function scheduleClockMinutes(value: unknown): number {
  const match=String(value??'').trim().match(/^([01]\d|2[0-3]):([0-5]\d)(?::00)?$/);
  return match ? Number(match[1])*60+Number(match[2]) : NaN;
}

export function validateScheduleTiming(row: {test_date?:unknown;start_time?:unknown;end_time?:unknown;duration_minutes?:unknown;total_marks?:unknown},requireMarks=false): string[] {
  const issues:string[]=[];
  if(!isValidScheduleDate(row.test_date)) issues.push('Date');
  const start=scheduleClockMinutes(row.start_time),end=scheduleClockMinutes(row.end_time);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start) issues.push('Valid start/end times (end after start)');
  const duration=row.duration_minutes,marks=row.total_marks;
  if(duration!=null&&(!Number.isInteger(duration)||Number(duration)<1||(Number.isFinite(end-start)&&Number(duration)>end-start))) issues.push('Positive duration within test window');
  if((requireMarks&&marks==null)||(marks!=null&&(!Number.isInteger(marks)||Number(marks)<1))) issues.push('Positive whole-number marks');
  return issues;
}

export function validateDraftRowsForSave(
  rows: ParsedScheduleDraftRow[]
): { rowNumber: number; missing: string[] }[] {
  const issues: { rowNumber: number; missing: string[] }[] = [];
  rows.forEach((r, idx) => {
    if (!r.included) return;
    const missing: string[] = [];
    // Preserve genuine blanks in optional marks/duration; never normalize invalid values into defaults.
    missing.push(...validateScheduleTiming(r));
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
  if (!isValidScheduleDate(testDate)||!isValidScheduleDate(todayPKT)||todayPKT>testDate) return false;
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
  if (code === '22023') {
    if (raw === 'Invalid schedule date, time, marks, scope or status') return 'The schedule contains invalid details. Review the board, phase, date, time and marks before saving.';
    if (raw === 'Teacher assignment is unverified' || raw === 'Teacher account is unverified') return 'The assigned teacher account could not be verified. Review the teacher assignment.';
    if (raw === 'Invalid HTTPS URL') return 'Use a valid HTTPS link, or remove the optional link.';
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
    const ssf = XLSX.SSF;
    if (ssf && typeof ssf.parse_date_code === 'function') {
      const parsed = ssf.parse_date_code(value);
      if (parsed && parsed.y && parsed.m && parsed.d) {
        const result=`${parsed.y}-${pad2(parsed.m)}-${pad2(parsed.d)}`; return isValidScheduleDate(result)?result:'';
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
  const isoMatch = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|T)/);
  if (isoMatch) {
    const result=`${isoMatch[1]}-${pad2(Number(isoMatch[2]))}-${pad2(Number(isoMatch[3]))}`; return isValidScheduleDate(result)?result:'';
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
      const result=`${y}-${pad2(month)}-${pad2(day)}`; return isValidScheduleDate(result)?result:'';
    }
  }

  // Named month formats, without native Date rollover of impossible dates.
  const months=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
  const nameDate=str.match(/^(?:(\d{1,2})[\s,-]+([A-Za-z]+)|([A-Za-z]+)[\s,-]+(\d{1,2}))[\s,-]+(\d{4})$/);
  if(nameDate){
    const day=Number(nameDate[1]||nameDate[4]),month=months.indexOf((nameDate[2]||nameDate[3]).slice(0,3).toLowerCase())+1;
    const result=`${nameDate[5]}-${pad2(month)}-${pad2(day)}`;
    return isValidScheduleDate(result)?result:'';
  }

  return '';
}

export function parseSpreadsheetTime(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 1) {
    const totalMinutes = Math.round(value * 24 * 60);
    if(totalMinutes>=1440) return '';
    const hh = Math.floor(totalMinutes / 60);
    const mm = totalMinutes % 60;
    return `${pad2(hh)}:${pad2(mm)}`;
  }
  const str = String(value).trim();
  const m = str.match(/^(\d{1,2}):(\d{2})(?::00)?\s*(am|pm)?$/i);
  if (!m) return '';
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  const mer = (m[3] || '').toLowerCase();
  if (mer && (hh < 1 || hh > 12)) return '';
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
      const hasCell=(v:unknown)=>v!=null&&String(v).trim()!=='';
      const startTime = hasCell(record.start_time) ? parseSpreadsheetTime(record.start_time) : (defaults?.startTime || '16:00');
      const endTime = hasCell(record.end_time) ? parseSpreadsheetTime(record.end_time) : (defaults?.endTime || '17:30');
      const numeric=(v:unknown)=>!hasCell(v)?null:/^[-+]?\d+(?:\.\d+)?$/.test(String(v).trim())?Number(v):NaN;
      const totalMarks=numeric(record.total_marks);
      const durationMinutes=numeric(record.duration_minutes);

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
        grade,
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
  entry: Pick<FbiseScheduleEntry, 'test_date' | 'start_time' | 'end_time'> & Partial<Pick<FbiseScheduleEntry,'starts_at'|'ends_at'|'session_date'>>,
  nowMs: number = Date.now()
): { label: string; msUntilStart: number; isToday: boolean; isLive: boolean; isPast: boolean } {
  const todayPKT = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Karachi',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(nowMs));
  const isToday = entry.test_date === todayPKT;
  const bounds=isValidScheduleDate(entry.test_date)?importedExamBounds(entry):null;
  if(!bounds) return {label:'Time TBA',msUntilStart:Infinity,isToday,isLive:false,isPast:false};
  const {start:startMs,end:endMs}=bounds;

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
  if (entry.status === 'live' || entry.setup_status === 'live') return entry.test_date<todayPKT?'completed':entry.test_date===todayPKT?'live':'ready';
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

function verifiedSettings(data:any):FbiseScheduleSettings {
  const row=Array.isArray(data)?(data.length===1?data[0]:null):data;
  if(!row||!Number.isInteger(row.window_days_before)||row.window_days_before<0||row.window_days_before>60||
      typeof row.allow_sunday_override!=='boolean'||!isValidScheduleDate(row.session_start_date)) {
    throw new Error('Schedule settings unavailable. Refresh before continuing.');
  }
  return {window_days_before:row.window_days_before,allow_sunday_override:row.allow_sunday_override,session_start_date:row.session_start_date};
}

export async function getFbiseScheduleSettings(): Promise<FbiseScheduleSettings> {
  if (!isSupabaseConfigured) throw new Error('Schedule database unavailable.');
  const {data,error}=await db.from(LIVE_SETTINGS_TABLE).select('*').limit(2);
  if(error) throw new Error(formatFbiseError(error,'Could not load schedule settings.'));
  return verifiedSettings(data);
}

export async function saveFbiseScheduleSettings(settings: Partial<FbiseScheduleSettings>): Promise<FbiseScheduleSettings> {
  const current=await getFbiseScheduleSettings();
  const next=verifiedSettings({...current,...settings});
  const {data,error}=await db.rpc('fbise_put_settings',{p_patch:next});
  if(error) throw new Error(formatFbiseError(error,'Could not save schedule settings.'));
  const saved=verifiedSettings(data);
  if(saved.window_days_before!==next.window_days_before||saved.allow_sunday_override!==next.allow_sunday_override||saved.session_start_date!==next.session_start_date) {
    throw new Error('Schedule settings were not confirmed. Refresh and retry.');
  }
  return saved;
}

// Teacher setup uses verified settings and the exact PKT schedule. A live/closed
// examination cannot be edited via setup. Publication is a separate operation.
export function canTeacherPrepareEntry(entry:FbiseScheduleEntry,settings:FbiseScheduleSettings|null,now=Date.now()):boolean{
  if(!settings||entry.status!=='published'||!['pending_setup','ready','overdue'].includes(entry.setup_status))return false;
  const bounds=importedExamBounds(entry);
  if(!bounds||now>=bounds.start)return false;
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Karachi',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
  return isTeacherWindowOpenPKT(entry.test_date,settings.window_days_before,today)&&
    (settings.allow_sunday_override||!isSundayDatePKT(entry.test_date));
}

// UI eligibility only. The publish RPC verifies actor, ready source, exact SQL
// timestamp bounds and revision under a row lock. This never grants assignment.
export function canPublishReadyFbiseEntry(entry:FbiseScheduleEntry,now=Date.now()):boolean{
  if(entry.status!=='published'||entry.setup_status!=='ready'||entry.total_marks==null||
     !entry.test_date||entry.test_date!==entry.session_date||!entry.starts_at||!entry.ends_at||
     !entry.updated_at||!(entry.paper_file_path||entry.linked_test_id||entry.test_url))return false;
  const bounds=importedExamBounds(entry);
  return !!bounds&&bounds.start<=now&&now<=bounds.end;
}

export async function publishReadyFbiseEntry(entry:FbiseScheduleEntry):Promise<FbiseScheduleEntry>{
  if(!canPublishReadyFbiseEntry(entry))throw Error('Only a verified ready paper may be published during its scheduled window. Refresh before retrying.');
  const {data,error}=await db.rpc('fbise_publish_ready_entry',{p_id:entry.id,p_expected_updated_at:entry.updated_at});
  if(error)throw Error(formatFbiseError(error,'Publication was not confirmed. Refresh before retrying.'));
  const row=Array.isArray(data)?(data.length===1?data[0]:null):data;
  if(!row?.id||row.id!==entry.id||!row.updated_at||row.updated_at===entry.updated_at||
    row.status!=='live'||row.setup_status!=='live'||
    (row.linked_test_id??null)!==(entry.linked_test_id??null)||
    (row.test_url??null)!==(entry.test_url??null)||
    (row.paper_file_path??null)!==(entry.paper_file_path??null))throw Error('Publication receipt not confirmed. Refresh before retrying.');
  return row as FbiseScheduleEntry;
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
    if (from > 100000) throw Error('Schedule list exceeds the safe page limit. Apply a filter before retrying.');
  }
  return { data: collected, error: null };
}

export async function listFbiseEntriesAdmin(): Promise<FbiseScheduleEntry[]> {
  if (!isSupabaseConfigured) return [];
  const build = (table: string) =>
    db.from(table).select('*').order('test_date', { ascending: true }).order('id',{ascending:true});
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
      .order('test_date', { ascending: true }).order('id',{ascending:true});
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
  _teacherRecordId?: string | null,
  _scope?: { grades?: string[]; streams?: string[]; subjects?: string[] }
): Promise<FbiseScheduleEntry[]> {
  if (!isSupabaseConfigured) throw new Error('Schedule database unavailable.');
  if (!teacherUserId) return [];
  // The server enforces teacher assignment. Do not prefilter on grades in a
  // way that excludes a directly assigned entry; no legacy permissive fallback.
  const build=(table:string)=>db.from(table).select('*').in('status',PUBLISHED_STATUS_VARIANTS).order('test_date',{ascending:true}).order('id',{ascending:true});
  const [res,own]=await Promise.all([
    fetchPaginatedScheduleRows(build,LIVE_ENTRIES_TABLE),
    db.from('teachers').select('id').eq('user_id',teacherUserId)
  ]);
  if(res.error)throw Error(formatFbiseError(res.error,'Could not load your test schedule.'));
  // Some older rows use teachers.id, not auth.uid. Resolve the verified own
  // teacher record(s), never infer assignment from a teacher's name or grade.
  const ownIds=new Set<string>(own.error?[]:(own.data||[]).map((r:any)=>String(r.id)));
  // The authenticated SELECT is already constrained by fbise_teacher_scope
  // to explicit assignment or one exact authorized offering. Independent
  // client grade/subject/stream metadata can be incomplete or stale.
  // Keep published rows returned by that policy; do not infer new ownership.
  const rows=res.data.filter(row=>isPublishedScheduleStatus(row.status)).map(row=>
    row.teacher_id&&ownIds.has(row.teacher_id)&&!row.teacher_user_id?{...row,teacher_user_id:teacherUserId}:row);
  return sortScheduleEntriesAscending(rows);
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

export async function listFbiseEntriesForStudent(_student: {
  boardId?: string | null;
  grade?: string | null;
  stream?: string | null;
  subjects?: string[] | null;
}): Promise<FbiseScheduleEntry[]> {
  if (!isSupabaseConfigured) throw new Error('Schedule database unavailable.');
  // No SELECT * fallback: students receive an authenticated, clock-gated
  // projection which strips paper/link fields until the exact window is open.
  const {data,error}=await db.rpc('fbise_student_schedule');
  if(error||!Array.isArray(data))throw Error(formatFbiseError(error,'Could not load your test schedule.'));
  // The authenticated RPC verifies current profile/class, board, grade,
  // stream, subject entitlement, and section access on the server. Do not
  // discard authorized metadata using a stale copy of the profile in the UI.
  return sortScheduleEntriesAscending((data as FbiseScheduleEntry[]).filter(row=>isPublishedScheduleStatus(row.status)));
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

  const {data,error}=await db.rpc('fbise_import_batch',{p_batch:batchPayload,p_entries:initialDedupe.unique});
  if(error)throw Error(formatFbiseError(error,'Import was not confirmed. Existing schedule entries were preserved.'));
  const receipt=Array.isArray(data)?(data.length===1?data[0]:null):data;
  if(!receipt||!receipt.batch?.id||!Number.isInteger(receipt.inserted_count)||receipt.inserted_count<0||
     !Number.isInteger(receipt.skipped_duplicates)||receipt.skipped_duplicates<0||
     receipt.inserted_count+receipt.skipped_duplicates!==initialDedupe.unique.length||
     Number(receipt.batch.imported_rows)!==receipt.inserted_count) throw Error('Import receipt invalid. Refresh before retrying.');
  return {
    batch:receipt.batch as FbiseScheduleBatch,
    insertedCount:receipt.inserted_count,
    updatedCount:0,
    skippedDuplicates:skippedDuplicates+receipt.skipped_duplicates,
  };
}

export type FbiseSetupPatch=Partial<FbiseEntryInput>&{source_mode?:'existing'|'pdf'|'link'};

export class ConfirmedScheduleRejection extends Error {}

async function mutateFbiseEntry(id:string|null,patch:FbiseSetupPatch,expectedUpdatedAt:string|null):Promise<FbiseScheduleEntry>{
  if(id&&!expectedUpdatedAt)throw Error('Missing schedule revision. Refresh before editing.');
  const {data,error}=await db.rpc('fbise_save_entry',{p_id:id,p_expected_updated_at:expectedUpdatedAt,p_patch:patch});
  if(error){
    const msg=formatFbiseError(error,'Schedule save was not confirmed. Refresh before retrying.');
    // SQLSTATE-class rejections happened inside a database transaction (no
    // successful pointer change). Transport errors stay unclassified.
    if(/^(?:22|23|40|42|P0)[0-9A-Z]{3}$/.test(String(error.code||'')))throw new ConfirmedScheduleRejection(msg);
    throw Error(msg);
  }
  const row=Array.isArray(data)?(data.length===1?data[0]:null):data;
  if(!row?.id||(id&&row.id!==id)||!row.updated_at||(id&&row.updated_at===expectedUpdatedAt))throw Error('Save receipt not confirmed. Refresh before retrying.');
  if(patch.setup_status&&row.setup_status!==patch.setup_status)throw Error('Setup save receipt not confirmed. Refresh before retrying.');
  if(patch.status&&row.status!==patch.status)throw Error('Status change was not confirmed. Refresh before retrying.');
  if(patch.source_mode==='pdf'&&(row.linked_test_id!=='schedule-'+id||row.paper_file_path!==patch.paper_file_path))throw Error('PDF test association unconfirmed. Refresh before retrying.');
  if(patch.source_mode==='existing'&&row.linked_test_id!==patch.linked_test_id)throw Error('Linked test not confirmed. Refresh before retrying.');
  if(patch.source_mode==='link'&&row.test_url!==patch.test_url)throw Error('External test link not confirmed. Refresh before retrying.');
  return row as FbiseScheduleEntry;
}

export async function createFbiseEntry(input:FbiseEntryInput,_actorId:string):Promise<FbiseScheduleEntry>{
  const issues=validateScheduleTiming(input);
  if(issues.length)throw Error('Invalid schedule: '+issues.join(', '));
  if(!String(input.subject||'').trim()||!FBISE_GRADES.includes(normalizeFbiseGrade(input.grade) as any))throw Error('Grade and subject required.');
  if(input.status!=='draft'&&input.status!=='published')throw Error('Create as Draft or Published and configure the paper separately.');
  return mutateFbiseEntry(null,{...input,board_id:input.board_id||'fbise',session_name:normalizeSessionName(input.session_name),grade:normalizeFbiseGrade(input.grade),stream:normalizeFbiseStream(input.stream),phase_label:input.phase_label||FBISE_PHASE_LABELS[input.phase]},null);
}

export async function updateFbiseEntry(id:string,patch:FbiseSetupPatch,_actorId:string,expectedUpdatedAt:string):Promise<FbiseScheduleEntry>{
  if(patch.test_date!==undefined){
    const issues=validateScheduleTiming(patch);
    if(issues.length)throw Error('Invalid schedule: '+issues.join(', '));
  }
  return mutateFbiseEntry(id,patch,expectedUpdatedAt);
}

export async function deleteFbiseEntry(id:string,expectedUpdatedAt:string):Promise<void>{
  if(!expectedUpdatedAt)throw Error('Refresh before deleting.');
  const {data,error}=await db.rpc('fbise_delete_entry',{p_id:id,p_expected_updated_at:expectedUpdatedAt});
  if(error)throw Error(formatFbiseError(error,'Schedule deletion rejected.'));
  const receipt=Array.isArray(data)?(data.length===1?data[0]:null):data;
  if(receipt?.id!==id)throw Error('Deletion not confirmed. Refresh before retrying.');
}

export async function deleteFbiseBatch(id:string,expectedUpdatedAt:string):Promise<{deletedRowsCount:number}>{
  if(!expectedUpdatedAt)throw Error('Refresh before deleting.');
  const {data,error}=await db.rpc('fbise_delete_batch',{p_id:id,p_expected_updated_at:expectedUpdatedAt});
  if(error)throw Error(formatFbiseError(error,'Batch deletion rejected.'));
  const receipt=Array.isArray(data)?(data.length===1?data[0]:null):data;
  if(receipt?.id!==id||!Number.isInteger(receipt.deleted_rows_count)||receipt.deleted_rows_count<0)throw Error('Batch deletion not confirmed. Refresh before retrying.');
  return {deletedRowsCount:receipt.deleted_rows_count};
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
}): { ok: true } | { ok: false; error: 'PDF only' | 'File too large' | 'PDF is empty' } {
  const name = String(file?.name || '').trim().toLowerCase();
  const type = String(file?.type || '').trim().toLowerCase();
  const isPdf = name.endsWith('.pdf') && (!type||type==='application/pdf'||type==='application/octet-stream');
  if (!isPdf) {
    return { ok: false, error: 'PDF only' };
  }
  const size = Number(file?.size ?? 0);
  if (!Number.isFinite(size)||size<1) return {ok:false,error:'PDF is empty'};
  if (size > MAX_TEST_PAPER_BYTES) {
    return { ok: false, error: 'File too large' };
  }
  return { ok: true };
}

// Check real PDF bytes before upload rather than trusting the client MIME or filename.
// Standard and compressed xref tables are supported, with incremental revisions.
export async function validateTestPaperPdfContent(file: Pick<File,'name'|'size'|'type'|'arrayBuffer'>):Promise<void>{
  const check=validateTestPaperPdf(file);
  if(!check.ok)throw Error(check.error);
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(bytes.length!==file.size||bytes.length<40)throw Error('PDF file is empty or incomplete.');
  const raw=new TextDecoder('latin1').decode(bytes);
  if(!/^%PDF-\d\.\d(?:\r|\n)/.test(raw))throw Error('Invalid PDF header.');
  const tail=raw.slice(-4096);
  const final=tail.match(/startxref\s+(\d+)\s+%%EOF\s*$/);
  const offset=final?Number(final[1]):NaN;
  if(!Number.isSafeInteger(offset)||offset<=0||offset>=bytes.length||
     !/^(?:xref(?:\s|$)|\d+\s+\d+\s+obj(?:\s|$))/.test(raw.slice(offset,offset+80))) {
    throw Error('PDF structure is incomplete or invalid.');
  }
  const table=raw.slice(offset);
  if(!/\/Root\s+\d+\s+\d+\s+R/.test(table)||!/\/Size\s+\d+/.test(table)){
    throw Error('PDF catalog or cross-reference trailer is missing.');
  }
  if(table.startsWith('xref')&&!/trailer\s*<</.test(table))throw Error('PDF trailer is missing.');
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
  timestamp: number = Date.now(),
  nonce: string = crypto.randomUUID()
): string {
  const safeId = String(scheduleEntryId || 'entry')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-');
  const safeNonce=String(nonce).replace(/[^a-zA-Z0-9_-]/g,'');
  if(!safeNonce)throw Error('Could not create a unique upload path.');
  return `${safeId}/${timestamp}-${safeNonce}-${sanitizePdfFilename(fileName)}`;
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
  return last.replace(/^\d{10,}-(?:[a-fA-F0-9-]{36}-)?/, '') || last;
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
  scheduleEntryId:string,
  file:File,
  onProgress?:(percent:number)=>void
):Promise<{path:string;url:string|null;fileName:string;size:number}>{
  await validateTestPaperPdfContent(file);
  if(!isSupabaseConfigured)throw Error('Could not upload PDF. Please check your connection.');
  const objectPath=buildTestPaperStoragePath(scheduleEntryId,file.name);
  onProgress?.(5);
  // A new storage key per attempt, never overwrite a referenced PDF. A single
  // upload call avoids replaying ambiguous XHR failures into the same key.
  const {data,error}=await supabase.storage.from(TEST_PAPERS_BUCKET).upload(objectPath,file,{
    upsert:false,contentType:'application/pdf',cacheControl:'0'
  });
  if(error)throw Error(formatStorageError(error,'Upload was not confirmed. Refresh before retrying.'));
  if(!data?.path||data.path!==objectPath)throw Error('Upload receipt was not confirmed. Original PDF was preserved.');
  onProgress?.(100);
  return {path:objectPath,url:null,fileName:file.name,size:file.size};
}

export async function deleteTestPaperPdf(path: string | null | undefined): Promise<void> {
  const objectPath = normalizeTestPaperObjectPath(path);
  if (!objectPath || !isSupabaseConfigured) throw Error('PDF cleanup unavailable.');
  const { data,error } = await supabase.storage.from(TEST_PAPERS_BUCKET).remove([objectPath]);
  if (error) {
    throw new Error(formatStorageError(error, 'Could not remove PDF file.'));
  }
  if(!Array.isArray(data)||data.length!==1)throw Error('Unreferenced PDF cleanup was not confirmed.');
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

