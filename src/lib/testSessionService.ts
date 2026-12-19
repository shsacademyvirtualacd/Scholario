import { supabase } from './supabase';
import type { ClassOffering, TestSubmission } from '../types';

export type TestSessionStatus = 'draft' | 'published' | 'live' | 'closed';
export type TestSessionVisibility = 'class_only' | 'board_grade' | 'all_students';

export interface TestSession {
  id: string;
  title: string;
  board_id: string;
  class_id: string | null;
  grade: string;
  stream_id: string | null;
  stream: string | null;
  subject: string;
  session_date: string; // YYYY-MM-DD (Asia/Karachi PKT)
  start_time: string;   // HH:MM or HH:MM:SS (PKT)
  end_time: string;     // HH:MM or HH:MM:SS (PKT)
  duration_minutes: number | null;
  teacher_id: string | null;
  teacher_name: string | null;
  test_id: string | null;
  test_link: string | null;
  material_link: string | null;
  instructions: string | null;
  visibility: TestSessionVisibility;
  status: TestSessionStatus;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface TestSessionInput {
  title: string;
  board_id: string;
  class_id?: string | null;
  grade: string;
  stream_id?: string | null;
  stream?: string | null;
  subject: string;
  session_date: string;
  start_time: string;
  end_time: string;
  duration_minutes?: number | null;
  teacher_id?: string | null;
  teacher_name?: string | null;
  test_id?: string | null;
  test_link?: string | null;
  material_link?: string | null;
  instructions?: string | null;
  visibility?: TestSessionVisibility;
  status: TestSessionStatus;
  created_by?: string | null;
}

export interface TestSessionStudent {
  id: string;
  full_name: string;
  email: string;
  grade?: string;
  stream?: string | null;
}

export type SessionLifecycleGroup = 'live' | 'upcoming' | 'completed' | 'draft';

export function normalizeGradeKey(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/^grade\s+/, '')
    .replace(/(st|nd|rd|th)$/, '');
}

export function formatGradeDisplay(raw: unknown): string {
  const clean = String(raw ?? '').trim();
  if (!clean) return '—';
  const key = normalizeGradeKey(clean);
  if (/^\d+$/.test(key)) {
    const suffix = key === '1' ? 'st' : key === '2' ? 'nd' : key === '3' ? 'rd' : 'th';
    return `Grade ${key} (${key}${suffix})`;
  }
  return clean;
}

export function computeDurationMinutes(startTime?: string | null, endTime?: string | null): number | null {
  if (!startTime || !endTime) return null;
  const toMins = (t: string) => {
    const [hh, mm] = String(t).split(':').map(Number);
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) return NaN;
    return hh * 60 + mm;
  };
  const s = toMins(startTime);
  const e = toMins(endTime);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return null;
  return e - s;
}

export function isValidOptionalUrl(value?: string | null): boolean {
  const trimmed = String(value || '').trim();
  if (!trimmed) return true;
  if (/[\s\\]/.test(trimmed)) return false;
  try {
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const u = new URL(candidate);
    return (u.protocol === 'https:' || u.protocol === 'http:') && Boolean(u.hostname) && u.hostname.includes('.');
  } catch {
    return false;
  }
}

export function normalizeOptionalUrl(value?: string | null): string | null {
  const trimmed = String(value || '').trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const u = new URL(candidate);
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw new Error('Links must start with http:// or https://');
  }
  return u.href;
}

export function isMissingTestSessionsTableError(err: any): boolean {
  const msg = String(err?.message || '');
  const code = String(err?.code || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    /relation .*test_sessions.* does not exist/i.test(msg) ||
    /could not find the table .*test_sessions/i.test(msg)
  );
}

function isMissingOptionalColumnError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    /column .* (duration_minutes|visibility|session_date|start_time|end_time|board_id|grade|stream_id|test_link|material_link) .* does not exist/i.test(msg) ||
    /could not find the '(duration_minutes|visibility|session_date|start_time|end_time|board_id|grade|stream_id|test_link|material_link)' column/i.test(msg)
  );
}

function derivePKTParts(iso?: string | null): { date: string; time: string } | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const pkt = new Date(d.getTime() + 5 * 3600000);
  const date = pkt.toISOString().slice(0, 10);
  const time = pkt.toISOString().slice(11, 19);
  return { date, time };
}

