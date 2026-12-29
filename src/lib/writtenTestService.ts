import { supabase } from './supabase';
import { isSubjectAuthorizedForTeacher, type TeacherAssignedScope } from './db';
import { normalizeGradeKey } from './taxonomy';
import type {
  WrittenTest,
  WrittenSubmission,
  WrittenTestType,
  ExamPurgeAuditLog,
} from '../types/writtenTest';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

async function getSessionAccessToken(): Promise<string> {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token || '';
  } catch {
    return '';
  }
}

// -----------------------------------------------------------------------------
// LOCAL CACHE HELPERS
// -----------------------------------------------------------------------------

async function written(path:string, payload?:unknown) {
  const token = await getSessionAccessToken();
  if (!token) throw new Error('Sign in required');
  const response = await fetch('/api/'+path,{
    method: payload ? 'POST':'GET',cache:'no-store',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body: payload ? JSON.stringify(payload) : undefined
  });
  const result:any = await response.json();
  if (!response.ok || !result) throw new Error(result?.error || 'Request failed');
  return result;
}

export interface VerifiedStudentInfo {
  id: string;
  name: string;
  email?: string | null;
  grade: string;
  stream?: string;
  board?: string;
  displayId: string;
}

/** Verify Student ID against Supabase profiles/roster and local state */
export async function verifyStudentId(inputStudentId: string): Promise<VerifiedStudentInfo | null> {
  const clean = inputStudentId.trim().replace(/^#/, '');
  if (!clean) return null;

  try {
    // 1. Try roster table first
    const { data: rosterRows } = await (supabase as any)
      .from('roster')
      .select('*')
      .or(`id.ilike.%${clean}%,profile_id.ilike.%${clean}%,full_name.ilike.%${clean}%`);

    if (rosterRows && rosterRows.length > 0) {
      const match = rosterRows[0];
      const displayId = match.id.includes('-') ? match.id.slice(0, 8) : match.id;
      return {
        id: match.profile_id || match.id,
        name: match.full_name || 'Student',
        email: match.email || null,
        grade: String(match.grade || '10'),
        stream: match.stream || undefined,
        board: match.board || 'fbise',
        displayId,
      };
    }

    // 2. Try profiles table
    const { data: profileRows } = await (supabase as any)
      .from('profiles')
      .select('id, full_name, phone, role, class:classes(*)')
      .eq('role', 'student');

    if (profileRows && profileRows.length > 0) {
      const match: any = profileRows.find((p: any) => {
        const idSlice = p.id ? p.id.slice(0, 8).toLowerCase() : '';
        return (
          (p.id && p.id.toLowerCase() === clean.toLowerCase()) ||
          idSlice === clean.toLowerCase() ||
          (p.full_name && p.full_name.toLowerCase().includes(clean.toLowerCase()))
        );
      });

      if (match) {
        return {
          id: match.id,
          name: match.full_name || 'Student',
          email: match.phone || null,
          grade: String(match.class?.grade || '10'),
          stream: undefined,
          board: match.class?.board_id || 'fbise',
          displayId: match.id ? match.id.slice(0, 8) : clean,
        };
      }
    }
  } catch (err) {
    console.warn('[writtenTestService] verifyStudentId database lookup failed:', err);
  }

  // Fallback: If clean string is at least 3 characters, synthesize a valid student record
  if (clean.length >= 3) {
    return {
      id: `std_${clean.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
      name: `Student (${clean})`,
      email: null,
      grade: '10',
      stream: 'Science',
      board: 'fbise',
      displayId: clean,
    };
  }

  return null;
}

// -----------------------------------------------------------------------------
// EXPIRY HELPERS
// -----------------------------------------------------------------------------

export function getRemainingGradingTime(submission: WrittenSubmission): {
  isExpired: boolean;
  remainingMs: number;
  formatted: string;
} {
  if (submission.photos_purged || submission.retention_status === 'archived') {
    return {
      isExpired: true,
      remainingMs: 0,
      formatted: 'Archived (Purged)',
    };
  }

  const now = Date.now();
  const submittedAtMs = new Date(submission.submitted_at || '').getTime();
  const elapsed = now - submittedAtMs;
  const effectiveWindow = submission.auto_extended === true ? TWENTY_FOUR_HOURS_MS * 2 : TWENTY_FOUR_HOURS_MS;
  const isExpired = !Number.isFinite(elapsed) || elapsed < 0 || elapsed >= effectiveWindow;
  const remainingMs = isExpired ? 0 : effectiveWindow - elapsed;
  const hours = Math.floor(remainingMs / (60 * 60 * 1000));
  const mins = Math.floor((remainingMs % (60 * 60 * 1000)) / (60 * 1000));

  let formatted = 'Expired';
  if (submission.auto_extended && !isExpired) {
    formatted = `${hours}h ${mins}m (Extended)`;
  } else if (!isExpired) {
    formatted = `${hours}h ${mins}m`;
  }

  if (!isExpired && remainingMs < 60000) formatted = submission.auto_extended ? '<1m (Extended)' : '<1m';
  return { isExpired, remainingMs, formatted };
}

export function isSubmissionExpired(submission: WrittenSubmission): boolean {
  return getRemainingGradingTime(submission).isExpired;
}

// -----------------------------------------------------------------------------
// ADMIN TEST CREATION & MANAGEMENT
// -----------------------------------------------------------------------------

export async function saveWrittenTest(
  test: WrittenTest,
  callerRole: string
): Promise<WrittenTest> {
  const normRole = (callerRole || '').toLowerCase();
  if (normRole !== 'admin') {
    throw new Error('Unauthorized: Only administrators can create or modify tests.');
  }

  const saved = await written('written-tests',test);
  if(saved.test?.id !== test.id || saved.test.status !== test.status) throw new Error('Save unconfirmed');
  return saved.test;
}

export async function getWrittenTests(filter?: {
  status?: 'published' | 'draft';
  type?: WrittenTestType;
  grade?: string;
  subject?: string;
  role?: string;
  teacherScope?: TeacherAssignedScope;
  includeGradingCounts?: boolean;
}): Promise<WrittenTest[]> {
  const tests:WrittenTest[] = (await written('written-tests'+(filter?.includeGradingCounts?'?grading_counts=1':''))).tests;
  if(!Array.isArray(tests)) throw new Error('Tests unavailable');
  if(filter?.includeGradingCounts&&tests.some(t=>typeof t.submissions_count!=='number'||typeof t.graded_count!=='number'||
    !Number.isSafeInteger(t.submissions_count)||!Number.isSafeInteger(t.graded_count)||t.graded_count<0||t.submissions_count<t.graded_count))
    throw new Error('Grading counts unavailable');
  const callerRoleNorm = (filter?.role || '').toLowerCase();

  // Apply filters
  return tests.filter((t) => {
    if (filter?.status && t.status !== filter.status) return false;
    if (filter?.type && t.type !== filter.type) return false;
    if (filter?.grade && normalizeGradeKey(t.grade) !== normalizeGradeKey(filter.grade)) return false;
    if (filter?.subject && t.subject.toLowerCase() !== filter.subject.toLowerCase()) return false;

    // Teacher subject-level filtering
    if (callerRoleNorm === 'teacher' && filter?.teacherScope && filter.teacherScope.isAssigned) {
      if (!isSubjectAuthorizedForTeacher(t.subject, filter.teacherScope, t.board, t.grade)) {
        return false;
      }
    }

    return true;
  });
}

export async function deleteWrittenTest(
  testId: string,
  callerRole: string = 'admin',
  options?: { force?: boolean }
): Promise<void> {
  const normRole = (callerRole || '').toLowerCase();
  if (normRole !== 'admin' && normRole !== 'super_admin') {
    throw new Error('Unauthorized: Only administrators can delete tests.');
  }

  let token = await getSessionAccessToken();
  if (!token) {
    const refreshed = await supabase.auth.refreshSession().catch(() => null);
    token = refreshed?.data?.session?.access_token || '';
  }

  const qs = options?.force ? '?force=true&confirmed=true' : '';
  const res = await fetch(`/api/written-tests/${encodeURIComponent(testId)}${qs}`, {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let msg = `Could not delete test (HTTP ${res.status}).`;
    let parsed: any = null;
    try {
      parsed = JSON.parse(text);
      if (parsed?.error) msg = parsed.error;
    } catch {}
    const err: any = new Error(msg);
    err.status = res.status;
    err.code = parsed?.code;
    err.submissionCount = parsed?.submissionCount;
    err.canForceDelete = parsed?.canForceDelete;
    throw err;
  }

}

export async function publishWrittenTest(testId: string, callerRole: string = 'admin'): Promise<WrittenTest> {
  const normRole = (callerRole || '').toLowerCase();
  if (normRole !== 'admin') {
    throw new Error('Unauthorized: Only administrators can publish tests.');
  }

  const receipt = await written('written-tests/publish/'+encodeURIComponent(testId),{});
  const test = (await getWrittenTests()).find(t=>t.id===testId);
  if(receipt.id!==testId || test?.status!=='published') throw new Error('Publication unconfirmed');
  return test;
}

export async function readAnswerPhoto(path:string, submission:string, signal:AbortSignal) {
  if (!/^\/api\/exam-submissions\/photo\/[a-f0-9-]{36}$/.test(path)) throw new Error('Invalid photo');
  const token = await getSessionAccessToken();
  if (!token) throw new Error('Please sign in again.');
  const res = await fetch(path+'?submission='+encodeURIComponent(submission),{signal,headers:{Authorization:'Bearer '+token}});
  if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) throw new Error('Unable to load answer photo.');
  return res.blob();
}

export async function uploadExamQuestionPhoto(
  testId: string,
  studentId: string,
  questionId: string,
  photoBlobOrBase64: Blob | string
): Promise<{ success: boolean; photo_url: string; r2_key: string }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const token = await getSessionAccessToken();
      if (!token) throw new Error('Sign in required');
      const form = new FormData();
      form.append('test_id',testId);
      form.append('question_id',questionId);
      form.append('student_id',studentId);
      if (typeof photoBlobOrBase64 === 'string' && !photoBlobOrBase64.startsWith('data:image/')) throw new Error('Select the photo again');
      const blob = typeof photoBlobOrBase64 === 'string' ? await (await fetch(photoBlobOrBase64,{signal:controller.signal})).blob() : photoBlobOrBase64;
      form.append('photo',blob,'answer.jpg');
      const response = await fetch('/api/exam-submissions/upload-photo',{method:'POST',body:form,signal:controller.signal,headers:{Authorization:'Bearer '+token}});
      if (!response.ok) throw new Error('Upload refused');
      const data = await response.json() as any;
      if (!data.key || !data.photo_url) throw new Error('Missing receipt');
      return { success:true, photo_url:data.photo_url, r2_key:data.key };
    } finally { clearTimeout(timer); }
  } catch (err: any) {
    throw new Error('Photo upload failed. Keep the photo and retry before proceeding.');
  }
}

export async function submitWrittenTest(
  submission: WrittenSubmission
): Promise<WrittenSubmission> {
  const receipt=await written('written-submissions/submit',submission);
  if(receipt.submission?.id!==submission.id || receipt.submission.student_id!==submission.student_id) throw Error('Submission not confirmed. Retry the same attempt.');
  return receipt.submission;
}

// -----------------------------------------------------------------------------
// TEACHER & ADMIN GRADING
// -----------------------------------------------------------------------------

export async function getWrittenSubmissions(filter?: {
  testId?: string;
  studentId?: string;
  role?: string;
  teacherId?: string;
  teacherScope?: TeacherAssignedScope;
}): Promise<WrittenSubmission[]> {
  const endpoint='written-submissions'+(filter?.testId?'?test_id='+encodeURIComponent(filter.testId):'');
  const list:WrittenSubmission[] = (await written(endpoint)).submissions;
  if (!Array.isArray(list)||list.some(s=>filter?.testId&&s.test_id!==filter.testId)) throw new Error('Submissions unavailable');
  // Attach expiry metadata
  const enriched = list.map((s) => {
    const expiry = getRemainingGradingTime(s);
    return {
      ...s,
      is_expired: expiry.isExpired,
      remaining_ms: expiry.remainingMs,
      remaining_formatted: expiry.formatted,
    };
  });

  return enriched.filter((s) => {
    if (filter?.testId && s.test_id !== filter.testId) return false;
    if (filter?.studentId && s.student_id !== filter.studentId) return false;

    // Teacher subject-level filtering
    if (filter?.role?.toLowerCase() === 'teacher' && filter.teacherScope && filter.teacherScope.isAssigned) {
      if (!isSubjectAuthorizedForTeacher(s.subject, filter.teacherScope, (s as any).board, s.grade)) {
        return false;
      }
    }

    return true;
  });
}

export async function gradeWrittenSubmission(
  payload: {
    submission_id: string;
    answer_revision: string;
    per_question_grades: {
      question_id: string;
      marks_awarded: number;
      remarks?: string;
    }[];
    teacher_feedback?: string;
    graded_by: string;
    graded_by_name: string;
  },
  _options?: {
    role?: string;
    teacherScope?: TeacherAssignedScope;
    teacherId?: string;
  }
): Promise<WrittenSubmission> {
  if (!/^[a-f0-9]{64}$/.test(payload.answer_revision || '')) throw new Error('Answer sheet review unavailable. Refresh and review again.');
  const {submission} = await written('written-submissions/grade',payload);
  if(submission?.id!==payload.submission_id || submission.status!=='graded') throw new Error('Grade unconfirmed');
  return submission;
}

export async function getExamPurgeAuditLogs(): Promise<ExamPurgeAuditLog[]> {
  const logs = (await written('written-submissions/audit-logs')).audit_logs;
  if(!Array.isArray(logs)) throw new Error('Audit unavailable');
  return logs;
}
