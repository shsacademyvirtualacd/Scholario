import * as XLSX from 'xlsx';
import { supabase, isSupabaseConfigured } from './supabase';
import { getPKTTodayString, normalizeGradeKey } from './testSessionService';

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
  grade: string;
  stream: string;
  phase: FbisePhase;
  phase_label: string;
  subject: string;
  test_date: string; // YYYY-MM-DD (Asia/Karachi PKT)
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

export const FBISE_STREAMS_BY_GRADE: Record<string, string[]> = {
  '9': ['Biology', 'Computer'],
  '10': ['Biology', 'Computer'],
  '11': ['Pre-Medical', 'Pre-Engineering', 'ICS'],
  '12': ['Pre-Medical', 'Pre-Engineering', 'ICS'],
};

export const FBISE_GRADES = ['9', '10', '11', '12'] as const;

export function formatFbiseError(err: any, fallback: string): string {
  const raw = String(err?.message || err?.error_description || '');
  const code = String(err?.code || '');
  if (
    code === '42P01' ||
    code === 'PGRST205' ||
    /relation .*fbise_schedule_.* does not exist/i.test(raw) ||
    /could not find the table .*fbise_schedule_/i.test(raw)
  ) {
    return 'The FBISE schedule tables are not created in Supabase yet. Please run supabase/migrations/20261219170000_fbise_schedule_import.sql in Supabase SQL Editor.';
  }
  if (code === '42501' || /row-level security|permission denied/i.test(raw)) {
    return `Permission denied by database policy (RLS): ${raw || fallback}`;
  }
  return raw || fallback;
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
        included: warnings.length === 0,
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

export function doesEntryMatchStudent(
  entry: Pick<FbiseScheduleEntry, 'board_id' | 'grade' | 'stream' | 'status'>,
  student: { boardId?: string | null; grade?: string | null; stream?: string | null }
): boolean {
  if (!['published', 'live', 'closed'].includes(entry.status)) return false;
  const sBoard = String(student.boardId || '').trim().toLowerCase();
  if (sBoard && sBoard !== String(entry.board_id || 'fbise').trim().toLowerCase()) return false;

  const sGrade = normalizeGradeKey(student.grade);
  const eGrade = normalizeGradeKey(entry.grade);
  if (sGrade && eGrade && sGrade !== eGrade) return false;

  const eStream = normalizeFbiseStream(entry.stream).toLowerCase();
  const sStream = normalizeFbiseStream(student.stream).toLowerCase();
  // If the entry specifies a stream, student must match it (or student stream is not set yet)
  if (eStream && sStream && eStream !== sStream) return false;
  return true;
}

const db = supabase as any;

export async function listFbiseBatches(): Promise<FbiseScheduleBatch[]> {
  if (!isSupabaseConfigured) return [];
  const { data, error } = await db
    .from('fbise_schedule_batches')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw new Error(formatFbiseError(error, 'Failed to load import batches.'));
  return (data || []) as FbiseScheduleBatch[];
}

export async function listFbiseEntriesAdmin(): Promise<FbiseScheduleEntry[]> {
  if (!isSupabaseConfigured) return [];
  const { data, error } = await db
    .from('fbise_schedule_entries')
    .select('*')
    .order('test_date', { ascending: true })
    .order('start_time', { ascending: true, nullsFirst: false });
  if (error) throw new Error(formatFbiseError(error, 'Failed to load FBISE schedule entries.'));
  return (data || []) as FbiseScheduleEntry[];
}

export async function listFbiseEntriesForTeacher(
  teacherUserId: string,
  teacherRecordId?: string | null
): Promise<FbiseScheduleEntry[]> {
  if (!isSupabaseConfigured || !teacherUserId) return [];
  let query = db
    .from('fbise_schedule_entries')
    .select('*')
    .order('test_date', { ascending: true });
  if (teacherRecordId && teacherRecordId !== teacherUserId) {
    query = query.or(
      `teacher_user_id.eq.${teacherUserId},teacher_id.eq.${teacherUserId},teacher_id.eq.${teacherRecordId}`
    );
  } else {
    query = query.or(`teacher_user_id.eq.${teacherUserId},teacher_id.eq.${teacherUserId}`);
  }
  const { data, error } = await query;
  if (error) throw new Error(formatFbiseError(error, 'Failed to load your scheduled test tasks.'));
  return (data || []) as FbiseScheduleEntry[];
}

export async function listFbiseEntriesForStudent(student: {
  boardId?: string | null;
  grade?: string | null;
  stream?: string | null;
}): Promise<FbiseScheduleEntry[]> {
  if (!isSupabaseConfigured) return [];
  const { data, error } = await db
    .from('fbise_schedule_entries')
    .select('*')
    .in('status', ['published', 'live', 'closed'])
    .order('test_date', { ascending: true })
    .order('start_time', { ascending: true, nullsFirst: false });
  if (error) throw new Error(formatFbiseError(error, 'Failed to load your test schedule.'));
  return ((data || []) as FbiseScheduleEntry[]).filter((row) =>
    doesEntryMatchStudent(row, student)
  );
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
}): Promise<{ batch: FbiseScheduleBatch; insertedCount: number }> {
  const includedRows = params.rows.filter((r) => r.included && r.test_date && r.subject);
  if (includedRows.length === 0) {
    throw new Error('No valid rows selected to import.');
  }

  const nowIso = new Date().toISOString();
  const { data: batchData, error: batchErr } = await db
    .from('fbise_schedule_batches')
    .insert({
      file_name: params.fileName,
      criteria_file_name: params.criteriaFileName || null,
      criteria_notes: params.criteriaNotes || null,
      default_grade: params.defaultGrade || null,
      default_stream: params.defaultStream || null,
      total_rows: params.rows.length,
      imported_rows: includedRows.length,
      status: params.publishImmediately ? 'published' : 'draft',
      uploaded_by: params.uploadedBy,
      published_at: params.publishImmediately ? nowIso : null,
    })
    .select('*')
    .single();
  if (batchErr || !batchData) {
    throw new Error(formatFbiseError(batchErr, 'Failed to create import batch.'));
  }

  const entryPayloads = includedRows.map((r) => ({
    batch_id: batchData.id,
    board_id: 'fbise',
    grade: normalizeGradeKey(r.grade) || '9',
    stream: normalizeFbiseStream(r.stream),
    phase: r.phase,
    phase_label: r.phase_label || FBISE_PHASE_LABELS[r.phase],
    subject: r.subject.trim(),
    test_date: r.test_date,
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
    status: (params.publishImmediately ? 'published' : 'draft') as FbiseEntryStatus,
    source_row_number: r.sourceRowNumber,
    created_by: params.uploadedBy,
    updated_by: params.uploadedBy,
  }));

  const { data: inserted, error: entriesErr } = await db
    .from('fbise_schedule_entries')
    .insert(entryPayloads)
    .select('id');
  if (entriesErr) {
    throw new Error(formatFbiseError(entriesErr, 'Failed to save parsed schedule rows.'));
  }

  return {
    batch: batchData as FbiseScheduleBatch,
    insertedCount: (inserted || []).length,
  };
}

