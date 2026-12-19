import { supabase } from './supabase';
import type { ClassOffering, TestSubmission } from '../types';

export type TestSessionStatus = 'draft' | 'published' | 'closed';

export interface TestSession {
  id: string;
  title: string;
  board_id: string;
  class_id: string | null;
  grade: string;
  stream_id: string | null;
  stream: string | null;
  subject: string;
  session_date: string; // YYYY-MM-DD (PKT)
  start_time: string;   // HH:MM or HH:MM:SS (PKT)
  end_time: string;     // HH:MM or HH:MM:SS (PKT)
  teacher_id: string | null;
  teacher_name: string | null;
  test_id: string | null;
  test_link: string | null;
  material_link: string | null;
  instructions: string | null;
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
  teacher_id?: string | null;
  teacher_name?: string | null;
  test_id?: string | null;
  test_link?: string | null;
  material_link?: string | null;
  instructions?: string | null;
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

export function normalizeGradeKey(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/^grade\s+/, '')
    .replace(/(st|nd|rd|th)$/, '');
}

export function isValidOptionalUrl(value?: string | null): boolean {
  const trimmed = String(value || '').trim();
  if (!trimmed) return true;
  try {
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const u = new URL(candidate);
    return (u.protocol === 'https:' || u.protocol === 'http:') && Boolean(u.hostname);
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

function isUuid(val?: string | null): val is string {
  return Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim()));
}