function toPKTIso(dateStr?: string | null, timeStr?: string | null): string | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const hhmm = String(timeStr || '').slice(0, 5);
  if (!/^\d{2}:\d{2}$/.test(hhmm)) return null;
  return `${dateStr}T${hhmm}:00+05:00`;
}

export function formatPKTDateLabel(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const dt = new Date(`${dateStr}T12:00:00+05:00`);
  if (Number.isNaN(dt.getTime())) return dateStr;
  return new Intl.DateTimeFormat('en-PK', {
    timeZone: 'Asia/Karachi',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(dt);
}

export function formatTime12hPKT(timeStr?: string | null): string {
  if (!timeStr) return '—';
  const parts = String(timeStr).split(':');
  const h = Number(parts[0]);
  const m = Number(parts[1] || 0);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return String(timeStr);
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 || 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`;
}

export function getPKTTodayString(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function getSessionTimingState(session: TestSession): 'upcoming' | 'live' | 'ended' {
  if (session.status === 'live') return 'live';
  if (session.status === 'closed') return 'ended';

  const now = new Date();
  const pktNow = new Date(now.getTime() + 5 * 3600000);
  const todayStr = pktNow.toISOString().slice(0, 10);
  const nowMins = pktNow.getUTCHours() * 60 + pktNow.getUTCMinutes();

  if (session.session_date > todayStr) return 'upcoming';
  if (session.session_date < todayStr) return 'ended';

  const toMins = (t: string) => {
    const [hh, mm] = String(t || '00:00').split(':').map(Number);
    return (Number.isFinite(hh) ? hh : 0) * 60 + (Number.isFinite(mm) ? mm : 0);
  };
  const start = toMins(session.start_time);
  const end = toMins(session.end_time);
  if (nowMins < start) return 'upcoming';
  if (nowMins >= end) return 'ended';
  return 'live';
}

export function getSessionLifecycleGroup(session: TestSession): SessionLifecycleGroup {
  if (session.status === 'draft') return 'draft';
  if (session.status === 'closed') return 'completed';
  const timing = getSessionTimingState(session);
  if (timing === 'live') return 'live';
  if (timing === 'ended') return 'completed';
  return 'upcoming';
}

function isUuid(val?: string | null): val is string {
  return Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim()));
}

function cleanTextId(val?: string | null): string | null {
  const trimmed = String(val ?? '').trim();
  return trimmed ? trimmed : null;
}

function normalizeRow(row: any): TestSession {
  const startParts = derivePKTParts(row.starts_at);
  const endParts = derivePKTParts(row.ends_at);

  const sessionDate = row.session_date || startParts?.date || getPKTTodayString();
  const startTime = row.start_time || startParts?.time || '09:00:00';
  const endTime = row.end_time || endParts?.time || '10:00:00';
  const duration =
    typeof row.duration_minutes === 'number' && row.duration_minutes > 0
      ? row.duration_minutes
      : computeDurationMinutes(startTime, endTime);

  return {
    ...row,
    board_id: row.board_id || row.board || 'fbise',
    grade: row.grade || '',
    stream_id: row.stream_id ?? null,
    session_date: sessionDate,
    start_time: startTime,
    end_time: endTime,
    test_link: row.test_link ?? row.test_url ?? null,
    material_link: row.material_link ?? row.material_url ?? null,
    duration_minutes: duration,
    visibility: (row.visibility || 'class_only') as TestSessionVisibility,
    status: (row.status || 'draft') as TestSessionStatus,
  } as TestSession;
}

function cleanSessionPayload(input: TestSessionInput, includeOptionalCols = true) {
  if (!input.title.trim()) throw new Error('Session title is required.');
  if (!input.subject.trim()) throw new Error('Subject is required.');
  if (!input.grade.trim()) throw new Error('Class / Grade is required.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.session_date)) {
    throw new Error('Please select a valid session date (YYYY-MM-DD).');
  }
  if (!/^\d{2}:\d{2}/.test(input.start_time) || !/^\d{2}:\d{2}/.test(input.end_time)) {
    throw new Error('Please provide valid start and end times (PKT).');
  }
  const startHHMM = input.start_time.slice(0, 5);
  const endHHMM = input.end_time.slice(0, 5);
  if (startHHMM >= endHHMM) {
    throw new Error('End time must be after start time.');
  }
  if (!isValidOptionalUrl(input.test_link)) {
    throw new Error('Test link must be a valid http(s) URL.');
  }
  if (!isValidOptionalUrl(input.material_link)) {
    throw new Error('Material link must be a valid http(s) URL.');
  }

  const boardClean = (input.board_id || 'fbise').trim().toLowerCase();
  const testUrl = normalizeOptionalUrl(input.test_link);
  const materialUrl = normalizeOptionalUrl(input.material_link);
  const startsAtIso = toPKTIso(input.session_date, startHHMM);
  const endsAtIso = toPKTIso(input.session_date, endHHMM);

  const base: Record<string, any> = {
    title: input.title.trim(),
    board: boardClean,
    board_id: boardClean,
    class_id: isUuid(input.class_id) ? input.class_id.trim() : null,
    grade: normalizeGradeKey(input.grade) || input.grade.trim(),
    stream_id: isUuid(input.stream_id) ? input.stream_id.trim() : null,
    stream: input.stream && input.stream !== 'all' ? input.stream.trim() : null,
    subject: input.subject.trim(),
    session_date: input.session_date,
    start_time: `${startHHMM}:00`,
    end_time: `${endHHMM}:00`,
    starts_at: startsAtIso,
    ends_at: endsAtIso,
    teacher_id: isUuid(input.teacher_id) ? input.teacher_id.trim() : null,
    teacher_name: input.teacher_name?.trim() || null,
    test_id: cleanTextId(input.test_id),
    test_link: testUrl,
    test_url: testUrl,
    material_link: materialUrl,
    material_url: materialUrl,
    instructions: input.instructions?.trim() || null,
    status: input.status,
    created_by: isUuid(input.created_by) ? input.created_by.trim() : null,
    updated_at: new Date().toISOString(),
  };

  if (includeOptionalCols) {
    base.duration_minutes = input.duration_minutes && input.duration_minutes > 0
      ? Math.round(input.duration_minutes)
      : computeDurationMinutes(startHHMM, endHHMM);
    base.visibility = input.visibility || 'class_only';
  }
  return base;
}

/** Admin: list all test sessions */
export async function getAllTestSessions(): Promise<TestSession[]> {
  let { data, error } = await (supabase as any)
    .from('test_sessions')
    .select('*')
    .order('session_date', { ascending: false })
    .order('start_time', { ascending: true });
  if (error && isMissingOptionalColumnError(error)) {
    const fallback = await (supabase as any)
      .from('test_sessions')
      .select('*')
      .order('starts_at', { ascending: false });
    data = fallback.data;
    error = fallback.error;
  }
  if (error) throw error;
  return (data || []).map(normalizeRow);
}

/** Teacher: list only sessions assigned to this teacher (RLS also enforces this) */
export async function getTestSessionsForTeacher(params: {
  teacherProfileId?: string | null;
  teacherEmail?: string | null;
  offerings?: ClassOffering[];
}): Promise<TestSession[]> {
  let { data, error } = await (supabase as any)
    .from('test_sessions')
    .select('*')
    .order('session_date', { ascending: false })
    .order('start_time', { ascending: true });
  if (error && isMissingOptionalColumnError(error)) {
    const fallback = await (supabase as any)
      .from('test_sessions')
      .select('*')
      .order('starts_at', { ascending: false });
    data = fallback.data;
    error = fallback.error;
  }
  if (error) throw error;

  const rows = (data || []).map(normalizeRow);
  const teacherIds = new Set<string>();
  if (params.teacherProfileId) teacherIds.add(params.teacherProfileId);

  if (params.teacherEmail) {
    const { data: tRow } = await (supabase as any)
      .from('teachers')
      .select('id')
      .ilike('email', params.teacherEmail.trim())
      .maybeSingle();
    if (tRow?.id) teacherIds.add(tRow.id);
  }

  const assignedClassSubjects = new Set<string>();
  (params.offerings || []).forEach((o) => {
    const cId = o.class_id || (o as any).class?.id || '';
    const sub = String(o.subject_name || o.subject?.name || '').trim().toLowerCase();
    if (cId) {
      assignedClassSubjects.add(`${cId}:${sub}`);
    }
    if (o.teacher_id) teacherIds.add(o.teacher_id);
  });

  return rows.filter((row: TestSession) => {
    if (row.teacher_id && teacherIds.has(row.teacher_id)) return true;
    if (row.class_id) {
      const sub = (row.subject || '').trim().toLowerCase();
      if (assignedClassSubjects.has(`${row.class_id}:${sub}`)) return true;
      if (assignedClassSubjects.has(`${row.class_id}:`)) return true;
    }
    return false;
  });
}

function canonicalizeStreamForSession(raw: unknown): string {
  const text = String(raw ?? '').trim();
  const low = text.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (!low || low === 'general' || low === 'all' || low === 'all streams' || low === 'common') {
    return '';
  }
  if (/pre\s*med|\bmedical\b|\bbio/.test(low)) return 'medical';
  if (/pre\s*eng|\bengineering\b/.test(low)) return 'pre-engineering';
  if (/\bics\b|computer\s*science|\bcomp|\bcs\b/.test(low)) return 'computer';
  return low;
}

function deriveStreamFromSubjectsForSession(subjects?: string[] | null): string {
  const list = (subjects || []).map((s) => String(s || '').trim().toLowerCase()).filter(Boolean);
  if (list.length === 0) return '';
  if (list.some((s) => /\bbio|\bmedical\b|pre\s*med/.test(s))) return 'medical';
  if (list.some((s) => /computer\s*science|\bcomp|\bics\b|\bcs\b/.test(s))) return 'computer';
  if (list.some((s) => /pre\s*eng|\bengineering\b/.test(s))) return 'pre-engineering';
  return '';
}

/** Student: list only published/live sessions matching student's own class/grade/board/stream (RLS also enforces this) */
export async function getTestSessionsForStudent(params: {
  classId?: string | null;
  grade: string;
  boardId: string;
  streamId?: string | null;
  stream?: string | null;
  subjects?: string[] | null;
}): Promise<TestSession[]> {
  let { data, error } = await (supabase as any)
    .from('test_sessions')
    .select('*')
    .in('status', ['published', 'live'])
    .order('session_date', { ascending: true })
    .order('start_time', { ascending: true });
  if (error && isMissingOptionalColumnError(error)) {
    const fallback = await (supabase as any)
      .from('test_sessions')
      .select('*')
      .in('status', ['published', 'live'])
      .order('starts_at', { ascending: true });
    data = fallback.data;
    error = fallback.error;
  }
  if (error) throw error;

  const studentGradeKey = normalizeGradeKey(params.grade);
  const studentBoard = (params.boardId || '').trim().toLowerCase();
  const studentStreamKey =
    canonicalizeStreamForSession(params.stream) ||
    deriveStreamFromSubjectsForSession(params.subjects);

  return (data || [])
    .map(normalizeRow)
    .filter((row: TestSession) => {
      if (row.status !== 'published' && row.status !== 'live') return false;

      const rowStreamKey = canonicalizeStreamForSession(row.stream);
      if (rowStreamKey) {
        if (!studentStreamKey || rowStreamKey !== studentStreamKey) return false;
      }

      if (row.visibility === 'all_students') return true;

      const classMatches = Boolean(params.classId && row.class_id && row.class_id === params.classId);
      const gradeMatches =
        (row.visibility === 'board_grade' || !row.class_id) &&
        Boolean(studentGradeKey && normalizeGradeKey(row.grade) === studentGradeKey) &&
        (!studentBoard ||
          !row.board_id ||
          row.board_id.toLowerCase().includes(studentBoard) ||
          studentBoard.includes(row.board_id.toLowerCase()));

      if (!classMatches && !gradeMatches) return false;

      if (row.stream_id && params.streamId && row.stream_id !== params.streamId) return false;

      return true;
    });
}

/** Admin: create a new test session */
export async function createTestSession(input: TestSessionInput): Promise<TestSession> {
  const fullPayload = cleanSessionPayload(input, true);
  let { data, error } = await (supabase as any)
    .from('test_sessions')
    .insert(fullPayload)
    .select();

  if (error && isMissingOptionalColumnError(error)) {
    const corePayload = cleanSessionPayload(input, false);
    const fallback = await (supabase as any)
      .from('test_sessions')
      .insert(corePayload)
      .select();
    data = fallback.data;
    error = fallback.error;
  }

  if (error) throw error;
  const rows = Array.isArray(data) ? data : data ? [data] : [];
  if (rows.length === 0) {
    throw new Error('Test session could not be created. Check admin permissions and Supabase RLS policies.');
  }
  return normalizeRow(rows[0]);
}

/** Admin: duplicate an existing test session as a fresh draft */
export async function duplicateTestSession(
  source: TestSession,
  createdBy?: string | null
): Promise<TestSession> {
  return createTestSession({
    title: `${source.title} (Copy)`,
    board_id: source.board_id,
    class_id: source.class_id,
    grade: source.grade,
    stream_id: source.stream_id,
    stream: source.stream,
    subject: source.subject,
    session_date: source.session_date,
    start_time: source.start_time.slice(0, 5),
    end_time: source.end_time.slice(0, 5),
    duration_minutes: source.duration_minutes,
    teacher_id: source.teacher_id,
    teacher_name: source.teacher_name,
    test_id: source.test_id,
    test_link: source.test_link,
    material_link: source.material_link,
    instructions: source.instructions,
    visibility: source.visibility,
    status: 'draft',
    created_by: createdBy || source.created_by,
  });
}

/** Admin: full update; Teacher: update links/test/materials/instructions/status on assigned session */
export async function updateTestSession(
  id: string,
  patch: Partial<TestSessionInput>,
  role: 'admin' | 'teacher'
): Promise<TestSession> {
  if (!isUuid(id)) throw new Error('Invalid test session ID.');

  if (patch.test_link !== undefined && !isValidOptionalUrl(patch.test_link)) {
    throw new Error('Test link must be a valid http(s) URL.');
  }
  if (patch.material_link !== undefined && !isValidOptionalUrl(patch.material_link)) {
    throw new Error('Material link must be a valid http(s) URL.');
  }
  if (
    patch.start_time !== undefined &&
    patch.end_time !== undefined &&
    patch.start_time.slice(0, 5) >= patch.end_time.slice(0, 5)
  ) {
    throw new Error('End time must be after start time.');
  }

  const updateFields: Record<string, any> = {
    updated_at: new Date().toISOString(),
  };

  if (role === 'teacher') {
    if (patch.test_id !== undefined) updateFields.test_id = cleanTextId(patch.test_id);
    if (patch.test_link !== undefined) {
      const normalized = normalizeOptionalUrl(patch.test_link);
      updateFields.test_link = normalized;
      updateFields.test_url = normalized;
    }
    if (patch.material_link !== undefined) {
      const normalized = normalizeOptionalUrl(patch.material_link);
      updateFields.material_link = normalized;
      updateFields.material_url = normalized;
    }
    if (patch.instructions !== undefined) updateFields.instructions = patch.instructions?.trim() || null;
    if (patch.status !== undefined) updateFields.status = patch.status;
  } else {
    if (patch.title !== undefined) {
      if (!patch.title.trim()) throw new Error('Session title is required.');
      updateFields.title = patch.title.trim();
    }
    if (patch.board_id !== undefined) {
      const cleanBoard = patch.board_id.trim().toLowerCase();
      updateFields.board_id = cleanBoard;
      updateFields.board = cleanBoard;
    }
    if (patch.class_id !== undefined) updateFields.class_id = isUuid(patch.class_id) ? patch.class_id.trim() : null;
    if (patch.grade !== undefined) updateFields.grade = normalizeGradeKey(patch.grade) || patch.grade.trim();
    if (patch.stream_id !== undefined) updateFields.stream_id = isUuid(patch.stream_id) ? patch.stream_id.trim() : null;
    if (patch.stream !== undefined) updateFields.stream = patch.stream && patch.stream !== 'all' ? patch.stream.trim() : null;
    if (patch.subject !== undefined) {
      if (!patch.subject.trim()) throw new Error('Subject is required.');
      updateFields.subject = patch.subject.trim();
    }
    if (patch.session_date !== undefined) updateFields.session_date = patch.session_date;
    if (patch.start_time !== undefined) updateFields.start_time = `${patch.start_time.slice(0, 5)}:00`;
    if (patch.end_time !== undefined) updateFields.end_time = `${patch.end_time.slice(0, 5)}:00`;
    if (patch.session_date !== undefined && patch.start_time !== undefined) {
      updateFields.starts_at = toPKTIso(patch.session_date, patch.start_time);
    }
    if (patch.session_date !== undefined && patch.end_time !== undefined) {
      updateFields.ends_at = toPKTIso(patch.session_date, patch.end_time);
    }
    if (patch.duration_minutes !== undefined) updateFields.duration_minutes = patch.duration_minutes;
    if (patch.teacher_id !== undefined) updateFields.teacher_id = isUuid(patch.teacher_id) ? patch.teacher_id.trim() : null;
    if (patch.teacher_name !== undefined) updateFields.teacher_name = patch.teacher_name?.trim() || null;
    if (patch.test_id !== undefined) updateFields.test_id = cleanTextId(patch.test_id);
    if (patch.test_link !== undefined) {
      const normalized = normalizeOptionalUrl(patch.test_link);
      updateFields.test_link = normalized;
      updateFields.test_url = normalized;
    }
    if (patch.material_link !== undefined) {
      const normalized = normalizeOptionalUrl(patch.material_link);
      updateFields.material_link = normalized;
      updateFields.material_url = normalized;
    }
    if (patch.instructions !== undefined) updateFields.instructions = patch.instructions?.trim() || null;
    if (patch.visibility !== undefined) updateFields.visibility = patch.visibility;
    if (patch.status !== undefined) updateFields.status = patch.status;
  }

  let { data, error } = await (supabase as any)
    .from('test_sessions')
    .update(updateFields)
    .eq('id', id)
    .select();

  if (error && isMissingOptionalColumnError(error)) {
    delete updateFields.duration_minutes;
    delete updateFields.visibility;
    const fallback = await (supabase as any)
      .from('test_sessions')
      .update(updateFields)
      .eq('id', id)
      .select();
    data = fallback.data;
    error = fallback.error;
  }

  if (error) throw error;
  const rows = Array.isArray(data) ? data : data ? [data] : [];
  if (rows.length === 0) {
    throw new Error('Update was not saved. You may not have permission to edit this test session.');
  }
  return normalizeRow(rows[0]);
}

/** Admin: delete a test session with silent-RLS verification */
export async function deleteTestSession(id: string): Promise<void> {
  if (!isUuid(id)) throw new Error('Invalid test session ID.');
  const { data, error } = await (supabase as any)
    .from('test_sessions')
    .delete()
    .eq('id', id)
    .select('id');
  if (error) throw error;
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('Test session could not be deleted. Check admin permissions and Supabase RLS policies.');
  }
}

/** Admin/Teacher: fetch students belonging to a session's class */
export async function getStudentsForTestSession(session: TestSession): Promise<TestSessionStudent[]> {
  let query = (supabase as any)
    .from('profiles')
    .select('id,full_name,stream,stream_id,board_id,class_id,class:classes(grade,board_id)')
    .eq('role', 'student')
    .order('full_name', { ascending: true });

  if (session.class_id && session.visibility !== 'all_students') {
    query = query.eq('class_id', session.class_id);
  }

  const { data, error } = await query;
  if (error) throw error;

  const targetGrade = normalizeGradeKey(session.grade);
  const targetStream = (session.stream || '').trim().toLowerCase();

  return (data || [])
    .filter((p: any) => {
      if (session.visibility === 'all_students') return true;
      if (!session.class_id) {
        const g = normalizeGradeKey(p.class?.grade);
        if (targetGrade && g && g !== targetGrade) return false;
      }
      if (targetStream && targetStream !== 'all' && p.stream) {
        if (String(p.stream).trim().toLowerCase() !== targetStream) return false;
      }
      return true;
    })
    .map((p: any) => ({
      id: p.id,
      full_name: p.full_name || 'Student',
      email: '',
      grade: p.class?.grade || session.grade,
      stream: p.stream || null,
    }));
}

/** Admin/Teacher: fetch real submissions linked to a session's test_id */
export async function getSubmissionsForTestSession(session: TestSession): Promise<TestSubmission[]> {
  if (!session.test_id) return [];
  const { data, error } = await (supabase as any)
    .from('test_submissions')
    .select('*, student:profiles(full_name)')
    .eq('test_id', session.test_id)
    .order('submitted_at', { ascending: false });
  if (error) throw error;
  return (data || []) as TestSubmission[];
}

/** Student: fetch own submissions map keyed by test_id */
export async function getStudentSubmissionStatusMap(
  studentId: string
): Promise<Map<string, TestSubmission>> {
  const map = new Map<string, TestSubmission>();
  if (!studentId) return map;
  const { data, error } = await (supabase as any)
    .from('test_submissions')
    .select('*')
    .eq('student_id', studentId);
  if (error) return map;
  (data || []).forEach((s: any) => {
    if (s?.test_id) map.set(s.test_id, s as TestSubmission);
  });
  return map;
}