export async function createFbiseEntry(
  input: FbiseEntryInput,
  actorId: string
): Promise<FbiseScheduleEntry> {
  const { data, error } = await db
    .from('fbise_schedule_entries')
    .insert({
      ...input,
      board_id: input.board_id || 'fbise',
      grade: normalizeGradeKey(input.grade) || input.grade,
      stream: normalizeFbiseStream(input.stream),
      phase_label: input.phase_label || FBISE_PHASE_LABELS[input.phase],
      created_by: actorId,
      updated_by: actorId,
    })
    .select('*')
    .single();
  if (error || !data) throw new Error(formatFbiseError(error, 'Failed to create schedule entry.'));
  return data as FbiseScheduleEntry;
}

export async function updateFbiseEntry(
  id: string,
  patch: Partial<FbiseEntryInput>,
  actorId: string
): Promise<FbiseScheduleEntry> {
  const { data, error } = await db
    .from('fbise_schedule_entries')
    .update({
      ...patch,
      updated_by: actorId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select('*')
    .single();
  if (error || !data) {
    throw new Error(formatFbiseError(error, 'Failed to update schedule entry (check permissions).'));
  }
  return data as FbiseScheduleEntry;
}

export async function deleteFbiseEntry(id: string): Promise<void> {
  const { data, error } = await db
    .from('fbise_schedule_entries')
    .delete()
    .eq('id', id)
    .select('id');
  if (error) throw new Error(formatFbiseError(error, 'Failed to delete schedule entry.'));
  if (!data || data.length === 0) {
    throw new Error('Entry could not be deleted (not found or blocked by security policy).');
  }
}

export async function deleteFbiseBatch(id: string): Promise<void> {
  const { data, error } = await db
    .from('fbise_schedule_batches')
    .delete()
    .eq('id', id)
    .select('id');
  if (error) throw new Error(formatFbiseError(error, 'Failed to delete import batch.'));
  if (!data || data.length === 0) {
    throw new Error('Batch could not be deleted (not found or blocked by security policy).');
  }
}