function cleanSessionPayload(input: TestSessionInput) {
  if (!input.title.trim()) throw new Error('Session title is required.');
  if (!input.subject.trim()) throw new Error('Subject is required.');
  if (!input.grade.trim()) throw new Error('Class / Grade is required.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.session_date)) throw new Error('Please select a valid session date.');
  if (!/^\d{2}:\d{2}/.test(input.start_time) || !/^\d{2}:\d{2}/.test(input.end_time)) {
    throw new Error('Please provide valid start and end times (PKT).');
  }
  if (input.start_time.slice(0, 5) >= input.end_time.slice(0, 5)) {
    throw new Error('End time must be after start time.');
  }
  if (!isValidOptionalUrl(input.test_link)) {
    throw new Error('Test link must be a valid http(s) URL.');
  }
  if (!isValidOptionalUrl(input.material_link)) {
    throw new Error('Material link must be a valid http(s) URL.');
  }

  return {
    title: input.title.trim(),
    board_id: (input.board_id || 'fbise').trim().toLowerCase(),
    class_id: isUuid(input.class_id) ? input.class_id.trim() : null,
    grade: normalizeGradeKey(input.grade) || input.grade.trim(),
    stream_id: isUuid(input.stream_id) ? input.stream_id.trim() : null,
    stream: input.stream && input.stream !== 'all' ? input.stream.trim() : null,
    subject: input.subject.trim(),
    session_date: input.session_date,
    start_time: input.start_time.slice(0, 5) + ':00',
    end_time: input.end_time.slice(0, 5) + ':00',
    teacher_id: isUuid(input.teacher_id) ? input.teacher_id.trim() : null,
    teacher_name: input.teacher_name?.trim() || null,
    test_id: isUuid(input.test_id) ? input.test_id.trim() : null,
    test_link: normalizeOptionalUrl(input.test_link),
    material_link: normalizeOptionalUrl(input.material_link),
    instructions: input.instructions?.trim() || null,
    status: input.status,
    created_by: isUuid(input.created_by) ? input.created_by.trim() : null,
    updated_at: new Date().toISOString(),
  };
}

/** Admin: list all test sessions */
export async function getAllTestSessions(): Promise<TestSession[]> {
  const { data, error } = await (supabase as any)
    .from('test_sessions')
    .select('*')
    .order('session_date', { ascending: false })
    .order('start_time', { ascending: true });
  if (error) throw error;
  return (data || []) as TestSession[];
}

/** Teacher: list only sessions assigned to this teacher (RLS also enforces this) */
export async function getTestSessionsForTeacher(params: {
  teacherProfileId?: string | null;
  teacherEmail?: string | null;
  offerings?: ClassOffering[];
}): Promise<TestSession[]> {
  const { data, error } = await (supabase as any)
    .from('test_sessions')
    .select('*')
    .order('session_date', { ascending: false })
    .order('start_time', { ascending: true });
  if (error) throw error;

  const rows = (data || []) as TestSession[];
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

  return rows.filter((row) => {
    if (row.teacher_id && teacherIds.has(row.teacher_id)) return true;
    if (row.class_id) {
      const sub = (row.subject || '').trim().toLowerCase();
      if (assignedClassSubjects.has(`${row.class_id}:${sub}`)) return true;
      if (assignedClassSubjects.has(`${row.class_id}:`)) return true;
    }
    return false;
  });
}

/** Student: list only published sessions matching student's own class/grade/board/stream (RLS also enforces this) */
export async function getTestSessionsForStudent(params: {
  classId?: string | null;
  grade: string;
  boardId: string;
  streamId?: string | null;
  stream?: string | null;
}): Promise<TestSession[]> {
  const { data, error } = await (supabase as any)
    .from('test_sessions')
    .select('*')
    .eq('status', 'published')
    .order('session_date', { ascending: true })
    .order('start_time', { ascending: true });
  if (error) throw error;

  const studentGradeKey = normalizeGradeKey(params.grade);
  const studentBoard = (params.boardId || '').trim().toLowerCase();
  const studentStream = (params.stream || '').trim().toLowerCase();

  return ((data || []) as TestSession[]).filter((row) => {
    if (row.status !== 'published') return false;

    const classMatches = Boolean(params.classId && row.class_id && row.class_id === params.classId);
    const gradeMatches =
      !row.class_id &&
      Boolean(studentGradeKey && normalizeGradeKey(row.grade) === studentGradeKey) &&
      (!studentBoard ||
        !row.board_id ||
        row.board_id.toLowerCase().includes(studentBoard) ||
        studentBoard.includes(row.board_id.toLowerCase()));

    if (!classMatches && !gradeMatches) return false;

    if (row.stream_id && params.streamId && row.stream_id !== params.streamId) return false;
    if (
      row.stream &&
      row.stream.toLowerCase() !== 'all' &&
      studentStream &&
      row.stream.toLowerCase() !== studentStream
    ) {
      return false;
    }

    return true;
  });
}

/** Admin: create a new test session */
export async function createTestSession(input: TestSessionInput): Promise<TestSession> {
  const payload = cleanSessionPayload(input);
  const { data, error } = await (supabase as any)
    .from('test_sessions')
    .insert(payload)
    .select();
  if (error) throw error;
  const rows = Array.isArray(data) ? data : data ? [data] : [];
  if (rows.length === 0) {
    throw new Error('Test session could not be created. Check admin permissions and Supabase RLS policies.');
  }
  return rows[0] as TestSession;
}

/** Admin: full update; Teacher: update links/instructions/status on assigned session */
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

  const updateFields: Record<string, any> = {
    updated_at: new Date().toISOString(),
  };

  if (role === 'teacher') {
    if (patch.test_link !== undefined) updateFields.test_link = normalizeOptionalUrl(patch.test_link);
    if (patch.material_link !== undefined) updateFields.material_link = normalizeOptionalUrl(patch.material_link);
    if (patch.instructions !== undefined) updateFields.instructions = patch.instructions?.trim() || null;
    if (patch.status !== undefined) updateFields.status = patch.status;
  } else {
    if (patch.title !== undefined) {
      if (!patch.title.trim()) throw new Error('Session title is required.');
      updateFields.title = patch.title.trim();
    }
    if (patch.board_id !== undefined) updateFields.board_id = patch.board_id.trim().toLowerCase();
    if (patch.class_id !== undefined) updateFields.class_id = isUuid(patch.class_id) ? patch.class_id.trim() : null;
    if (patch.grade !== undefined) updateFields.grade = normalizeGradeKey(patch.grade) || patch.grade.trim();
    if (patch.stream_id !== undefined) updateFields.stream_id = isUuid(patch.stream_id) ? patch.stream_id.trim() : null;
    if (patch.stream !== undefined) updateFields.stream = patch.stream && patch.stream !== 'all' ? patch.stream.trim() : null;
    if (patch.subject !== undefined) {
      if (!patch.subject.trim()) throw new Error('Subject is required.');
      updateFields.subject = patch.subject.trim();
    }
    if (patch.session_date !== undefined) updateFields.session_date = patch.session_date;
    if (patch.start_time !== undefined) updateFields.start_time = patch.start_time.slice(0, 5) + ':00';
    if (patch.end_time !== undefined) updateFields.end_time = patch.end_time.slice(0, 5) + ':00';
    if (patch.teacher_id !== undefined) updateFields.teacher_id = isUuid(patch.teacher_id) ? patch.teacher_id.trim() : null;
    if (patch.teacher_name !== undefined) updateFields.teacher_name = patch.teacher_name?.trim() || null;
    if (patch.test_id !== undefined) updateFields.test_id = isUuid(patch.test_id) ? patch.test_id.trim() : null;
    if (patch.test_link !== undefined) updateFields.test_link = normalizeOptionalUrl(patch.test_link);
    if (patch.material_link !== undefined) updateFields.material_link = normalizeOptionalUrl(patch.material_link);
    if (patch.instructions !== undefined) updateFields.instructions = patch.instructions?.trim() || null;
    if (patch.status !== undefined) updateFields.status = patch.status;
  }

  const { data, error } = await (supabase as any)
    .from('test_sessions')
    .update(updateFields)
    .eq('id', id)
    .select();
  if (error) throw error;
  const rows = Array.isArray(data) ? data : data ? [data] : [];
  if (rows.length === 0) {
    throw new Error('Update was not saved. You may not have permission to edit this test session.');
  }
  return rows[0] as TestSession;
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
    .select('id,full_name,email,stream,class_id,class:classes(grade)')
    .eq('role', 'student')
    .order('full_name', { ascending: true });

  if (session.class_id) {
    query = query.eq('class_id', session.class_id);
  }

  const { data, error } = await query;
  if (error) throw error;

  const targetGrade = normalizeGradeKey(session.grade);
  const targetStream = (session.stream || '').trim().toLowerCase();

  return (data || [])
    .filter((p: any) => {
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
      email: p.email || '',
      grade: p.class?.grade || session.grade,
      stream: p.stream || null,
    }));
}

/** Admin/Teacher: fetch real submissions linked to a session's test_id */
export async function getSubmissionsForTestSession(session: TestSession): Promise<TestSubmission[]> {
  if (!session.test_id) return [];
  const { data, error } = await (supabase as any)
    .from('test_submissions')
    .select('*, student:profiles(full_name, email)')
    .eq('test_id', session.test_id)
    .order('submitted_at', { ascending: false });
  if (error) throw error;
  return (data || []) as TestSubmission[];
}
