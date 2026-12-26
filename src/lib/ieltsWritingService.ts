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

const STORAGE_KEY = 'scholario_ielts_writing_submissions';

export type IELTSLocalDraft = { id: string; text: string; seconds: number; };
const key = (studentId: string, promptId: string) => `scholario-ielts-draft-v2:${studentId}:${promptId}`;

export function readIELTSDraft(studentId: string, promptId: string): IELTSLocalDraft | null {
  try {
    const d = JSON.parse(localStorage.getItem(key(studentId, promptId)) || 'null');
    return d && typeof d.text === 'string' && typeof d.id === 'string' && Number.isFinite(d.seconds) ? d : null;
  } catch { return null; }
}
export function writeIELTSDraft(studentId: string, promptId: string, draft: IELTSLocalDraft) {
  try { localStorage.setItem(key(studentId, promptId), JSON.stringify(draft)); } catch { /* editor still retains content */ }
}
export function clearIELTSDraft(studentId: string, promptId: string, submittedId: string) {
  try {
    if (readIELTSDraft(studentId, promptId)?.id === submittedId) localStorage.removeItem(key(studentId, promptId));
  } catch { /* durable receipt is independent of local storage */ }
}

// Old versions displayed unverified local-only rows as if submitted. Preserve
// these for the owning student to recover, never present them to teachers.
export function getLegacyIELTSWriting(studentId: string): IELTSWritingSubmission[] {
  if (!studentId) return [];
  try {
    const rows = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(rows) ? rows.filter((s) => s?.student_id === studentId && typeof s.student_response === 'string') : [];
  } catch { return []; }
}

export async function submitIELTSWriting(payload: {
  id: string;
  student_id: string;
  prompt_id: string;
  prompt_title: string;
  prompt_category: string;
  prompt_text: string;
  student_response: string;
  student_stream: string;
  time_spent_seconds: number;
}): Promise<IELTSWritingSubmission> {
  if (!payload.id || !payload.student_id) throw new Error('Sign in before submitting your writing.');
  const {data,error} = await (supabase as any).rpc('submit_ielts_writing', {
    p_id: payload.id, p_prompt_id: payload.prompt_id, p_prompt_title: payload.prompt_title,
    p_prompt_category: payload.prompt_category, p_prompt_text: payload.prompt_text,
    p_student_response: payload.student_response, p_student_stream: payload.student_stream,
    p_time_spent_seconds: payload.time_spent_seconds,
  });
  if (error || !data || data.id !== payload.id || data.student_id !== payload.student_id ||
      data.prompt_id !== payload.prompt_id || data.student_response !== payload.student_response ||
      !['submitted','graded'].includes(data.status)) throw new Error(error?.message || 'Submission not confirmed. Your draft remains available; retry.');
  return data;
}

async function listVerifiedIELTSWriting(studentId?: string): Promise<IELTSWritingSubmission[]> {
  const results: IELTSWritingSubmission[]=[];
  for(let offset=0;;offset+=100) {
    let query=(supabase as any).from('ielts_writing_submissions').select('*');
    if(studentId)query=query.eq('student_id',studentId);
    const {data,error}=await query.order('submitted_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+99);
    if(error || !Array.isArray(data))throw new Error(error?.message || 'Writing history unavailable.');
    results.push(...data);
    if(data.length<100) return results;
  }
}
export async function getStudentIELTSWritingSubmissions(studentId: string): Promise<IELTSWritingSubmission[]> {
  if (!studentId) return [];
  return listVerifiedIELTSWriting(studentId);
}

export async function getAllIELTSWritingSubmissions(options?: {role?: string; teacherScope?: TeacherAssignedScope | null}): Promise<IELTSWritingSubmission[]> {
  const role = (options?.role || '').toLowerCase();
  if (role !== 'admin' && (role !== 'teacher' || !isSubjectAuthorizedForTeacher('IELTS Preparation',options?.teacherScope))) throw new Error('IELTS teacher access required.');
  return listVerifiedIELTSWriting();
}

export async function gradeIELTSWritingSubmission(
  submissionId: string, grading: {
    teacher_id?: string; teacher_name?: string; role?: string; teacherScope?: TeacherAssignedScope | null;
    overall_band: number; task_achievement_band: number; coherence_cohesion_band: number;
    lexical_resource_band: number; grammatical_accuracy_band: number; teacher_feedback: string;
  }
): Promise<IELTSWritingSubmission> {
  const role = (grading.role || '').toLowerCase();
  if (role !== 'admin' && (role !== 'teacher' || !isSubjectAuthorizedForTeacher('IELTS Preparation',grading.teacherScope))) throw new Error('IELTS teacher access required.');
  const {data,error} = await (supabase as any).rpc('grade_ielts_writing',{
    p_id: submissionId, p_task: grading.task_achievement_band, p_coherence: grading.coherence_cohesion_band,
    p_lexical: grading.lexical_resource_band,p_grammar:grading.grammatical_accuracy_band,p_feedback:grading.teacher_feedback,
  });
  if (error || !data || data.id !== submissionId || data.status !== 'graded' || data.teacher_id !== grading.teacher_id ||
      data.task_achievement_band !== grading.task_achievement_band || data.coherence_cohesion_band !== grading.coherence_cohesion_band ||
      data.lexical_resource_band !== grading.lexical_resource_band || data.grammatical_accuracy_band !== grading.grammatical_accuracy_band ||
      data.teacher_feedback !== grading.teacher_feedback) throw new Error(error?.message || 'Grade not confirmed. Retry without discarding feedback.');
  return data;
}
