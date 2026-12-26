/**
 * IELTS Writing Submissions & Manual Teacher Grading Service
 * Handles storing student essay/paragraph responses and provides teachers/admins with manual grading and feedback tools.
 */

import { supabase } from './supabase';
import { isSubjectAuthorizedForTeacher, type TeacherAssignedScope } from './db';

export interface IELTSWritingSubmission {
  id: string;
  student_id: string;
  student_name: string;
  student_email: string;
  student_grade: string;
  student_stream: string;
  prompt_id: string;
  prompt_title: string;
  prompt_category: string;
  prompt_text: string;
  student_response: string;
  word_count: number;
  time_spent_seconds: number;
  status: 'submitted' | 'graded';
  submitted_at: string;
  graded_at?: string;
  teacher_id?: string;
  teacher_name?: string;
  overall_band?: number; // 1.0 - 9.0
  task_achievement_band?: number; // 1.0 - 9.0
  coherence_cohesion_band?: number; // 1.0 - 9.0
  lexical_resource_band?: number; // 1.0 - 9.0
  grammatical_accuracy_band?: number; // 1.0 - 9.0
  teacher_feedback?: string;
}

/**
 * Student: Submits an IELTS writing response for teacher review
 */
export async function submitIELTSWriting(payload: {
  student_id: string;
  student_name: string;
  student_email?: string;
  student_grade?: string;
  student_stream?: string;
  prompt_id: string;
  prompt_title: string;
  prompt_category: string;
  prompt_text: string;
  student_response: string;
  word_count: number;
  time_spent_seconds: number;
}): Promise<IELTSWritingSubmission> {
  const newSubmission: IELTSWritingSubmission = {
    id: `ielts-sub-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    student_id: payload.student_id,
    student_name: payload.student_name,
    student_email: payload.student_email || '',
    student_grade: payload.student_grade || 'IELTS',
    student_stream: payload.student_stream || 'Academic',
    prompt_id: payload.prompt_id,
    prompt_title: payload.prompt_title,
    prompt_category: payload.prompt_category,
    prompt_text: payload.prompt_text,
    student_response: payload.student_response,
    word_count: payload.word_count,
    time_spent_seconds: payload.time_spent_seconds,
    status: 'submitted',
    submitted_at: new Date().toISOString(),
  };

  const { data, error } = await (supabase as any)
    .from('ielts_writing_submissions')
    .insert(newSubmission)
    .select()
    .single();
  if (error) throw error;
  if (!data?.id || data.student_id !== payload.student_id || data.prompt_id !== payload.prompt_id) throw new Error('Submission unconfirmed.');
  return data;
}

/**
 * Student: Fetches all IELTS writing submissions for a specific student
 */
export async function getStudentIELTSWritingSubmissions(studentId: string): Promise<IELTSWritingSubmission[]> {
  const { data, error } = await (supabase as any)
    .from('ielts_writing_submissions')
    .select('*')
    .eq('student_id', studentId)
    .order('submitted_at', { ascending: false });
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error('Writing history unavailable.');
  return data;
}

/**
 * Teacher/Admin: Fetches all IELTS writing submissions for review
 */
export async function getAllIELTSWritingSubmissions(options?: {
  role?: string;
  teacherScope?: TeacherAssignedScope | null;
}): Promise<IELTSWritingSubmission[]> {
  const normRole = (options?.role || '').toLowerCase();
  if (normRole === 'teacher' && options?.teacherScope && options.teacherScope.isAssigned) {
    const isAuth = isSubjectAuthorizedForTeacher('IELTS Preparation', options.teacherScope);
    if (!isAuth) {
      return [];
    }
  }

  const { data, error } = await (supabase as any)
    .from('ielts_writing_submissions')
    .select('*')
    .order('submitted_at', { ascending: false });
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error('Writing history unavailable.');
  return data;
}

/**
 * Teacher/Admin: Manually grades an IELTS writing submission
 */
export async function gradeIELTSWritingSubmission(
  submissionId: string,
  grading: {
    teacher_id?: string;
    teacher_name?: string;
    role?: string;
    teacherScope?: TeacherAssignedScope | null;
    overall_band: number;
    task_achievement_band: number;
    coherence_cohesion_band: number;
    lexical_resource_band: number;
    grammatical_accuracy_band: number;
    teacher_feedback: string;
  }
): Promise<IELTSWritingSubmission> {
  const normRole = (grading.role || '').toLowerCase();
  if (normRole === 'teacher' && grading.teacherScope && grading.teacherScope.isAssigned) {
    const isAuth = isSubjectAuthorizedForTeacher('IELTS Preparation', grading.teacherScope);
    if (!isAuth) {
      throw new Error('Unauthorized: Subject "IELTS Preparation" is not assigned to your teacher profile.');
    }
  }

  const patch = {
    status: 'graded' as const,
    graded_at: new Date().toISOString(),
    teacher_id: grading.teacher_id || 'Teacher',
    teacher_name: grading.teacher_name || 'Assigned Evaluator',
    overall_band: grading.overall_band,
    task_achievement_band: grading.task_achievement_band,
    coherence_cohesion_band: grading.coherence_cohesion_band,
    lexical_resource_band: grading.lexical_resource_band,
    grammatical_accuracy_band: grading.grammatical_accuracy_band,
    teacher_feedback: grading.teacher_feedback,
  };

  const { data, error } = await (supabase as any)
    .from('ielts_writing_submissions')
    .update(patch)
    .eq('id', submissionId)
    .select()
    .single();
  if (error) throw error;
  if (data?.id !== submissionId || data.status !== 'graded') throw new Error('Grade unconfirmed.');
  return data;
}
