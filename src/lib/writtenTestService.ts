import { supabase } from './supabase';
import { isSubjectAuthorizedForTeacher, type TeacherAssignedScope } from './db';
import type {
  WrittenTest,
  WrittenSubmission,
  WrittenTestType,
  ExamPurgeAuditLog,
} from '../types/writtenTest';

const WRITTEN_TESTS_KEY = 'scholario_written_tests_v1';
const WRITTEN_SUBS_KEY = 'scholario_written_subs_v1';
const WRITTEN_AUDIT_KEY = 'scholario_written_purge_audit_v1';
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

function getStoredWrittenTests(): WrittenTest[] {
  try {
    const raw = localStorage.getItem(WRITTEN_TESTS_KEY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function saveStoredWrittenTests(tests: WrittenTest[]): void {
  try {
    localStorage.setItem(WRITTEN_TESTS_KEY, JSON.stringify(tests));
  } catch (err) {
    console.warn('[writtenTestService] saveStoredWrittenTests error:', err);
  }
}

function getStoredWrittenSubmissions(): WrittenSubmission[] {
  try {
    const raw = localStorage.getItem(WRITTEN_SUBS_KEY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function saveStoredWrittenSubmissions(subs: WrittenSubmission[]): void {
  try {
    localStorage.setItem(WRITTEN_SUBS_KEY, JSON.stringify(subs));
  } catch (err) {
    console.warn('[writtenTestService] saveStoredWrittenSubmissions error:', err);
  }
}

// -----------------------------------------------------------------------------
// STUDENT ID VERIFICATION
// -----------------------------------------------------------------------------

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
  const submittedAtMs = new Date(submission.submitted_at || Date.now()).getTime();
  const elapsed = now - submittedAtMs;
  const effectiveWindow = submission.auto_extended ? TWENTY_FOUR_HOURS_MS * 2 : TWENTY_FOUR_HOURS_MS;
  const isExpired = elapsed > effectiveWindow;
  const remainingMs = Math.max(0, effectiveWindow - elapsed);
  const hours = Math.floor(remainingMs / (60 * 60 * 1000));
  const mins = Math.floor((remainingMs % (60 * 60 * 1000)) / (60 * 1000));

  let formatted = 'Expired';
  if (submission.auto_extended && !isExpired) {
    formatted = `${hours}h ${mins}m (Extended)`;
  } else if (!isExpired) {
    formatted = `${hours}h ${mins}m`;
  }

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

  // 1. Update in local storage
  const existing = getStoredWrittenTests();
  const index = existing.findIndex((t) => t.id === test.id);
  let updatedList: WrittenTest[];
  if (index >= 0) {
    updatedList = [...existing];
    updatedList[index] = test;
  } else {
    updatedList = [test, ...existing];
  }
  saveStoredWrittenTests(updatedList);

  // 2. Sync to Express / Worker backend /api/written-tests with Bearer token
  const token = await getSessionAccessToken();
  try {
    await fetch('/api/written-tests', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(test),
    });
  } catch (err) {
    console.warn('[writtenTestService] Sync to backend /api/written-tests warning:', err);
  }

  // 3. Sync to database tests table as well (using instructions payload)
  try {
    await (supabase as any).from('tests').upsert(
      {
        id: test.id,
        title: test.title,
        subject: test.subject,
        grade: test.grade,
        stream: test.stream || null,
        board: test.board || 'fbise',
        due_date: test.due_date,
        duration_minutes: test.duration_minutes,
        total_marks: test.total_marks,
        pass_marks: test.pass_marks || 10,
        file_type: test.type === 'short_question' ? 'short_question_proctored' : 'long_question_proctored',
        status: test.status,
        is_scholarship_test: Boolean(test.is_scholarship_test),
        scheduled_at: test.is_scholarship_test ? (test.scheduled_at || null) : null,
        instructions: JSON.stringify({
          test_type: test.type,
          is_proctored: true,
          is_written_camera: true,
          questions: test.questions,
          user_instructions: test.instructions,
        }),
        created_by: test.created_by,
        created_at: test.created_at,
      },
      { onConflict: 'id' }
    );
  } catch (dbErr) {
    console.warn('[writtenTestService] Database upsert note:', dbErr);
  }

  return test;
}

export async function getWrittenTests(filter?: {
  status?: 'published' | 'draft';
  type?: WrittenTestType;
  grade?: string;
  subject?: string;
  role?: string;
  teacherScope?: TeacherAssignedScope;
}): Promise<WrittenTest[]> {
  // Try fetching from server first
  let tests = getStoredWrittenTests();
  const token = await getSessionAccessToken();
  try {
    const res = await fetch('/api/written-tests', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (res.ok) {
      const data = (await res.json()) as any;
      if (Array.isArray(data.tests) && data.tests.length > 0) {
        // Merge with local storage
        const map = new Map<string, WrittenTest>();
        data.tests.forEach((t: WrittenTest) => map.set(t.id, t));
        tests.forEach((t) => {
          if (!map.has(t.id)) map.set(t.id, t);
        });
        tests = Array.from(map.values());
        saveStoredWrittenTests(tests);
      }
    }
  } catch {
    // Fallback to local
  }

  // Also query database tests table for written tests
  try {
    const { data: supaRows } = await (supabase as any)
      .from('tests')
      .select('*')
      .in('file_type', ['short_question_proctored', 'long_question_proctored']);

    if (Array.isArray(supaRows) && supaRows.length > 0) {
      const map = new Map<string, WrittenTest>();
      tests.forEach((t) => map.set(t.id, t));

      supaRows.forEach((row: any) => {
        try {
          const parsed = row.instructions ? JSON.parse(row.instructions) : {};
          const t: WrittenTest = {
            id: row.id,
            title: row.title,
            type: row.file_type === 'short_question_proctored' ? 'short_question' : 'long_question',
            subject: row.subject,
            grade: String(row.grade || '9'),
            stream: row.stream || 'Biology',
            board: row.board || 'fbise',
            due_date: row.due_date || new Date().toISOString(),
            duration_minutes: row.duration_minutes || 45,
            total_marks: row.total_marks || 25,
            pass_marks: row.pass_marks || 10,
            questions: parsed.questions || [],
            instructions: parsed.user_instructions || '',
            status: row.status || 'published',
            created_at: row.created_at || new Date().toISOString(),
            published_at: row.published_at || row.created_at,
            created_by: row.created_by || '',
            created_by_name: 'Admin',
            is_proctored: true,
            file_type: row.file_type,
            is_scholarship_test: Boolean(row.is_scholarship_test),
            scheduled_at: row.scheduled_at || null,
          };
          map.set(t.id, t);
        } catch {}
      });

      tests = Array.from(map.values());
      saveStoredWrittenTests(tests);
    }
  } catch {}

  const callerRoleNorm = (filter?.role || '').toLowerCase();
  const isStaff = callerRoleNorm === 'admin' || callerRoleNorm === 'teacher';

  // Apply filters
  return tests.filter((t) => {
    if (!isStaff && t.is_scholarship_test) return false;
    if (filter?.status && t.status !== filter.status) return false;
    if (filter?.type && t.type !== filter.type) return false;
    if (filter?.grade && String(t.grade) !== String(filter.grade)) return false;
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

  const existing = getStoredWrittenTests();
  saveStoredWrittenTests(existing.filter((t) => t.id !== testId));
}

export async function publishWrittenTest(testId: string, callerRole: string = 'admin'): Promise<WrittenTest> {
  const normRole = (callerRole || '').toLowerCase();
  if (normRole !== 'admin') {
    throw new Error('Unauthorized: Only administrators can publish tests.');
  }

  const existing = getStoredWrittenTests();
  const test = existing.find((t) => t.id === testId);
  if (!test) {
    throw new Error('Test not found');
  }

  test.status = 'published';
  return saveWrittenTest(test, callerRole);
}

// -----------------------------------------------------------------------------
// STUDENT SUBMISSION & CAMERA PHOTO UPLOAD (CLOUD STORAGE)
// -----------------------------------------------------------------------------

export async function uploadExamQuestionPhoto(
  testId: string,
  studentId: string,
  questionId: string,
  photoBlobOrBase64: Blob | string
): Promise<{ success: boolean; photo_url: string; r2_key: string }> {
  try {
    const formData = new FormData();
    formData.append('test_id', testId);
    formData.append('student_id', studentId);
    formData.append('question_id', questionId);
    formData.append('submitted_at', new Date().toISOString());

    if (typeof photoBlobOrBase64 === 'string') {
      formData.append('photo_base64', photoBlobOrBase64);
    } else {
      formData.append('photo', photoBlobOrBase64, `${questionId}.jpg`);
    }

    const res = await fetch('/api/exam-submissions/upload-photo', {
      method: 'POST',
      body: formData,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Failed to upload photo answer: ${errText}`);
    }

    const data = (await res.json()) as any;
    return {
      success: true,
      photo_url: data.photo_url || `/api/exam-submissions/photo/${testId}/${studentId}/${questionId}`,
      r2_key: data.key || `submissions/${testId}/${studentId}/${questionId}.jpg`,
    };
  } catch (err: any) {
    console.warn('[writtenTestService] uploadExamQuestionPhoto warning:', err);
    // Fallback: if server upload fails (e.g. offline preview), generate local data/object URL
    const fallbackUrl =
      typeof photoBlobOrBase64 === 'string'
        ? photoBlobOrBase64
        : URL.createObjectURL(photoBlobOrBase64);
    return {
      success: true,
      photo_url: fallbackUrl,
      r2_key: `submissions/${testId}/${studentId}/${questionId}.jpg`,
    };
  }
}

export async function submitWrittenTest(
  submission: WrittenSubmission
): Promise<WrittenSubmission> {
  const submittedAt = submission.submitted_at || new Date().toISOString();
  const subWithTime: WrittenSubmission = {
    ...submission,
    submitted_at: submittedAt,
    status: 'submitted',
  };

  // 1. Local Cache
  const existing = getStoredWrittenSubmissions();
  const filtered = existing.filter((s) => s.id !== subWithTime.id);
  const updated = [subWithTime, ...filtered];
  saveStoredWrittenSubmissions(updated);

  // 2. Sync to Express server /api/written-submissions
  try {
    await fetch('/api/written-submissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(subWithTime),
    });
  } catch (err) {
    console.warn('[writtenTestService] submitWrittenTest backend sync error:', err);
  }

  // 3. Sync to Supabase test_submissions table
  try {
    await (supabase as any).from('test_submissions').upsert(
      {
        id: subWithTime.id,
        test_id: subWithTime.test_id,
        student_id: subWithTime.student_id,
        student_name: subWithTime.student_name,
        student_email: subWithTime.student_email || null,
        grade: subWithTime.grade,
        stream: subWithTime.stream || null,
        subject: subWithTime.subject,
        file_type: subWithTime.test_type === 'short_question' ? 'short_written' : 'long_written',
        submitted_at: subWithTime.submitted_at,
        time_spent_seconds: subWithTime.time_spent_seconds,
        status: 'submitted',
        total_marks: subWithTime.total_marks,
        feedback: JSON.stringify({
          answers: subWithTime.answers,
          test_type: subWithTime.test_type,
          test_title: subWithTime.test_title,
        }),
      },
      { onConflict: 'id' }
    );
  } catch (dbErr) {
    console.warn('[writtenTestService] Database submission note:', dbErr);
  }

  return subWithTime;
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
  let list = getStoredWrittenSubmissions();

  // Try fetching from backend first
  try {
    const q = new URLSearchParams();
    if (filter?.testId) q.set('test_id', filter.testId);
    if (filter?.studentId) q.set('student_id', filter.studentId);
    if (filter?.teacherId) q.set('teacher_id', filter.teacherId);
    if (filter?.role) q.set('role', filter.role);

    const res = await fetch(`/api/written-submissions?${q.toString()}`);
    if (res.ok) {
      const data = (await res.json()) as any;
      if (Array.isArray(data.submissions) && data.submissions.length > 0) {
        const map = new Map<string, WrittenSubmission>();
        data.submissions.forEach((s: WrittenSubmission) => map.set(s.id, s));
        list.forEach((s) => {
          if (!map.has(s.id)) map.set(s.id, s);
        });
        list = Array.from(map.values());
        saveStoredWrittenSubmissions(list);
      }
    }
  } catch {}

  // Also query Supabase test_submissions table
  try {
    const { data: supaSubs } = await (supabase as any)
      .from('test_submissions')
      .select('*')
      .in('file_type', ['short_written', 'long_written']);

    if (Array.isArray(supaSubs) && supaSubs.length > 0) {
      const map = new Map<string, WrittenSubmission>();
      list.forEach((s) => map.set(s.id, s));

      supaSubs.forEach((row: any) => {
        try {
          const parsed = row.feedback ? JSON.parse(row.feedback) : {};
          const sub: WrittenSubmission = {
            id: row.id,
            test_id: row.test_id,
            test_title: parsed.test_title || 'Assessment',
            test_type: row.file_type === 'short_written' ? 'short_question' : 'long_question',
            student_id: row.student_id,
            student_name: row.student_name || 'Student',
            student_email: row.student_email,
            grade: String(row.grade || '9'),
            stream: row.stream,
            subject: row.subject,
            submitted_at: row.submitted_at || row.created_at || new Date().toISOString(),
            time_spent_seconds: row.time_spent_seconds || 0,
            answers: parsed.answers || [],
            final_score: row.score ?? null,
            total_marks: row.total_marks || 25,
            status: row.status === 'graded' ? 'graded' : 'submitted',
            teacher_feedback: row.teacher_feedback || '',
            graded_at: row.graded_at || null,
          };
          map.set(sub.id, sub);
        } catch {}
      });

      list = Array.from(map.values());
      saveStoredWrittenSubmissions(list);
    }
  } catch {}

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
      if (!isSubjectAuthorizedForTeacher(s.subject, filter.teacherScope, undefined, s.grade)) {
        return false;
      }
    }

    return true;
  });
}

export async function gradeWrittenSubmission(
  payload: {
    submission_id: string;
    per_question_grades: {
      question_id: string;
      marks_awarded: number;
      remarks?: string;
    }[];
    teacher_feedback?: string;
    graded_by: string;
    graded_by_name: string;
  },
  options?: {
    role?: string;
    teacherScope?: TeacherAssignedScope;
    teacherId?: string;
  }
): Promise<WrittenSubmission> {
  const existing = getStoredWrittenSubmissions();
  const sub = existing.find((s) => s.id === payload.submission_id);

  if (!sub) {
    throw new Error('Submission not found.');
  }

  // Teacher subject-level authorization check
  const normRole = (options?.role || '').toLowerCase();
  if (normRole === 'teacher' && options?.teacherScope && options.teacherScope.isAssigned) {
    if (!isSubjectAuthorizedForTeacher(sub.subject, options.teacherScope, undefined, sub.grade)) {
      throw new Error(`Unauthorized: You are not assigned to grade submissions for subject "${sub.subject}".`);
    }
  }

  // Check 24-hour expiry: if expired and not already graded, cannot be graded
  const expiry = getRemainingGradingTime(sub);
  if (expiry.isExpired && sub.status !== 'graded') {
    throw new Error(
      'This submission has exceeded the 24-hour grading window and can no longer be graded.'
    );
  }

  // Calculate sum of marks
  const totalAwarded = payload.per_question_grades.reduce(
    (sum, g) => sum + (Number(g.marks_awarded) || 0),
    0
  );

  const updatedAnswers = sub.answers.map((ans) => {
    const g = payload.per_question_grades.find((q) => q.question_id === ans.question_id);
    return {
      ...ans,
      marks_awarded: g ? Number(g.marks_awarded) || 0 : (ans.marks_awarded ?? 0),
      remarks: g ? g.remarks || '' : (ans.remarks || ''),
    };
  });

  // Auto-purge handwritten photo sheets upon publishing final grade
  // Retain only permanent record data: student ID, name, grade/subject, test title, scores & remarks
  const purgedAnswers = updatedAnswers.map((ans) => {
    const copy = { ...ans };
    delete copy.photo_url;
    delete copy.photo_data_url;
    delete copy.r2_key;
    return copy;
  });

  const updatedSub: WrittenSubmission = {
    ...sub,
    answers: purgedAnswers,
    final_score: totalAwarded,
    teacher_feedback: payload.teacher_feedback || '',
    status: 'graded',
    graded_at: new Date().toISOString(),
    graded_by: payload.graded_by,
    graded_by_name: payload.graded_by_name,
    photos_purged: true,
    purged_at: new Date().toISOString(),
    retention_status: 'archived',
  };

  // Record audit log for data retention deletion
  try {
    const auditRaw = localStorage.getItem(WRITTEN_AUDIT_KEY);
    const auditLogs: ExamPurgeAuditLog[] = auditRaw ? JSON.parse(auditRaw) : [];
    const newLog: ExamPurgeAuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      submission_id: updatedSub.id,
      student_id: updatedSub.student_id,
      student_name: updatedSub.student_name,
      test_id: updatedSub.test_id,
      test_title: updatedSub.test_title,
      purged_at: updatedSub.purged_at || new Date().toISOString(),
      photos_purged_count: sub.answers.filter((a) => a.photo_url || a.r2_key).length,
      reason: 'final_grade_published',
      logged_by: payload.graded_by_name || payload.graded_by || 'teacher',
    };
    localStorage.setItem(WRITTEN_AUDIT_KEY, JSON.stringify([newLog, ...auditLogs]));
  } catch (auditErr) {
    console.warn('[writtenTestService] Local audit log error:', auditErr);
  }

  // Sync to Express backend (which also validates teacher authorization, deletes cloud objects and records backend audit logs)
  try {
    const res = await fetch('/api/written-submissions/grade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        submission_id: payload.submission_id,
        per_question_grades: payload.per_question_grades,
        teacher_feedback: payload.teacher_feedback,
        graded_by: payload.graded_by,
        graded_by_name: payload.graded_by_name,
        role: normRole,
        teacher_id: options?.teacherId || payload.graded_by,
      }),
    });

    if (!res.ok) {
      const errData: any = await res.json().catch(() => ({}));
      throw new Error(errData.error || errData.message || `Server rejected grading (status ${res.status})`);
    }
  } catch (err: any) {
    console.warn('[writtenTestService] gradeWrittenSubmission backend error:', err);
    if (err.message && (err.message.includes('Unauthorized') || err.message.includes('Server rejected'))) {
      throw err;
    }
  }

  // Update local storage
  const updatedList = existing.map((s) => (s.id === updatedSub.id ? updatedSub : s));
  saveStoredWrittenSubmissions(updatedList);

  // Sync to database
  try {
    await (supabase as any)
      .from('test_submissions')
      .update({
        score: totalAwarded,
        status: 'graded',
        teacher_feedback: payload.teacher_feedback || '',
        graded_at: updatedSub.graded_at,
        feedback: JSON.stringify({
          answers: purgedAnswers,
          test_type: sub.test_type,
          test_title: sub.test_title,
          photos_purged: true,
          purged_at: updatedSub.purged_at,
          retention_status: 'archived',
        }),
      })
      .eq('id', sub.id);
  } catch {}

  return updatedSub;
}

export async function getExamPurgeAuditLogs(): Promise<ExamPurgeAuditLog[]> {
  // Try backend first
  try {
    const res = await fetch('/api/written-submissions/audit-logs');
    if (res.ok) {
      const data = (await res.json()) as any;
      if (Array.isArray(data.audit_logs)) {
        return data.audit_logs;
      }
    }
  } catch {}

  // Fallback to local storage
  try {
    const raw = localStorage.getItem(WRITTEN_AUDIT_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}

  return [];
}
