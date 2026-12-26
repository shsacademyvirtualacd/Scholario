import { readCompleteDirectory } from './adminDirectory';
import { resolveVerifiedPaymentDestination,checkoutWhatsAppNumber,parseWholeRupee } from './checkoutPresentation';
import { noteDownloadName } from './noteDownloadName';
import { captureSubmissionReview, submissionFileReviewKey, submissionFileReviewQuery, type SubmissionReview } from './submissionReview';
// ─────────────────────────────────────────────────────────────────────────────
// Central Data Service
// All Supabase reads/writes go through functions in this file.
// Pages import from here — they never call supabase.from() directly.
// Real mode only — mock mode has been removed.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from './supabase';
import { pageCache } from './pageCache';
import { getPKTNow } from './scheduleUtils';
import { BOARDS, getGradesForBoard, getBoardDef, formatGradeDisplay, normalizeBoardKey, normalizeGradeKey, BoardId } from './taxonomy';
import { normalizeStream } from './streamUtils';
// getSubjectsForStream is defined below, reading from cachedTaxonomy — no longer imported from taxonomy.ts.
import type {
  Profile, Teacher, ClassOffering, ClassSlot, ClassSessionLink,
  Enrollment, Attendance, AttendanceStatus, Note, RosterEntry,
  BoardEntry, ClassEntry, StreamEntry, SubjectEntry, Announcement,
  TeacherAttendanceRating, TeacherAttendanceRatingVote,
  TestPaper, TestSubmission, NoteFileType,
  SiteAnnouncement, SiteAnnouncementType,
} from '../types';
import { triggerLiveSession, endLiveSession } from './liveSessionService';
export * from './liveSessionService';
export * from './avatarService';
export * from './chatService';
export * from './subjectEnrollmentService';
import {
  getStudentSubjectPlan,
  getStudentSubjectPlanSync,
  getAllStudentSubjectPlans,
  saveStudentSubjectPlan,
  getSubjectPricingSettings,
  calculateSubjectEnrollmentFee
} from './subjectEnrollmentService';

// ── tiny helper ───────────────────────────────────────────────────────────────
function throwOnError<T>(data: T | null, error: unknown, ctx: string): T {
  if (error) throw new Error(`[db:${ctx}] ${(error as any).message}`);
  if (data === null) throw new Error(`[db:${ctx}] No data returned`);
  return data;
}

function mapOffering(off: any): any {
  if (!off) return off;
  const rawSubjName = off.subject?.name || (typeof off.subject === 'string' ? off.subject : null) || off.subject_name || 'Subject';
  const classNameLower = String(off.class?.name || off.class_name || '').toLowerCase();
  let inferredBoard = '';
  if (classNameLower.includes('punjab')) inferredBoard = 'punjab';
  else if (classNameLower.includes('sindh')) inferredBoard = 'sindh';
  else if (classNameLower.includes('ielts')) inferredBoard = 'ielts';
  else if (classNameLower.includes('kpk')) inferredBoard = 'kpk';
  else if (classNameLower.includes('balochistan') || classNameLower.includes('quetta')) inferredBoard = 'balochistan';
  else if (classNameLower.includes('olevel') || classNameLower.includes('o level')) inferredBoard = 'olevel';
  else if (classNameLower.includes('alevel') || classNameLower.includes('a level')) inferredBoard = 'alevel';
  else if (classNameLower.includes('fbise') || classNameLower.includes('federal')) inferredBoard = 'fbise';

  const rawBoard = off.class?.board_id || off.class?.board?.id || off.class?.board?.code || off.board_id || off.board || inferredBoard || '';
  const boardId = String(rawBoard).toLowerCase();
  const matchedBoard = BOARDS.find((b) => b.id === boardId);
  const boardName = off.class?.board?.name || matchedBoard?.name || (rawBoard ? String(rawBoard).toUpperCase() : '');
  
  // Unify subject name for IELTS teacher assignment offerings
  const isIelts = boardId === 'ielts' || String(off.class?.grade || off.grade || '').toLowerCase() === 'ielts' || rawSubjName.toLowerCase().includes('ielts');
  const subjName = isIelts ? 'IELTS Preparation' : rawSubjName;

  return {
    ...off,
    board: boardId,
    board_id: boardId,
    board_name: boardName,
    grade: isIelts ? 'IELTS' : (off.class?.grade || off.grade || '10'),
    stream_id: off.stream_id || off.stream?.id || null,
    stream: typeof off.stream === 'string' ? off.stream : (off.stream?.name || off.stream_name || null),
    subject_name: subjName,
    subject: subjName,
    subject_obj: typeof off.subject === 'object' && off.subject !== null ? off.subject : null,
    teacher: off.teacher
  };
}

// =============================================================================
// PROFILES
// =============================================================================

/** Fetch a single profile by its Supabase auth UID */
export async function getProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*, class:classes(*, board:boards(*)), stream_obj:streams(*)')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** Admin: get all student profiles */
export async function getAllStudents(): Promise<Profile[]> {
 const rows=await readCompleteDirectory<Profile>((from,to)=>supabase.from('profiles')
   .select('*, class:classes(*, board:boards(*)), stream_obj:streams(*)',{count:'exact'})
   .eq('role','student').order('id').range(from,to));
 return rows.sort((a,b)=>a.full_name.localeCompare(b.full_name));
}

/** Admin: insert a new student profile */
export async function insertStudent(payload: {
  full_name: string;
  phone: string | null;
  stream: string | null;
  board_id?: string | null;
  class_id?: string | null;
  stream_id?: string | null;
}): Promise<Profile> {
  const { data, error } = await (supabase as any)
    .from('profiles')
    .insert({ role: 'student', ...payload })
    .select()
    .single();
  return throwOnError(data, error, 'insertStudent') as Profile;
}

/** Admin: update an existing student profile */
export async function updateStudent(
  id: string,
  payload: Partial<Pick<Profile, 'full_name' | 'phone' | 'stream' | 'board_id' | 'class_id' | 'stream_id'>>
): Promise<Profile> {
  const { data, error } = await (supabase as any)
    .from('profiles')
    .update(payload)
    .eq('id', id)
    .select()
    .single();
  return throwOnError(data, error, 'updateStudent') as Profile;
}

/** Admin: delete a student profile (also cascades via DB FK) */
export async function deleteStudent(id: string): Promise<void> {
  const { error } = await (supabase as any).from('profiles').delete().eq('id', id);
  if (error) throw error;
}

/** Update any profile details */
export async function updateProfile(
  id: string,
  payload: Partial<Pick<Profile, 'full_name' | 'phone' | 'stream' | 'board_id' | 'class_id' | 'stream_id' | 'onboarding_complete' | 'is_online' | 'last_seen' | 'show_online_status'>>
): Promise<Profile> {
  const { data, error } = await (supabase as any)
    .from('profiles')
    .update(payload)
    .eq('id', id)
    .select()
    .single();
  return throwOnError(data, error, 'updateProfile') as Profile;
}

/**
 * Student onboarding: save grade + board + stream, then create enrollments
 * for all class_offerings that match that grade+board combo.
 * Also initialises the student's fee_status row if it doesn't exist.
 *
 * This calls a SECURITY DEFINER RPC on the database to bypass RLS.
 * Without the RPC, RLS blocks new students from reading class_offerings
 * (since they have no enrollments yet) and from writing to enrollments
 * (admin-only write policy), creating a deadlock.
 */
export async function completeStudentOnboarding(
  studentId: string,
  boardId: string,
  classId: string,
  streamId: string | null,
  _selectedSubjectIds: string[],
  fullName?: string,
  selectedSubjects?: string[],
  planType?: 'custom' | 'all'
): Promise<void> {
  const isUUID = (str?: string | null) => !!str && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str);

  // Save student subject plan to persistent store and local cache
  const isCambridge = boardId === 'alevel' || boardId === 'olevel';
  const effectivePlanType = isCambridge ? 'custom' : (planType || 'all');
  if (Array.isArray(selectedSubjects) && selectedSubjects.length > 0) {
    await saveStudentSubjectPlan(studentId, selectedSubjects, effectivePlanType);
  } else if (effectivePlanType === 'all') {
    await saveStudentSubjectPlan(studentId, [], 'all');
  }
  
  if (isUUID(classId) && (isUUID(boardId) || BOARDS.some((b) => b.id === boardId))) {
    const { error } = await (supabase as any).rpc('complete_student_onboarding', {
      p_student_id: studentId,
      p_board_id: boardId,
      p_class_id: classId,
      p_stream_id: isUUID(streamId) ? streamId : null,
      p_full_name: fullName || 'Student',
    });

    if (error) {
      console.warn('[db:completeStudentOnboarding] RPC returned error, attempting direct profile update:', error.message);
    }
  }

  // Fallback direct profile & fee_status upsert to ensure onboarding succeeds even if board/class ID is synthetic or RPC fails
  const updatePayload: any = {
    full_name: fullName || 'Student',
    board_id: boardId,
    role: 'student',
  };
  if (isUUID(classId)) updatePayload.class_id = classId;
  if (isUUID(streamId)) updatePayload.stream_id = streamId;

  if (Array.isArray(selectedSubjects) && selectedSubjects.length > 0 && effectivePlanType === 'custom') {
    updatePayload.subjects = selectedSubjects;
    updatePayload.plan_type = 'custom';
  } else {
    updatePayload.plan_type = effectivePlanType;
  }

  const { error: profErr } = await (supabase as any)
    .from('profiles')
    .update(updatePayload)
    .eq('id', studentId);
  
  if (profErr) {
    console.warn('[db:completeStudentOnboarding] direct profile update warning:', profErr);
  }

  // If custom subjects are specified, synchronize enrollments to only those matching subjects
  if (isUUID(classId) && Array.isArray(selectedSubjects) && selectedSubjects.length > 0 && effectivePlanType === 'custom') {
    try {
      const { data: offerings } = await (supabase as any)
        .from('class_offerings')
        .select('id, subject:subjects(name), subject_name')
        .eq('class_id', classId);

      if (offerings && offerings.length > 0) {
        const allowedSubs = new Set(selectedSubjects.map((s) => s.toLowerCase().trim()));
        const targetOfferingIds = offerings
          .filter((off: any) => {
            const name = (off.subject?.name || off.subject_name || '').toLowerCase().trim();
            return allowedSubs.has(name);
          })
          .map((off: any) => off.id);

        if (targetOfferingIds.length > 0) {
          await (supabase as any)
            .from('enrollments')
            .delete()
            .eq('student_id', studentId);

          const inserts = targetOfferingIds.map((offId: string) => ({
            student_id: studentId,
            offering_id: offId,
            total_classes: 0,
            enrolled_at: new Date().toISOString(),
          }));
          await (supabase as any).from('enrollments').insert(inserts);
        }
      }
    } catch (enrErr) {
      console.warn('[db:completeStudentOnboarding] Custom offering enrollment sync warning:', enrErr);
    }
  }

  const {error:feeError}=await (supabase as any).from('fee_statuses').upsert({
    student_id:studentId,status:'unpaid',updated_at:new Date().toISOString()
  },{onConflict:'student_id',ignoreDuplicates:true});
  if(feeError) throw feeError;

}

// =============================================================================
// TEACHERS
// =============================================================================

/** Admin + Teacher: get all teachers */
export async function getAllTeachers(): Promise<Teacher[]> {
  const { data, error } = await supabase
    .from('teachers')
    .select('*')
    .order('full_name');
  return throwOnError(data, error, 'getAllTeachers');
}

/** Admin: insert a new teacher record */
export async function insertTeacher(payload: Omit<Teacher, 'id' | 'created_at' | 'avatar_url'>): Promise<Teacher> {
  const { data, error } = await (supabase as any)
    .from('teachers')
    .insert({ avatar_url: null, ...payload })
    .select()
    .single();
  return throwOnError(data, error, 'insertTeacher') as Teacher;
}

/** Reversible directory-only action; never deletes an account or past work. */
export async function setTeacherDirectoryArchive(teacherId:string,archive:boolean):Promise<string|null> {
  const {data,error}=await (supabase as any).rpc('set_teacher_directory_archive',{p_teacher_id:teacherId,p_archive:archive});
  if(error) throw new Error(error.message || 'Teacher directory action unavailable.');
  if(data?.saved!==true || data.teacher_id!==teacherId || Boolean(data.archived_at)!==archive) throw new Error('Teacher directory change not confirmed.');
  return data.archived_at || null;
}

/** Admin: update an existing teacher record */
export async function updateTeacher(
  id: string,
  payload: Partial<Omit<Teacher, 'id' | 'created_at' | 'avatar_url'>>
): Promise<Teacher> {
  const { data, error } = await (supabase as any)
    .from('teachers')
    .update(payload)
    .eq('id', id)
    .select()
    .single();
  return throwOnError(data, error, 'updateTeacher') as Teacher;
}

// =============================================================================
// CLASS OFFERINGS
// =============================================================================

/** All roles: get all class offerings (joined with teacher) */
export async function getAllOfferings(): Promise<ClassOffering[]> {
  const { data, error } = await supabase
    .from('class_offerings')
    .select('*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*)');
  const rows = throwOnError(data, error, 'getAllOfferings');
  return rows.map(mapOffering).sort((a: any, b: any) => (a.subject_name || a.subject?.name || '').localeCompare(b.subject_name || b.subject?.name || ''));
}

/** Helper to resolve all possible IDs for a teacher (UUID, teacher row ID, roster ID) */
async function resolveTeacherCandidateIds(teacherId: string): Promise<{ ids: Set<string>; rosterClassIds: Set<string> }> {
  const ids = new Set<string>([teacherId]);
  const rosterClassIds = new Set<string>();

  try {
    const [teacherRes, rosterRes] = await Promise.all([
      (async () => {
        const res = await (supabase as any)
          .from('teachers')
          .select('id, user_id, email');
        if (!res?.error) return res;
        return (supabase as any)
          .from('teachers')
          .select('id, email');
      })(),
      (supabase as any)
        .from('roster')
        .select('id, profile_id, email, class_ids, role')
        .eq('role', 'teacher'),
    ]);

    const matchedEmails = new Set<string>();
    if (rosterRes?.data && Array.isArray(rosterRes.data)) {
      rosterRes.data.forEach((r: any) => {
        if (r.id === teacherId || r.profile_id === teacherId) {
          if (r.id) ids.add(r.id);
          if (r.profile_id) ids.add(r.profile_id);
          if (r.email) matchedEmails.add(String(r.email).trim().toLowerCase());
          if (Array.isArray(r.class_ids)) {
            r.class_ids.forEach((cid: string) => rosterClassIds.add(cid));
          }
        }
      });
    }

    if (teacherRes?.data && Array.isArray(teacherRes.data)) {
      teacherRes.data.forEach((t: any) => {
        const emailNorm = t.email ? String(t.email).trim().toLowerCase() : '';
        if (
          t.id === teacherId ||
          t.user_id === teacherId ||
          (emailNorm && matchedEmails.has(emailNorm))
        ) {
          if (t.id) ids.add(t.id);
          if (t.user_id) ids.add(t.user_id);
        }
      });
    }
  } catch (err) {
    console.warn('[resolveTeacherCandidateIds] error:', err);
  }

  return { ids, rosterClassIds };
}

/** Teacher: get only offerings assigned to this teacher */
export async function getOfferingsForTeacher(teacherId?: string): Promise<ClassOffering[]> {
  if (!teacherId) {
    const all = await getAllOfferings();
    return all;
  }

  try {
    const [{ ids, rosterClassIds }, allOfferings] = await Promise.all([
      resolveTeacherCandidateIds(teacherId),
      getAllOfferings(),
    ]);

    const filtered = allOfferings.filter((o: any) => {
      const offTeacherId = o.teacher_id || o.teacher?.id;
      const isDirectMatch = offTeacherId && ids.has(offTeacherId);
      const isRosterMatch = rosterClassIds.has(o.id);
      return isDirectMatch || isRosterMatch;
    });

    return filtered.sort((a: any, b: any) => (a.subject_name || a.subject?.name || '').localeCompare(b.subject_name || b.subject?.name || ''));
  } catch (err) {
    console.warn('[getOfferingsForTeacher] fallback query:', err);
    let query = supabase
      .from('class_offerings')
      .select('*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*)');
    if (teacherId) {
      query = query.eq('teacher_id', teacherId);
    }
    const { data, error } = await query;
    const rows = throwOnError(data, error, 'getOfferingsForTeacher');
    return rows.map(mapOffering).sort((a: any, b: any) => (a.subject_name || a.subject?.name || '').localeCompare(b.subject_name || b.subject?.name || ''));
  }
}

/** Student: get offerings the student is enrolled in */
export async function getOfferingsForStudent(studentId: string): Promise<ClassOffering[]> {
  const { data, error } = await supabase
    .from('enrollments')
    .select('total_classes,offering:class_offerings(*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*))')
    .eq('student_id', studentId);
  const rows = throwOnError(data, error, 'getOfferingsForStudent');
  let offerings = rows.filter((r:any)=>r.offering).map((r:any)=>({...mapOffering(r.offering),total_classes:r.total_classes}));

  const {data: profile,error: planError}=await (supabase as any).from('profiles').select('plan_type,subjects').eq('id',studentId).single();
  if(planError || !profile) throw planError || new Error('Student subject plan unavailable.');
  if(profile.plan_type==='custom' && Array.isArray(profile.subjects) && profile.subjects.length>0) {
    const allowed=new Set(profile.subjects.map((value:string)=>value.toLowerCase().trim()));
    offerings=offerings.filter((o:any)=>allowed.has(String(o.subject_name || o.subject?.name || '').toLowerCase().trim()));
  }

  return offerings;
}

/** Admin: assign/update teacher on a class offering */
export async function updateOfferingTeacher(offeringId: string, teacherId: string | null): Promise<void> {
  const { error } = await (supabase as any)
    .from('class_offerings')
    .update({ teacher_id: teacherId })
    .eq('id', offeringId);
  if (error) throw error;
}

// =============================================================================
// CLASS SLOTS (schedule)
// =============================================================================

/** All roles: get all class slots, with offering + teacher joined */
export async function getAllSlots(): Promise<ClassSlot[]> {
  const { data, error } = await supabase
    .from('class_slots')
    .select('*, offering:class_offerings(*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*))')
    .order('day_of_week')
    .order('start_time');
  const rows = throwOnError(data, error, 'getAllSlots');
  return rows
    .filter((r: any) => r.is_deleted !== true)
    .map((r: any) => ({
      ...r,
      start_time: r.start_time || '16:00:00',
      end_time: r.end_time || '17:00:00',
      day_of_week: r.day_of_week ?? 0,
      offering: mapOffering(r.offering),
    }));
}

/** Teacher: get slots for this teacher's assigned offerings */
export async function getSlotsForTeacher(teacherId?: string): Promise<ClassSlot[]> {
  if (!teacherId) {
    return getAllSlots();
  }
  try {
    const teacherOfferings = await getOfferingsForTeacher(teacherId);
    const offeringIds = new Set(teacherOfferings.map((o) => o.id));
    if (offeringIds.size === 0) return [];
    const allSlots = await getAllSlots();
    return allSlots.filter((s) => s.offering_id && offeringIds.has(s.offering_id));
  } catch (err) {
    console.warn('[getSlotsForTeacher] fallback query:', err);
    let query = supabase
      .from('class_slots')
      .select('*, offering:class_offerings!inner(*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*))')
      .order('day_of_week')
      .order('start_time');
    if (teacherId) {
      query = query.eq('offering.teacher_id', teacherId);
    }
    const { data, error } = await query;
    const rows = throwOnError(data, error, 'getSlotsForTeacher');
    return rows
      .filter((r: any) => r.is_deleted !== true)
      .map((r: any) => ({
        ...r,
        start_time: r.start_time || '16:00:00',
        end_time: r.end_time || '17:00:00',
        day_of_week: r.day_of_week ?? 0,
        offering: mapOffering(r.offering),
      }));
  }
}

/** Student: get slots for this student's enrolled offerings */
export async function getSlotsForStudent(studentId: string): Promise<ClassSlot[]> {
  const enrolledOfferings = await getOfferingsForStudent(studentId);
  const ids = enrolledOfferings.map(o => o.id);

  const [profRes, classRes, streamRes] = await Promise.all([
    (supabase as any).from('profiles').select('class_id, stream, stream_id, class:classes(*, board:boards(*)), stream_obj:streams(*)').eq('id', studentId).maybeSingle(),
    (supabase as any).from('classes').select('*'),
    (supabase as any).from('streams').select('*'),
  ]);
  const profData = profRes.data;
  const allClasses = classRes.data || [];
  const allStreams = streamRes.data || [];

  const classId: string | null = profData?.class_id || enrolledOfferings[0]?.class?.id || null;
  const studentGrade = String(profData?.class?.grade || allClasses.find((c: any) => c.id === classId)?.grade || enrolledOfferings[0]?.class?.grade || (enrolledOfferings[0] as any)?.grade || '10');
  const studentStreamId = profData?.stream_id || profData?.stream_obj?.id || null;
  const studentStreamName = typeof profData?.stream === 'string' && profData.stream ? profData.stream : (profData?.stream_obj?.name || allStreams.find((s: any) => s.id === studentStreamId)?.name || (enrolledOfferings[0] as any)?.stream || '');

  // Live class_slots has BOTH offering_id and class_id columns
  let query = supabase
    .from('class_slots')
    .select('*, offering:class_offerings(*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*))');

  const orFilters: string[] = [];
  if (ids.length > 0) {
    orFilters.push(`offering_id.in.(${ids.join(',')})`);
  }
  if (classId) {
    orFilters.push(`class_id.eq.${classId}`);
  }
  if (orFilters.length === 0) {
    return [];
  }

  const { data, error } = await query
    .or(orFilters.join(','))
    .order('day_of_week')
    .order('start_time');

  const rawRows = throwOnError(data, error, 'getSlotsForStudent');
  const allRows = rawRows
    .filter((r: any) => r.is_deleted !== true)
    .map((r: any) => ({
      ...r,
      start_time: r.start_time || '16:00:00',
      end_time: r.end_time || '17:00:00',
      day_of_week: r.day_of_week ?? 0,
      offering: r.offering ? mapOffering(r.offering) : undefined,
    }));

  const streamSubjects = getSubjectsForStream(studentGrade, studentStreamName) || [];

  const normalizeGradeKey = (val: unknown): string =>
    String(val ?? '')
      .trim()
      .toLowerCase()
      .replace(/^grade\s+/, '')
      .replace(/(st|nd|rd|th)$/, '');

  const normalizedStudentGrade = normalizeGradeKey(studentGrade);

  const filtered = allRows.filter((r: any) => {
    // 1. If exact offering ID is enrolled, include slot
    if (r.offering_id && ids.includes(r.offering_id)) return true;

    // Determine target class and grade for this slot
    const slotClassId = r.class_id || r.offering?.class_id || r.offering?.class?.id || null;
    const slotGrade = r.offering?.grade || allClasses.find((c: any) => c.id === slotClassId)?.grade || '';
    const normalizedSlotGrade = normalizeGradeKey(slotGrade);

    // 2. Grade & Class check (handles "9th" vs "Grade 9" vs "9")
    const gradeMatches = Boolean(normalizedStudentGrade && normalizedSlotGrade && normalizedStudentGrade === normalizedSlotGrade);
    const classMatches = Boolean(classId && slotClassId && classId === slotClassId);
    if (!gradeMatches && !classMatches) return false;

    // 3. Determine stream alignment exactly like ScheduleManagerPage does
    const slotStreamId = r.stream_id || r.offering?.stream_id || null;

    if (slotStreamId && slotStreamId !== 'all') {
      if (studentStreamId && slotStreamId === studentStreamId) return true;
      const slotStreamObj = allStreams.find((s: any) => s.id === slotStreamId);
      if (slotStreamObj && slotStreamObj.name && studentStreamName) {
        if (slotStreamObj.name.toLowerCase() === studentStreamName.toLowerCase()) return true;
      }
      return false;
    }

    if (r.offering_id && r.offering) {
      const offeringSubject = r.offering.subject_name || r.offering.subject?.name || '';
      if (studentStreamName && studentStreamName !== 'General Stream' && streamSubjects.length > 0) {
        return streamSubjects.includes(offeringSubject);
      }
      return true;
    }

    return !slotStreamId || slotStreamId === studentStreamId;
  });

  // 4. Custom subject plan access control: strictly restrict schedule to enrolled subjects
  try {
    let customSubjects: string[] | null = null;
    if (profData?.plan_type === 'custom' && Array.isArray(profData?.subjects) && profData.subjects.length > 0) {
      customSubjects = profData.subjects;
    } else if (typeof window !== 'undefined') {
      const cachedPlans = localStorage.getItem('scholario_student_subject_plans');
      const plan = cachedPlans ? JSON.parse(cachedPlans)[studentId] : null;
      if (plan?.plan_type === 'custom' && Array.isArray(plan.subjects) && plan.subjects.length > 0) {
        customSubjects = plan.subjects;
      }
    }
    if (customSubjects && customSubjects.length > 0) {
      const allowedSubs = new Set(customSubjects.map((s: string) => s.toLowerCase().trim()));
      return filtered.filter((r: any) => {
        const subName = (r.offering?.subject_name || r.offering?.subject?.name || r.subject || r.custom_title || '').toLowerCase().trim();
        return Array.from(allowedSubs).some((allowed) => subName.includes(allowed) || allowed.includes(subName));
      });
    }
  } catch {
    // ignore
  }

  return filtered;
}

const CLASS_SLOT_CORE_COLUMNS = [
  'id',
  'offering_id',
  'custom_title',
  'class_id',
  'stream_id',
  'day_of_week',
  'start_time',
  'end_time',
  'room_or_link',
  'is_cancelled',
] as const;

const CLASS_SLOT_OPTIONAL_COLUMNS = [
  'link_updated_by',
  'link_updated_at',
  'link_updated_by_role',
  'substitute_teacher_id',
  'substitute_teacher_name',
] as const;

function sanitizeClassSlotPayload(raw: any, includeOptional = true): Record<string, any> {
  const allowed = includeOptional
    ? [...CLASS_SLOT_CORE_COLUMNS, ...CLASS_SLOT_OPTIONAL_COLUMNS]
    : [...CLASS_SLOT_CORE_COLUMNS];
  const clean: Record<string, any> = {};
  for (const key of allowed) {
    if (key in raw && raw[key] !== undefined) {
      if (key === 'id' && !raw[key]) continue;
      if ((key === 'offering_id' || key === 'class_id' || key === 'stream_id') && (raw[key] === '' || raw[key] === 'all')) {
        clean[key] = null;
      } else {
        clean[key] = raw[key];
      }
    }
  }
  return clean;
}

/** Admin: upsert a class slot */
export async function upsertSlot(
  slot: Partial<ClassSlot> & {
    offering_id?: string | null;
    custom_title?: string | null;
    class_id?: string | null;
    stream_id?: string | null;
    allowClash?: boolean;
  },
  _options?: { allowClash?: boolean }
): Promise<ClassSlot> {
  const cleanFull = sanitizeClassSlotPayload(slot, true);
  let res: { data: any; error: any };

  if (cleanFull.id && Object.keys(cleanFull).length <= 3) {
    const { id, ...updateFields } = cleanFull;
    res = await (supabase as any)
      .from('class_slots')
      .update(updateFields)
      .eq('id', id)
      .select();
    if (res.error && isMissingColumnError(res.error)) {
      const { id: coreId, ...coreUpdate } = sanitizeClassSlotPayload(slot, false);
      res = await (supabase as any)
        .from('class_slots')
        .update(coreUpdate)
        .eq('id', coreId)
        .select();
    }
  } else {
    res = await (supabase as any)
      .from('class_slots')
      .upsert(cleanFull)
      .select();
    if (res.error && isMissingColumnError(res.error)) {
      res = await (supabase as any)
        .from('class_slots')
        .upsert(sanitizeClassSlotPayload(slot, false))
        .select();
    }
  }

  if (res.error) throw res.error;
  const rows = Array.isArray(res.data) ? res.data : res.data ? [res.data] : [];
  if (rows.length === 0) {
    throw new Error('Class slot was not saved. You may not have permission (check Supabase RLS policies for class_slots).');
  }
  return rows[0] as ClassSlot;
}

/** Admin: batch upsert multiple class slots in a single operation */
export async function upsertSlots(
  slots: Array<
    Partial<ClassSlot> & {
      offering_id?: string | null;
      custom_title?: string | null;
      class_id?: string | null;
      stream_id?: string | null;
      allowClash?: boolean;
    }
  >,
  _options?: { allowClash?: boolean }
): Promise<ClassSlot[]> {
  if (!slots.length) return [];
  const cleanFull = slots.map((s) => sanitizeClassSlotPayload(s, true));
  let { data, error } = await (supabase as any)
    .from('class_slots')
    .upsert(cleanFull)
    .select();

  if (error && isMissingColumnError(error)) {
    const cleanCore = slots.map((s) => sanitizeClassSlotPayload(s, false));
    const fallback = await (supabase as any)
      .from('class_slots')
      .upsert(cleanCore)
      .select();
    data = fallback.data;
    error = fallback.error;
  }

  if (error) throw error;
  const rows = Array.isArray(data) ? data : data ? [data] : [];
  if (rows.length === 0) {
    throw new Error('No class slots were saved. Check your admin permissions and Supabase RLS policies for class_slots.');
  }
  return rows as ClassSlot[];
}

/** Admin: delete a slot */
export async function deleteSlot(slotId: string): Promise<void> {
  const { data, error } = await (supabase as any)
    .from('class_slots')
    .delete()
    .eq('id', slotId)
    .select('id');
  if (error) throw error;
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('Class slot could not be deleted. Check admin permissions / Supabase DELETE RLS policy on class_slots.');
  }
}

/** Admin: delete multiple class slots in bulk */
export async function deleteSlots(slotIds: string[]): Promise<void> {
  if (slotIds.length === 0) return;
  const { data, error } = await (supabase as any)
    .from('class_slots')
    .delete()
    .in('id', slotIds)
    .select('id');
  if (error) throw error;
  const removed=new Set((data??[]).map((r:any)=>r.id));
  const missing=slotIds.filter(id=>!removed.has(id));
  if(missing.length) throw Error('Removed '+removed.size+' of '+slotIds.length+' slots. Unconfirmed IDs: '+missing.join(', '));
}

// =============================================================================
// CLASS SESSION LINKS (instance-specific Zoom/Meet links)
// =============================================================================

/** Get all session links for a specific calendar date (YYYY-MM-DD) */
export async function getSessionLinksForDate(sessionDate: string): Promise<ClassSessionLink[]> {
  try {
    const { data, error } = await (supabase as any)
      .from('class_session_links')
      .select('*, slot:class_slots(*, offering:class_offerings(*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*)))')
      .eq('session_date', sessionDate);
    if (error) {
      console.warn('[db:getSessionLinksForDate] warning:', error.message);
      return [];
    }
    return (data || []) as ClassSessionLink[];
  } catch (err) {
    console.warn('[db:getSessionLinksForDate] catch error:', err);
    return [];
  }
}

/** Get session links for multiple dates (e.g. today + upcoming days) */
export async function getSessionLinksForDates(sessionDates: string[]): Promise<ClassSessionLink[]> {
  if (!sessionDates || sessionDates.length === 0) return [];
  try {
    const { data, error } = await (supabase as any)
      .from('class_session_links')
      .select('*, slot:class_slots(*, offering:class_offerings(*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*)))')
      .in('session_date', sessionDates);
    if (error) {
      throw error;
    }
    return (data || []) as ClassSessionLink[];
  } catch (err) {
    throw err;
  }
}

/** Get a specific session link for a given slot and date, with offeringId and live_sessions fallback */
export async function getSessionLink(
  slotId: string, 
  sessionDate: string,
  offeringId?: string | null
): Promise<ClassSessionLink | null> {
  try {
    // 1. Direct query on class_session_links by slot_id + session_date (live columns: link_url, created_by)
    const { data, error } = await (supabase as any)
      .from('class_session_links')
      .select('*')
      .eq('slot_id', slotId)
      .eq('session_date', sessionDate)
      .limit(1)
      .maybeSingle();

    if (error) {
      console.warn('[db:getSessionLink] slot query error:', error.message);
    }

    if (data?.link_url && data.link_url.trim().length > 0) {
      return data as ClassSessionLink;
    }

    // 2. Query by offering_id on class_session_links if available
    if (offeringId) {
      const { data: offData } = await (supabase as any)
        .from('class_session_links')
        .select('*')
        .eq('offering_id', offeringId)
        .eq('session_date', sessionDate)
        .limit(1)
        .maybeSingle();

      if (offData?.link_url && offData.link_url.trim().length > 0) {
        return offData as ClassSessionLink;
      }
    }

    // 3. Check live_sessions table for active link
    try {
      let liveQuery = (supabase as any)
        .from('live_sessions')
        .select('*')
        .eq('session_date', sessionDate);

      if (offeringId) {
        liveQuery = liveQuery.or(`slot_id.eq.${slotId},offering_id.eq.${offeringId},session_key.eq.${slotId}_${sessionDate}`);
      } else {
        liveQuery = liveQuery.or(`slot_id.eq.${slotId},session_key.eq.${slotId}_${sessionDate}`);
      }

      const { data: liveData } = await liveQuery.maybeSingle();
      if (liveData?.class_link && liveData.class_link.trim().length > 0) {
        return {
          id: liveData.id || `live_${slotId}`,
          slot_id: slotId,
          offering_id: offeringId || liveData.offering_id,
          session_date: sessionDate,
          link_url: liveData.class_link.trim(),
          created_at: liveData.created_at || new Date().toISOString(),
          updated_at: liveData.updated_at || new Date().toISOString(),
        } as ClassSessionLink;
      }
    } catch (liveErr) {
      console.warn('[db:getSessionLink] live_sessions check warning:', liveErr);
    }

    return (data as ClassSessionLink) || null;
  } catch (err) {
    console.warn('[db:getSessionLink] catch error:', err);
    return null;
  }
}

/** Get session links for multiple slots on a given date in a single query */
export async function getSessionLinksForSlots(
  slotIds: string[],
  sessionDate: string
): Promise<Record<string, ClassSessionLink>> {
  if (!slotIds || slotIds.length === 0) return {};
  try {
    const { data, error } = await (supabase as any)
      .from('class_session_links')
      .select('*')
      .in('slot_id', slotIds)
      .eq('session_date', sessionDate);
    if (error) {
      console.warn('[db:getSessionLinksForSlots] warning:', error.message);
      return {};
    }
    const map: Record<string, ClassSessionLink> = {};
    (data || []).forEach((row: ClassSessionLink) => {
      map[row.slot_id] = row;
    });
    return map;
  } catch (err) {
    console.warn('[db:getSessionLinksForSlots] catch error:', err);
    return {};
  }
}

const isUuidValue = (val?: string | null): val is string =>
  Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim()));

const isMissingColumnError = (err: any): boolean =>
  Boolean(
    err &&
    (/42703|PGRST204/i.test(String(err.code || '')) ||
      /column .* does not exist|Could not find the .* column/i.test(String(err.message || '')))
  );

/** Upsert a live class link for a specific class slot and session date */
export async function upsertSessionLink(
  slotId: string,
  sessionDate: string,
  linkUrl: string,
  offeringId?: string | null,
  createdBy?: string | null,
  options?: {
    updatedBy?: string | null;
    updatedByRole?: 'admin' | 'teacher';
    substituteTeacherId?: string | null;
    substituteTeacherName?: string | null;
  }
): Promise<ClassSessionLink> {
  const trimmed = linkUrl.trim();
  const nowIso = new Date().toISOString();
  const validCreatedBy = isUuidValue(createdBy) ? createdBy.trim() : null;
  const validUpdatedBy = isUuidValue(options?.updatedBy) ? options!.updatedBy!.trim() : validCreatedBy;
  const validOfferingId = isUuidValue(offeringId) ? offeringId.trim() : null;
  const validSubTeacherId = isUuidValue(options?.substituteTeacherId) ? options!.substituteTeacherId!.trim() : null;

  const basePayload: any = {
    slot_id: slotId,
    session_date: sessionDate,
    link_url: trimmed,
    updated_at: nowIso,
  };
  if (validOfferingId) basePayload.offering_id = validOfferingId;
  if (validCreatedBy) basePayload.created_by = validCreatedBy;

  const fullPayload: any = {
    ...basePayload,
    link_updated_at: nowIso,
  };
  if (validUpdatedBy) fullPayload.link_updated_by = validUpdatedBy;
  if (options?.updatedByRole) {
    fullPayload.link_updated_by_role = options.updatedByRole;
  } else if (validCreatedBy) {
    fullPayload.link_updated_by_role = 'teacher';
  }
  if (validSubTeacherId) fullPayload.substitute_teacher_id = validSubTeacherId;
  if (options?.substituteTeacherName) fullPayload.substitute_teacher_name = options.substituteTeacherName;

  let { data, error } = await (supabase as any)
    .from('class_session_links')
    .upsert(fullPayload, { onConflict: 'slot_id,session_date' })
    .select()
    .single();

  if (error && isMissingColumnError(error)) {
    const fallbackRes = await (supabase as any)
      .from('class_session_links')
      .upsert(basePayload, { onConflict: 'slot_id,session_date' })
      .select()
      .single();
    data = fallbackRes.data;
    error = fallbackRes.error;
  }

  // Handle environments with legacy duplicate rows where unique index was safely skipped (42P10)
  if (error && /42P10|no unique or exclusion constraint matching/i.test(String(error.code || error.message || ''))) {
    const existing = await (supabase as any)
      .from('class_session_links')
      .select('id')
      .eq('slot_id', slotId)
      .eq('session_date', sessionDate)
      .limit(1)
      .maybeSingle();

    if (existing?.data?.id) {
      const upd = await (supabase as any)
        .from('class_session_links')
        .update(basePayload)
        .eq('id', existing.data.id)
        .select()
        .single();
      data = upd.data;
      error = upd.error;
    } else {
      const ins = await (supabase as any)
        .from('class_session_links')
        .insert(basePayload)
        .select()
        .single();
      data = ins.data;
      error = ins.error;
    }
  }

  const savedLink = throwOnError(data, error, 'upsertSessionLink') as ClassSessionLink;

  await triggerLiveSession({slotId, sessionDate, linkUrl: trimmed, offeringId: validOfferingId, teacherId: validSubTeacherId || validCreatedBy});
  return savedLink;
}

/** Upsert a live class link across multiple concurrent class slots for a session date */
export async function upsertSessionLinkBatch(
  slotIds: string[],
  sessionDate: string,
  linkUrl: string,
  slotsMetadata: Array<{ slotId: string; offeringId?: string | null }>,
  createdBy?: string | null,
  options?: {
    updatedBy?: string | null;
    updatedByRole?: 'admin' | 'teacher';
    substituteTeacherId?: string | null;
    substituteTeacherName?: string | null;
  }
): Promise<ClassSessionLink[]> {
  const trimmed = linkUrl.trim();
  const nowIso = new Date().toISOString();
  const metaMap = new Map(slotsMetadata.map(m => [m.slotId, m.offeringId]));
  const validCreatedBy = isUuidValue(createdBy) ? createdBy.trim() : null;
  const validUpdatedBy = isUuidValue(options?.updatedBy) ? options!.updatedBy!.trim() : validCreatedBy;
  const validSubTeacherId = isUuidValue(options?.substituteTeacherId) ? options!.substituteTeacherId!.trim() : null;

  const basePayloads = slotIds.map(slotId => {
    const offeringId = metaMap.get(slotId);
    const payload: any = {
      slot_id: slotId,
      session_date: sessionDate,
      link_url: trimmed,
      updated_at: nowIso,
    };
    if (isUuidValue(offeringId)) payload.offering_id = offeringId.trim();
    if (validCreatedBy) payload.created_by = validCreatedBy;
    return payload;
  });

  const payloads = basePayloads.map(base => {
    const payload: any = {
      ...base,
      link_updated_at: nowIso,
    };
    if (validUpdatedBy) payload.link_updated_by = validUpdatedBy;
    if (options?.updatedByRole) {
      payload.link_updated_by_role = options.updatedByRole;
    } else if (validCreatedBy) {
      payload.link_updated_by_role = 'teacher';
    }
    if (validSubTeacherId) payload.substitute_teacher_id = validSubTeacherId;
    if (options?.substituteTeacherName) payload.substitute_teacher_name = options.substituteTeacherName;
    return payload;
  });

  let { data, error } = await (supabase as any)
    .from('class_session_links')
    .upsert(payloads, { onConflict: 'slot_id,session_date' })
    .select();

  if (error && isMissingColumnError(error)) {
    const fallbackRes = await (supabase as any)
      .from('class_session_links')
      .upsert(basePayloads, { onConflict: 'slot_id,session_date' })
      .select();
    data = fallbackRes.data;
    error = fallbackRes.error;
  }

  const savedLinks = throwOnError(data, error, 'upsertSessionLinkBatch') as ClassSessionLink[];

  await Promise.all(slotIds.map(slotId => triggerLiveSession({slotId, sessionDate, linkUrl: trimmed,
    offeringId: metaMap.get(slotId), teacherId: options?.substituteTeacherId || createdBy})));
  return savedLinks;
}

/** Delete / clear session links for multiple slots and session date */
export async function deleteSessionLinkBatch(slotIds: string[], sessionDate: string): Promise<void> {
  if (slotIds.length === 0) return;
  const { data, error } = await (supabase as any).from('class_session_links').delete()
    .in('slot_id', slotIds).eq('session_date', sessionDate).select('slot_id');
  if (error) throw error;
  await Promise.all((data || []).map((row: {slot_id:string}) => endLiveSession(row.slot_id, sessionDate)));
}

/** Admin: Override or add a class link on behalf of a teacher with audit logging and student alerts */
export async function adminOverrideClassLink(params: {
  slotId: string;
  sessionDate?: string;
  linkUrl: string;
  applyToSessionDate?: boolean;
  applyToRecurringSlot?: boolean;
  offeringId?: string | null;
  adminProfileId?: string | null;
  substituteTeacherId?: string | null;
  substituteTeacherName?: string | null;
  notifyStudents?: boolean;
  subjectName?: string;
  slotTimeDisplay?: string;
  classId?: string | null;
  streamId?: string | null;
}): Promise<{ sessionLink?: ClassSessionLink; slot?: ClassSlot }> {
  const trimmed = params.linkUrl.trim();
  const nowIso = new Date().toISOString();
  let resultSessionLink: ClassSessionLink | undefined;
  let resultSlot: ClassSlot | undefined;

  // 1. Session date instance override
  if (params.applyToSessionDate && params.sessionDate) {
    if (trimmed) {
      resultSessionLink = await upsertSessionLink(
        params.slotId,
        params.sessionDate,
        trimmed,
        params.offeringId,
        params.adminProfileId,
        {
          updatedBy: params.adminProfileId,
          updatedByRole: 'admin',
          substituteTeacherId: params.substituteTeacherId,
          substituteTeacherName: params.substituteTeacherName,
        }
      );
    } else {
      await deleteSessionLink(params.slotId, params.sessionDate);
    }
  }

  // 2. Slot recurring default link update
  if (params.applyToRecurringSlot) {
    const slotUpdatePayload: any = {
      room_or_link: trimmed || null,
      link_updated_by: params.adminProfileId || null,
      link_updated_at: nowIso,
      link_updated_by_role: 'admin',
      substitute_teacher_id: params.substituteTeacherId || null,
      substitute_teacher_name: params.substituteTeacherName || null,
    };
    const { data, error } = await (supabase as any)
      .from('class_slots')
      .update(slotUpdatePayload)
      .eq('id', params.slotId)
      .select()
      .single();
    if (error) {
      console.warn('[adminOverrideClassLink] slot update error:', error);
    } else {
      resultSlot = data as ClassSlot;
    }
  }

  // 3. Optional notification to students
  if (params.notifyStudents && trimmed && (params.classId || params.offeringId)) {
    try {
      const subInfo = params.substituteTeacherName ? ` Substitute Teacher: ${params.substituteTeacherName}.` : '';
      const timeInfo = params.slotTimeDisplay ? ` (${params.slotTimeDisplay})` : '';
      await createAnnouncement({
        title: `Class Link Updated: ${params.subjectName || 'Class'}`,
        body: `The meeting link for ${params.subjectName || 'your class'}${timeInfo}${params.sessionDate ? ` on ${params.sessionDate}` : ''} has been updated by administration.${subInfo} Join here: ${trimmed}`,
        severity: 'crucial',
        scope: params.classId ? 'class' : 'system',
        class_id: params.classId || null,
        stream_id: params.streamId || null,
        created_by: params.adminProfileId || null,
      });
    } catch (notifErr) {
      console.warn('[adminOverrideClassLink] notify students warning:', notifErr);
    }
  }

  return { sessionLink: resultSessionLink, slot: resultSlot };
}

/** Delete / clear a session link for a specific slot and session date */
export async function deleteSessionLink(slotId: string, sessionDate: string): Promise<void> {
  await deleteSessionLinkBatch([slotId], sessionDate);
}


// =============================================================================
// ENROLLMENTS
// =============================================================================

/** Admin: get all enrollments in the system */
export async function getAllEnrollments(): Promise<Enrollment[]> {
  const { data, error } = await supabase
    .from('enrollments')
    .select('*, student:profiles(*, class:classes(*, board:boards(*)), stream_obj:streams(*)), offering:class_offerings(*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*))');
  if (error) {
    const simple = await supabase.from('enrollments').select('*');
    return (simple.data || []) as Enrollment[];
  }
  return (data || []).map((r: any) => ({
    ...r,
    offering: r.offering ? mapOffering(r.offering) : undefined,
  })) as Enrollment[];
}

/** Admin/Teacher: get all students enrolled in a specific offering */
export async function getStudentsInOffering(offeringId: string): Promise<Profile[]> {
  const students: Profile[] = [];
  try {
    const { data, error } = await supabase
      .from('enrollments')
      .select('student:profiles(*, class:classes(*, board:boards(*)), stream_obj:streams(*))')
      .eq('offering_id', offeringId);
    if (!error && data) {
      data.forEach((r: any) => {
        if (r.student) students.push(r.student);
      });
    }
  } catch (err) {
    console.warn('[db:getStudentsInOffering] enrollments join error:', err);
  }

  // Also resolve from roster table if any students have this offering assigned
  try {
    const { data: rosterData } = await (supabase as any)
      .from('roster')
      .select('*')
      .eq('role', 'student');
    if (rosterData && Array.isArray(rosterData)) {
      rosterData.forEach((r: any) => {
        if (Array.isArray(r.class_ids) && r.class_ids.includes(offeringId)) {
          students.push({
            id: r.profile_id || r.id,
            full_name: r.full_name || 'Student',
            role: 'student',
            avatar_url: null,
            phone: r.phone || null,
            created_at: r.created_at || new Date().toISOString(),
            stream: null,
            email: r.email,
          } as any);
        }
      });
    }
  } catch (err) {
    console.warn('[db:getStudentsInOffering] roster query error:', err);
  }

  const seen = new Set<string>();
  return students.filter((s: Profile) => {
    if (!s?.id || seen.has(s.id)) return false;
    seen.add(s.id);
    return true;
  });
}

/** Teacher: get all unique students across this teacher's offerings */
export async function getStudentsForTeacher(teacherId: string): Promise<Profile[]> {
  const offerings = await getOfferingsForTeacher(teacherId);
  const ids = offerings.map(o => o.id);
  const classIds = offerings.map(o => o.class_id).filter(Boolean);
  if (ids.length === 0) return [];

  const students: Profile[] = [];
  try {
    const { data, error } = await supabase
      .from('enrollments')
      .select('student:profiles(*, class:classes(*, board:boards(*)), stream_obj:streams(*))')
      .in('offering_id', ids);
    if (!error && data) {
      data.forEach((r: any) => {
        if (r.student) students.push(r.student);
      });
    }
  } catch (err) {
    console.warn('[db:getStudentsForTeacher] enrollments join error:', err);
  }

  // Also query roster to pick up students linked to these class offerings
  try {
    const { data: rosterData } = await (supabase as any)
      .from('roster')
      .select('*')
      .eq('role', 'student');
    if (rosterData && Array.isArray(rosterData)) {
      rosterData.forEach((r: any) => {
        const hasMatch = Array.isArray(r.class_ids) && r.class_ids.some((cid: string) => ids.includes(cid) || classIds.includes(cid));
        if (hasMatch) {
          students.push({
            id: r.profile_id || r.id,
            full_name: r.full_name || 'Student',
            role: 'student',
            avatar_url: null,
            phone: r.phone || null,
            created_at: r.created_at || new Date().toISOString(),
            stream: null,
            email: r.email,
          } as any);
        }
      });
    }
  } catch (err) {
    console.warn('[db:getStudentsForTeacher] roster query error:', err);
  }

  // De-duplicate by profile id
  const seen = new Set<string>();
  return students.filter((s: Profile) => {
    if (!s?.id || seen.has(s.id)) return false;
    seen.add(s.id);
    return true;
  });
}

/** Admin: enrol a student in an offering */
export async function enrollStudent(studentId: string, offeringId: string, totalClasses = 48): Promise<Enrollment> {
  const { data, error } = await (supabase as any)
    .from('enrollments')
    .insert({ student_id: studentId, offering_id: offeringId, total_classes: totalClasses })
    .select()
    .single();
  return throwOnError(data, error, 'enrollStudent') as Enrollment;
}

/** Student: get enrollments for a student */
export async function getEnrollmentsForStudent(studentId: string): Promise<Enrollment[]> {
  const { data, error } = await supabase
    .from('enrollments')
    .select('*, offering:class_offerings(*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*))')
    .eq('student_id', studentId);
  const rows = throwOnError(data, error, 'getEnrollmentsForStudent');
  return rows.map((r: any) => ({ ...r, offering: mapOffering(r.offering) }));
}

// =============================================================================
// ATTENDANCE
// =============================================================================

type ClaimScope = { studentId?: string; slotId?: string; date?: string; from?: string; to?: string };
const attendanceKey = (r: Pick<Attendance,'student_id'|'slot_id'|'session_date'>) => JSON.stringify([r.student_id,r.slot_id,r.session_date]);
/** Database claims are pending only. Final staff attendance always wins. */
export function mergeAttendanceClaims(finalRows: Attendance[], claims: Attendance[]): Attendance[] {
  const finalKeys = new Set(finalRows.map(attendanceKey));
  const seen = new Set(finalKeys);
  const merged = [...finalRows];
  for (const c of claims) {
    if (c.status !== 'pending' || !c.slot_id || !c.id || seen.has(attendanceKey(c))) continue;
    seen.add(attendanceKey(c));
    merged.push(c);
  }
  return merged;
}
async function getPendingAttendanceClaims(scope: ClaimScope = {}): Promise<Attendance[]> {
  const records: Attendance[] = [];
  let cursor: string | undefined;
  for (;;) {
    let q = (supabase as any).from('attendance_claims')
      .select('id,student_id,slot_id,session_date,claimed_at,status,slot:class_slots(*,offering:class_offerings(*,class:classes(*,board:boards(*)),subject:subjects(*),teacher:teachers(*)))')
      .eq('status','pending').not('slot_id','is',null).order('id',{ascending:true}).limit(500);
    if (scope.studentId) q = q.eq('student_id',scope.studentId);
    if (scope.slotId) q = q.eq('slot_id',scope.slotId);
    if (scope.date) q = q.eq('session_date',scope.date);
    if (scope.from) q = q.gte('session_date',scope.from);
    if (scope.to) q = q.lte('session_date',scope.to);
    if (cursor) q = q.gt('id',cursor);
    const {data,error} = await q;
    if (error || !Array.isArray(data)) throw new Error(error?.message || 'Attendance claims unavailable.');
    if (!data.length) return records;
    const next = data[data.length-1]?.id;
    if (!next || next === cursor) throw new Error('Attendance claim pagination did not advance.');
    for (const c of data) {
      if (c.status !== 'pending' || !c.slot_id || !c.student_id || !c.claimed_at) continue;
      if (c.slot) c.slot.offering = mapOffering(c.slot.offering);
      records.push({id:c.id,student_id:c.student_id,slot_id:c.slot_id,session_date:c.session_date,status:'pending',marked_at:c.claimed_at,marked_by:'student',slot:c.slot});
    }
    cursor = next;
  }
}

/** Get the complete attendance history in deterministic keyset pages.
 * Any optional date scope is applied to the database query, not after a row cap.
 */
export async function getAllAttendance(strict = false, dates?: { from?: string; to?: string }, includePending = false): Promise<Attendance[]> {
  try {
    const records: Attendance[] = [];
    let cursor: string | undefined;
    for (;;) {
      let query = supabase
        .from('attendance')
        .select('*, slot:class_slots(*, offering:class_offerings(*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*)))')
        .order('id', { ascending: true })
        .limit(500);
      if (dates?.from) query = query.gte('session_date', dates.from);
      if (dates?.to) query = query.lte('session_date', dates.to);
      if (cursor) query = query.gt('id', cursor);
      const { data, error } = await query;
      const rows = (throwOnError(data, error, 'getAllAttendance') || []) as any[];
      if (!rows.length) return includePending ? mergeAttendanceClaims(records, await getPendingAttendanceClaims(dates || {})) : records;
      const next = String(rows[rows.length - 1].id || '');
      if (!next || next === cursor) throw new Error('Attendance pagination did not advance.');
      records.push(...rows.map((r: any) => {
        if (r.slot) r.slot.offering = mapOffering(r.slot.offering);
        return r;
      }));
      cursor = next;
    }
  } catch (err) {
    if (strict) throw err;
    console.warn('[getAllAttendance] error fetching attendance:', err);
    return [];
  }
}

/** Admin/Teacher: get attendance for a specific slot + date */
export async function getAttendanceForSession(slotId: string, date: string): Promise<Attendance[]> {
  const { data, error } = await supabase
    .from('attendance')
    .select('*, slot:class_slots(*, offering:class_offerings(*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*)))')
    .eq('slot_id', slotId)
    .eq('session_date', date);
  const rows = throwOnError(data, error, 'getAttendanceForSession') || [];
  const finals = rows.map((r: any) => {
    if (r.slot) {
      r.slot.offering = mapOffering(r.slot.offering);
    }
    return r;
  });
  return mergeAttendanceClaims(finals, await getPendingAttendanceClaims({slotId,date}));
}

/** Teacher: get all attendance records for classes taught by a teacher */
export async function getAttendanceForTeacher(teacherId: string, sessionDate?: string): Promise<Attendance[]> {
  try {
    const [teacherOfferings, { ids }] = await Promise.all([
      getOfferingsForTeacher(teacherId),
      resolveTeacherCandidateIds(teacherId),
    ]);
    const offeringIds = new Set(teacherOfferings.map((o) => o.id));

    const rows = await getAllAttendance(true, sessionDate ? {from:sessionDate,to:sessionDate} : undefined);
    const merged = mergeAttendanceClaims(rows, await getPendingAttendanceClaims({ date: sessionDate }));
    return merged.filter((r: any) => {
      if (sessionDate && r.session_date !== sessionDate) return false;
      const offId = r.slot?.offering_id || r.slot?.offering?.id;
      if (r.slot?.substitute_teacher_id && ids.has(r.slot.substitute_teacher_id)) return true;
      if (offId && offeringIds.has(offId)) return true;
      const tId = r.slot?.offering?.teacher_id || r.slot?.offering?.teacher?.id;
      return Boolean(tId && ids.has(tId));
    });
  } catch (err) {
    console.warn('[getAttendanceForTeacher] error:', err);
    throw err;
  }
}

/** Student: get all attendance records for a student */
export async function getAttendanceForStudent(studentId: string): Promise<Attendance[]> {
  const rows:any[]=[];
  for (;;) {
    const {data,error,count}=await supabase.from('attendance')
      .select('*, slot:class_slots(*, offering:class_offerings(*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*)))',{count:'exact'})
      .eq('student_id',studentId).order('session_date',{ascending:false}).order('id')
      .range(rows.length,rows.length+249);
    if(error || !data || count==null || (!data.length && rows.length<count)) throw error || Error('Attendance unavailable');
    rows.push(...data);
    if(rows.length>=count) break;
  }
  const finals = rows.map((r: any) => {
    if (r.slot) {
      r.slot.offering = mapOffering(r.slot.offering);
    }
    return r;
  });
  return mergeAttendanceClaims(finals, await getPendingAttendanceClaims({studentId}));
}

/** Validate that a slot exists, has a valid class offering, and matches the session date */
export async function validateSlotForAttendance(slotId: string, sessionDate: string): Promise<{ valid: boolean; error?: string }> {
  if (!slotId || slotId === 'slot-1') {
    return { valid: false, error: 'A valid scheduled class slot is required to record attendance.' };
  }
  if (!sessionDate) {
    return { valid: false, error: 'A valid session date is required.' };
  }

  const { data: slot, error } = await supabase
    .from('class_slots')
    .select('id, day_of_week, offering_id, is_cancelled, is_deleted')
    .eq('id', slotId)
    .maybeSingle();

  const slotData = slot as { id: string; day_of_week: number | null; offering_id: string | null; is_cancelled?: boolean; is_deleted?: boolean } | null;

  if (error || !slotData || slotData.is_cancelled || slotData.is_deleted || !slotData.offering_id) {
    return { valid: false, error: 'The class slot is not linked to an active scheduled class offering.' };
  }

  // Calculate day of week for sessionDate (0 = Monday, ..., 6 = Sunday)
  const [year, month, day] = sessionDate.split('-').map(Number);
  const d = new Date(year, month - 1, day);
  const sessionDow = (d.getDay() + 6) % 7;

  if (slotData.day_of_week != null && slotData.day_of_week !== sessionDow) {
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    return {
      valid: false,
      error: `Class slot is scheduled on ${days[slotData.day_of_week] || 'another day'}, but ${sessionDate} is a ${days[sessionDow] || 'different day'}. Attendance can only be recorded on scheduled timetable days.`
    };
  }

  return { valid: true };
}

/** Mark student attendance when they tap "Join Class" or "Mark Attendance" */
export async function markStudentSelfAttendance(
  studentId: string,
  slotId: string,
  sessionDate?: string
): Promise<Attendance> {
  const today = sessionDate || getPKTNow().dateString;
  const { data, error } = await (supabase as any).rpc('sch_claim_attendance', {
    p_slot_id: slotId, p_session_date: today,
  });
  if (error || !data || !data.id || data.student_id !== studentId || data.slot_id !== slotId ||
      data.session_date !== today || !['pending','present','late','absent'].includes(data.status) ||
      !data.marked_at || (data.status === 'pending' && data.marked_by !== 'student')) {
    throw new Error(error?.message || 'Attendance claim was not confirmed. Please retry.');
  }
  const record: Attendance = data;
  // Cache only a real persisted receipt, never a generated pending row.
  try {
    const existing = pageCache.get<Attendance[]>('student_attendance', studentId) || [];
    pageCache.set('student_attendance', [record, ...existing.filter(r => attendanceKey(r) !== attendanceKey(record) && !r.id.startsWith('att-'))], studentId);
  } catch { /* remote receipt remains authoritative */ }
  return record;
}

/** Record or toggle attendance for any single student (Teacher / Admin) */
export async function recordAttendance(params: {
  student_id: string;
  slot_id: string;
  session_date: string;
  status: AttendanceStatus;
  marked_by?: 'student' | 'teacher' | 'admin' | 'self';
}): Promise<Attendance> {
  const [record] = await saveConfirmedAttendance([params]);
  return record;
}

/** Helper to calculate difference in calendar days between two YYYY-MM-DD strings */
function diffCalendarDays(dateA?: string, dateB?: string): number {
  if (!dateA || !dateB || typeof dateA !== 'string' || typeof dateB !== 'string') return 999;
  const partsA = dateA.slice(0, 10).split('-').map(Number);
  const partsB = dateB.slice(0, 10).split('-').map(Number);
  if (partsA.length < 3 || partsB.length < 3 || partsA.some(isNaN) || partsB.some(isNaN)) return 999;
  const utcA = Date.UTC(partsA[0], partsA[1] - 1, partsA[2]);
  const utcB = Date.UTC(partsB[0], partsB[1] - 1, partsB[2]);
  if (isNaN(utcA) || isNaN(utcB)) return 999;
  return Math.round((utcB - utcA) / (1000 * 60 * 60 * 24));
}

/** Compute live attendance streak metrics for a student based strictly on verified attendance */
export function computeAttendanceStreak(records?: Attendance[] | null): {
  currentStreak: number;
  personalBest: number;
  last7Days: boolean[];
} {
  const emptyResult = {
    currentStreak: 0,
    personalBest: 0,
    last7Days: [false, false, false, false, false, false, false],
  };

  if (!records || !Array.isArray(records) || records.length === 0) {
    return emptyResult;
  }

  try {
    // 1. Gather all unique calendar dates with confirmed 'present' or 'late' status
    const attendedDatesSet = new Set<string>();
    records.forEach((r) => {
      if (!r || !r.session_date) return;
      const dateStr = String(r.session_date).slice(0, 10);
      if (r.status === 'present' || r.status === 'late') {
        attendedDatesSet.add(dateStr);
      }
    });

    const sortedAttendedDates = Array.from(attendedDatesSet).sort();
    if (sortedAttendedDates.length === 0) {
      return emptyResult;
    }

    // 2. Compute Personal Best: max consecutive calendar day streak across all history
    let personalBest = 1;
    let runningPBStreak = 1;
    for (let i = 1; i < sortedAttendedDates.length; i++) {
      const diff = diffCalendarDays(sortedAttendedDates[i - 1], sortedAttendedDates[i]);
      if (diff === 1) {
        runningPBStreak += 1;
      } else {
        runningPBStreak = 1;
      }
      if (runningPBStreak > personalBest) {
        personalBest = runningPBStreak;
      }
    }

    // 3. Compute Current Streak: consecutive calendar days active ending TODAY or YESTERDAY
    const pkt = getPKTNow();
    const todayStr = pkt.dateString || new Date().toISOString().slice(0, 10);
    const lastAttendedDate = sortedAttendedDates[sortedAttendedDates.length - 1];
    const daysSinceLastAttended = diffCalendarDays(lastAttendedDate, todayStr);

    let currentStreak = 0;
    // If the last attended session was today (0) or yesterday (1), the streak is alive!
    if (daysSinceLastAttended >= 0 && daysSinceLastAttended <= 1) {
      let streakCount = 1;
      for (let i = sortedAttendedDates.length - 1; i > 0; i--) {
        const diff = diffCalendarDays(sortedAttendedDates[i - 1], sortedAttendedDates[i]);
        if (diff === 1) {
          streakCount += 1;
        } else {
          break;
        }
      }
      currentStreak = streakCount;
    } else {
      currentStreak = 0; // Streak lapsed (no attendance today or yesterday)
    }

    // 4. Compute last7Days for the current week (Monday=0 ... Sunday=6) in PKT timezone
    const dateParts = todayStr.split('-').map(Number);
    const tYear = dateParts[0] || new Date().getFullYear();
    const tMonth = dateParts[1] || (new Date().getMonth() + 1);
    const tDay = dateParts[2] || new Date().getDate();
    const currentDayIndex = pkt.dayIndex ?? 0;
    const last7Days: boolean[] = [];

    for (let i = 0; i < 7; i++) {
      const offset = i - currentDayIndex;
      try {
        const targetDate = new Date(Date.UTC(tYear, tMonth - 1, tDay + offset));
        const targetDateStr = targetDate.toISOString().slice(0, 10);
        last7Days.push(attendedDatesSet.has(targetDateStr));
      } catch {
        last7Days.push(false);
      }
    }

    return { currentStreak, personalBest, last7Days };
  } catch (err) {
    console.warn('[computeAttendanceStreak] Warning:', err);
    return emptyResult;
  }
}

/** Admin / Teacher: bulk upsert attendance records for a session */
type FinalAttendanceInput = Pick<Attendance,'student_id'|'slot_id'|'session_date'|'status'> & {
  marked_at?: string;
  marked_by?: 'student'|'teacher'|'admin'|'self';
};
async function saveConfirmedAttendance(records: FinalAttendanceInput[]): Promise<Attendance[]> {
  if (!records.length) return [];
  if (records.some(r=>!['present','late','absent'].includes(r.status))) throw new Error('Final attendance status required.');
  const unique = new Map(records.map(r => [attendanceKey(r),r]));
  if (unique.size !== records.length) throw new Error('Duplicate attendance records in batch.');
  // SQL enforces role, exact offering, student enrollment and schedule; actor,
  // server timestamp, and claim review are derived and committed atomically.
  const payload = records.map(({student_id,slot_id,session_date,status})=>({student_id,slot_id,session_date,status}));
  const { data, error } = await (supabase as any).rpc('sch_record_attendance_batch',{p_records:payload});
  if (error) throw new Error(error.message || 'Attendance save failed.');
  if (!Array.isArray(data) || data.length !== payload.length) throw new Error('Attendance save incomplete or unconfirmed.');
  const confirmed = new Map(data.map((r: Attendance)=>[attendanceKey(r),r]));
  if (records.some(r=>{
    const saved = confirmed.get(attendanceKey(r));
    return !saved?.id || !saved.marked_at || saved.status !== r.status ||
      !['teacher','admin'].includes(saved.marked_by || '') ||
      (r.marked_by && ['teacher','admin'].includes(r.marked_by) && saved.marked_by !== r.marked_by);
  })) throw new Error('Attendance save incomplete or unconfirmed. Refresh before retrying.');
  return data;
}
export async function upsertAttendanceBatch(records: FinalAttendanceInput[]): Promise<void> {
  await saveConfirmedAttendance(records || []);
}

/** Compute overall institution attendance metrics & low attendance student list */
export async function getOverallAttendanceStats(verifiedAttendance?: Attendance[], verifiedProfiles?: Profile[]): Promise<{
  attendanceRate: number;
  totalRecords: number;
  presentCount: number;
  absentCount: number;
  lateCount: number;
  lowAttendanceStudents: Array<{
    student: Profile;
    rate: number;
    attended: number;
    total: number;
    subject: string;
  }>;
}> {
  try {
    const [attendanceWithClaims, allProfiles] = await Promise.all([
      verifiedAttendance ?? getAllAttendance(true),
      verifiedProfiles ?? getAllStudents(),
    ]);

    const allAtt = attendanceWithClaims.filter(row=>row.status!=='pending');
    if (allAtt.length === 0) {
      // If no records yet recorded, return baseline 100% or 0%
      return {
        attendanceRate: 0,
        totalRecords: 0,
        presentCount: 0,
        absentCount: 0,
        lateCount: 0,
        lowAttendanceStudents: [],
      };
    }

    let present = 0;
    let absent = 0;
    let late = 0;

    const studentMap = new Map<string, { present: number; total: number; subject: string }>();

    for (const r of allAtt) {
      if (r.status === 'present') present += 1;
      else if (r.status === 'late') late += 1;
      else if (r.status === 'absent') absent += 1;

      const rawSubj = r.slot?.custom_title || r.slot?.offering?.subject_name || r.slot?.offering?.subject || 'Class';
      const subj = typeof rawSubj === 'string' ? rawSubj : (rawSubj as any)?.name || 'Class';

      const curr = studentMap.get(r.student_id) || { present: 0, total: 0, subject: subj };
      curr.total += 1;
      if (r.status === 'present' || r.status === 'late') {
        curr.present += 1;
      }
      studentMap.set(r.student_id, curr);
    }

    const total = allAtt.length;
    const attended = present + late;
    const attendanceRate = total > 0 ? Math.round((attended / total) * 100) : 100;

    const profilesById = new Map(allProfiles.map(p => [p.id, p]));
    const lowAttendanceList: Array<{
      student: Profile;
      rate: number;
      attended: number;
      total: number;
      subject: string;
    }> = [];

    studentMap.forEach((val, studId) => {
      const studRate = val.total > 0 ? Math.round((val.present / val.total) * 100) : 100;
      // Eligibility rule: A student is only eligible to appear on the Low Attendance Watchlist
      // after at least 10 recorded class sessions exist for them.
      if (val.total >= 10 && studRate < 75) {
        const studentProfile = profilesById.get(studId) || {
          id: studId,
          full_name: 'Student',
          role: 'student' as const,
          avatar_url: null,
          phone: null,
          created_at: new Date().toISOString(),
        };
        lowAttendanceList.push({
          student: studentProfile,
          rate: studRate,
          attended: val.present,
          total: val.total,
          subject: val.subject,
        });
      }
    });

    return {
      attendanceRate,
      totalRecords: total,
      presentCount: present,
      absentCount: absent,
      lateCount: late,
      lowAttendanceStudents: lowAttendanceList,
    };
  } catch (err) {
    console.error('[getOverallAttendanceStats] error:', err);
    throw err;
  }
}

// =============================================================================
// TEACHER ATTENDANCE RATINGS (Student-side Vote & Admin Aggregation)
// =============================================================================

/** Student: Fetch all teacher attendance rating votes cast by this student */
export async function getTeacherAttendanceRatingsForStudent(studentId: string): Promise<TeacherAttendanceRating[]> {
  try {
    const { data, error } = await supabase
      .from('teacher_attendance_ratings')
      .select('*')
      .eq('student_id', studentId);
    if (error) {
      throw error;
    }
    return (data as TeacherAttendanceRating[]) || [];
  } catch (err) {
    throw err;
  }
}

/** Student: Submit a locked vote on teacher attendance for a specific session */
export async function submitTeacherAttendanceRating(
  studentId: string,
  slotId: string,
  sessionDate: string,
  teacherId: string | null,
  rating: TeacherAttendanceRatingVote
): Promise<TeacherAttendanceRating> {
  const { data, error } = await (supabase as any)
    .from('teacher_attendance_ratings')
    .insert({
      student_id: studentId,
      slot_id: slotId,
      session_date: sessionDate,
      teacher_id: teacherId,
      rating,
    })
    .select()
    .single();

  return throwOnError(data, error, 'submitTeacherAttendanceRating');
}

/** Admin: Fetch all teacher attendance ratings with joined student, teacher, slot, offering data */
export async function getAllTeacherAttendanceRatings(): Promise<TeacherAttendanceRating[]> {
  try {
    const { data, error } = await supabase
      .from('teacher_attendance_ratings')
      .select('*, student:profiles(id, full_name, phone), teacher:teachers(id, full_name), slot:class_slots(*, offering:class_offerings(*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*)))')
      .order('session_date', { ascending: false });

    const rows = throwOnError(data, error, 'getAllTeacherAttendanceRatings') || [];
    return rows.map((r: any) => {
      if (r.slot) {
        r.slot.offering = mapOffering(r.slot.offering);
      }
      return r;
    });
  } catch (err) {
    throw err;
  }
}

// =============================================================================
// NOTES
// =============================================================================

async function enrichNotesUrls(notes: any[]): Promise<Note[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token || '';
  return Promise.all(
    notes.map(async (r: any) => {
      let url = r.file_url || '';
      if (r.id) {
        url = `/api/notes/view/${r.id}${token ? `?token=${encodeURIComponent(token)}` : ''}`;
      }
      return { ...r, file_url: url, offering: mapOffering(r.offering) };
    })
  );
}

/** Get view URL for a note via /api/notes/view endpoint */
export async function getNoteSignedUrl(_filePath: string, noteId?: string): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token || '';
  if (noteId) {
    return `/api/notes/view/${noteId}${token ? `?token=${encodeURIComponent(token)}` : ''}`;
  }
  return '';
}

/** Upload note file and insert row via /api/notes/upload endpoint */
export async function uploadNoteFileToR2(
  file: File,
  payload: {
    offering_id: string;
    chapter_name: string;
    title: string;
    file_type: NoteFileType;
  },
  onProgress?: (pct: number) => void
): Promise<any> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token || '';

  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('offering_id', payload.offering_id);
    formData.append('chapter_name', payload.chapter_name);
    formData.append('title', payload.title);
    formData.append('file_type', payload.file_type);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/notes/upload');
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new Error('Invalid JSON response from server.'));
        }
      } else {
        let errMsg = xhr.responseText;
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (parsed.error) errMsg = parsed.error;
        } catch {}
        reject(new Error(`Upload failed (${xhr.status}): ${errMsg}`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error during upload.'));
    xhr.send(formData);
  });
}

/** Legacy signature stub kept to prevent breaking unknown imports — points to cloud storage API */
export async function uploadNoteFile(_file: File, _folderPath: string = 'uploads'): Promise<{ path: string; url: string }> {
  throw new Error('Legacy storage call removed. Use uploadNoteFileToR2.');
}

/** Securely download a note via fetch-then-blob calling /api/notes/dl endpoint */
export async function downloadNoteBlob(note: any, onProgress?: (progress: number) => void): Promise<void> {
  if (!note.id) {
    throw new Error('Note ID is required for download.');
  }

  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token || '';

  const dlUrl = `/api/notes/dl/${note.id}`;
  const response = await fetch(dlUrl, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (!response.ok) throw new Error(`Download fetch failed with status ${response.status}`);
  
  const contentLength = response.headers.get('Content-Length');
  const total = contentLength ? parseInt(contentLength, 10) : 0;
  
  if (!response.body) {
    // Fallback if ReadableStream is not supported
    const blob = await response.blob();
    if (onProgress) onProgress(100);
    triggerDownload(blob, note, response.headers.get('Content-Disposition'));
    return;
  }
  
  const reader = response.body.getReader();
  const chunks: any[] = [];
  let receivedLength = 0;
  
  while(true) {
    const {done, value} = await reader.read();
    
    if (done) {
      break;
    }
    
    if (value) {
      chunks.push(value);
      receivedLength += value.length;
      if (total && onProgress) {
         onProgress(Math.round((receivedLength / total) * 100));
      }
    }
  }
  
  const blob = new Blob(chunks, { type: response.headers.get('Content-Type') || 'application/octet-stream' });
  triggerDownload(blob, note, response.headers.get('Content-Disposition'));
}

function triggerDownload(blob: Blob, note: any, disposition: string | null) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = noteDownloadName(note, disposition, blob.type);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(objectUrl);
}

/** All roles: get all notes for a set of offering IDs.
 * The student notes screen requests strict mode to distinguish a verified empty
 * list from an unavailable database without changing existing callers.
 */
export async function getNotesForOfferings(offeringIds: string[], strict = false): Promise<Note[]> {
  if (!offeringIds || !Array.isArray(offeringIds) || offeringIds.length === 0) return [];
  try {
    const { data, error } = await supabase
      .from('notes')
      .select('*, offering:class_offerings(*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*))')
      .in('offering_id', offeringIds)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return await enrichNotesUrls(data || []);
  } catch (err) {
    if (strict) throw err;
    console.warn('[getNotesForOfferings] exception:', err);
    return [];
  }
}

/** Admin: get all notes */
export async function getAllNotes(): Promise<Note[]> {
  const { data, error } = await supabase
    .from('notes')
    .select('*, offering:class_offerings(*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*))')
    .order('created_at', { ascending: false });
  const rows = throwOnError(data, error, 'getAllNotes');
  return enrichNotesUrls(rows);
}

/** Teacher/Admin: insert a new note */
export async function insertNote(payload: Omit<Note, 'id' | 'created_at'>): Promise<Note> {
  const { data, error } = await (supabase as any)
    .from('notes')
    .insert(payload)
    .select('*, offering:class_offerings(*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*))')
    .single();
  const row = throwOnError(data, error, 'insertNote');
  const enriched = await enrichNotesUrls([row]);
  return enriched[0];
}

/** Teacher/Admin: delete a note */
export async function deleteNote(noteId: string): Promise<{ storageCleanupPending: boolean }> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token || '';

  const response = await fetch(`/api/notes/del/${noteId}`, {
    method: 'DELETE',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (!response.ok) {
    const errText = await response.text();
    let errMsg = errText;
    try {
      const parsed = JSON.parse(errText);
      if (parsed.error) errMsg = parsed.error;
    } catch {}
    throw new Error(`Delete failed: ${errMsg}`);
  }
  const receipt = await response.json().catch(() => null);
  if (receipt?.success !== true || receipt.id !== noteId || typeof receipt.storageCleanupPending !== 'boolean') {
    throw new Error('Note deletion was not confirmed. Refresh notes before trying again.');
  }
  return { storageCleanupPending: receipt.storageCleanupPending };
}

// =============================================================================
// TESTS & TEST SUBMISSIONS
// =============================================================================

async function enrichTestsUrls(tests: any[]): Promise<TestPaper[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token || '';
  return tests.map((r: any) => {
    let url = r.file_url || '';
    if (r.id) {
      url = `/api/tests/view/${r.id}${token ? `?token=${encodeURIComponent(token)}` : ''}`;
    }
    return {
      ...r,
      file_url: url,
      published_at: r.published_at || r.created_at,
      offering: mapOffering(r.offering),
      submissions_count: r.submissions_count || (r.submissions ? r.submissions.length : 0),
      graded_count: r.graded_count || (r.submissions ? r.submissions.filter((s: any) => s.status === 'graded').length : 0),
    };
  });
}

async function enrichSubmissionsUrls(subs: any[]): Promise<TestSubmission[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token || '';
  return subs.map((r: any) => {
    let url = r.file_url || '';
    if (r.id) {
      url = `/api/submissions/view/${r.id}${submissionFileReviewQuery(r)}`;
      if (token) url += `${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
    }
    return {
      ...r,
      file_url: url,
    };
  });
}

/** Student: fetch tests scoped to student's exact grade and stream */
export async function getTestsForStudent(grade: string, stream?: string, boardId?: string, reportLoadFailure = false): Promise<TestPaper[]> {
  if (!grade) return [];
  try {
    const normBoard = normalizeBoardKey(boardId);
    const normGrade = normalizeGradeKey(grade);
    const isIelts =
      normBoard === 'ielts' ||
      normGrade === 'ielts' ||
      (stream || '').toLowerCase().includes('ielts') ||
      (stream || '').toLowerCase() === 'general training' ||
      (stream || '').toLowerCase() === 'academic';

    let query = (supabase as any)
      .from('tests')
      .select('*')
      .order('due_date', { ascending: true });

    if (!isIelts && normGrade) {
      const romanMap: Record<string, string> = { '9': 'IX', '10': 'X', '11': 'XI', '12': 'XII' };
      const gradeVariants = new Set<string>([
        String(grade).trim(),
        normGrade,
        `Grade ${normGrade}`,
        `${normGrade}th`,
        `Class ${normGrade}`,
      ]);
      if (romanMap[normGrade]) gradeVariants.add(romanMap[normGrade]);
      query = query.in('grade', Array.from(gradeVariants).filter(Boolean));
    }

    const { data, error } = await query;

    if (error) {
      if (reportLoadFailure) throw error;
      console.warn('[getTestsForStudent] error:', error);
      return [];
    }

    if (reportLoadFailure && !Array.isArray(data)) throw new Error('Assessment list unavailable');
    const rows = (data as TestPaper[]) || [];

    // Strict scoping: visibility is intersection of normalized board, grade AND stream (excluding legacy MCQ rows)
    const filtered = rows.filter((t) => {
      if ((t as any).file_type === 'mcq_proctored') return false;
      const testBoard = normalizeBoardKey(t.board || t.board_id || 'fbise');
      if (isIelts) {
        if (testBoard !== 'ielts') return false;
        const isGtStudent = (stream || '').toLowerCase().includes('general') || (stream || '').toLowerCase().includes('gt');
        const testStream = (t.stream || '').toLowerCase();
        if (!testStream || testStream === 'all' || testStream === 'all streams' || testStream === 'general') return true;
        if (isGtStudent) return true;
        return testStream === 'academic' || testStream.includes('academic');
      }

      if (normBoard && testBoard !== normBoard) return false;
      if (normalizeGradeKey(t.grade) !== normGrade) return false;

      const testStreamNorm = normalizeStream(t.stream);
      if (testStreamNorm === 'general') return true;
      if (!stream) return true;
      const studentStreamNorm = normalizeStream(stream);
      return testStreamNorm === studentStreamNorm;
    });

    return await enrichTestsUrls(filtered);
  } catch (err) {
    if (reportLoadFailure) throw err;
    console.warn('[getTestsForStudent] catch:', err);
    return [];
  }
}

/** Admin / Teacher: get all test papers with optional teacher/grade/subject filters */
export async function getAllTests(reportLoadFailure = false): Promise<TestPaper[]> {
  try {
    const { data: testsData, error: testsErr } = await (supabase as any)
      .from('tests')
      .select('*')
      .order('created_at', { ascending: false });

    if (testsErr) {
      if (reportLoadFailure) throw testsErr;
      console.warn('[getAllTests] error:', testsErr);
      return [];
    }

    // Fetch submissions to calculate counts
    const { data: subsData, error: subsError } = await (supabase as any)
      .from('test_submissions')
      .select('id, test_id, status');

    if (reportLoadFailure && subsError) throw subsError;
    const subsByTest = new Map<string, { total: number; graded: number }>();
    if (subsData) {
      subsData.forEach((s: any) => {
        const curr = subsByTest.get(s.test_id) || { total: 0, graded: 0 };
        curr.total += 1;
        if (s.status === 'graded') curr.graded += 1;
        subsByTest.set(s.test_id, curr);
      });
    }

    const tests = (testsData || [])
      .filter((t: any) => t.file_type !== 'mcq_proctored')
      .map((t: any) => {
        const counts = subsByTest.get(t.id) || { total: 0, graded: 0 };
        return {
          ...t,
          submissions_count: counts.total,
          graded_count: counts.graded,
        };
      });

    return enrichTestsUrls(tests);
  } catch (err) {
    if (reportLoadFailure) throw err;
    console.warn('[getAllTests] catch:', err);
    return [];
  }
}

export interface TeacherAssignedScope {
  subjects: string[];
  normalizedSubjects: string[];
  grades: string[];
  hasIelts: boolean;
  pairs: Array<{ grade: string; subject: string; board: string }>;
  isAssigned: boolean;
}

/** Check whether a given test subject, board, or grade is authorized for a teacher based on their assigned scope */
export function isSubjectAuthorizedForTeacher(
  testSubject?: string,
  teacherScope?: TeacherAssignedScope | null,
  testBoard?: string,
  testGrade?: string
): boolean {
  if (!teacherScope || !teacherScope.isAssigned) return false;
  if (!testSubject && !testBoard) return false;

  const normSubject = (testSubject || '').trim().toLowerCase();
  const normBoard = (testBoard || '').trim().toLowerCase();
  const normGrade = (testGrade || '').trim().toLowerCase();

  const isIelts =
    normSubject.includes('ielts') ||
    normBoard === 'ielts' ||
    normGrade === 'ielts';

  if (isIelts) {
    return !!teacherScope.hasIelts;
  }

  // Non-IELTS subject matching against teacher's assigned subjects
  return teacherScope.normalizedSubjects.some((assigned) => {
    if (assigned.includes('ielts')) return false;
    return (
      assigned === normSubject ||
      assigned.includes(normSubject) ||
      normSubject.includes(assigned)
    );
  });
}

/** Authoritative resolver for teacher's assigned subjects and classes from class_offerings, roster, and teachers tables */
export async function getTeacherAssignedScope(
  teacherId?: string,
  teacherEmail?: string,
  teacherName?: string,
  reportLoadFailure = false
): Promise<TeacherAssignedScope> {
  const result: TeacherAssignedScope = {
    subjects: [],
    normalizedSubjects: [],
    grades: [],
    hasIelts: false,
    pairs: [],
    isAssigned: false,
  };

  if (!teacherId && !teacherEmail && !teacherName) {
    return result;
  }

  try {
    const [teachersRes, rosterRes, offeringsRes] = await Promise.all([
      supabase.from('teachers').select('*'),
      (supabase as any).from('roster').select('*'),
      supabase.from('class_offerings').select('*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*)'),
    ]);

    const queryError = teachersRes.error || rosterRes.error || offeringsRes.error;
    if (reportLoadFailure && queryError) throw queryError;
    const teacherList: any[] = teachersRes.data || [];
    const rosterList: any[] = rosterRes.data || [];
    const allOfferings: any[] = offeringsRes.data || [];

    const matchingTeacherIds = new Set<string>();
    const matchingEmails = new Set<string>();
    const matchingNames = new Set<string>();
    const rosterClassIds = new Set<string>();
    const teacherDirectSubjects: string[] = [];

    if (teacherId) matchingTeacherIds.add(teacherId);
    if (teacherEmail) matchingEmails.add(teacherEmail.trim().toLowerCase());
    if (teacherName) matchingNames.add(teacherName.trim().toLowerCase());

    // Match in teachers table
    teacherList.forEach((t: any) => {
      const idMatch = teacherId && (t.id === teacherId || t.user_id === teacherId);
      const emailMatch = teacherEmail && t.email && t.email.trim().toLowerCase() === teacherEmail.trim().toLowerCase();
      const nameMatch = teacherName && t.full_name && t.full_name.trim().toLowerCase() === teacherName.trim().toLowerCase();

      if (idMatch || emailMatch || nameMatch) {
        if (t.id) matchingTeacherIds.add(t.id);
        if (t.user_id) matchingTeacherIds.add(t.user_id);
        if (t.email) matchingEmails.add(t.email.trim().toLowerCase());
        if (t.full_name) matchingNames.add(t.full_name.trim().toLowerCase());
        if (t.subject) {
          t.subject.split(/[,;/]+/).forEach((s: string) => {
            const clean = s.trim();
            if (clean) teacherDirectSubjects.push(clean);
          });
        }
      }
    });

    // Match in roster table
    rosterList.forEach((r: any) => {
      const idMatch = teacherId && (r.id === teacherId || r.profile_id === teacherId);
      const emailMatch =
        (teacherEmail && r.email && r.email.trim().toLowerCase() === teacherEmail.trim().toLowerCase()) ||
        (r.email && matchingEmails.has(r.email.trim().toLowerCase()));
      const nameMatch = teacherName && r.full_name && r.full_name.trim().toLowerCase() === teacherName.trim().toLowerCase();

      if ((idMatch || emailMatch || nameMatch) && r.role === 'teacher') {
        if (r.id) matchingTeacherIds.add(r.id);
        if (r.profile_id) matchingTeacherIds.add(r.profile_id);
        if (r.email) matchingEmails.add(r.email.trim().toLowerCase());
        if (Array.isArray(r.class_ids)) {
          r.class_ids.forEach((cid: string) => rosterClassIds.add(cid));
        }
      }
    });

    // Match in class_offerings
    const matchedOfferings = allOfferings.filter((o: any) => {
      const offeringTeacherId = o.teacher_id || o.teacher?.id;
      const isIdMatch = offeringTeacherId && matchingTeacherIds.has(offeringTeacherId);
      const isRosterAssigned = rosterClassIds.has(o.id);
      return isIdMatch || isRosterAssigned;
    });

    const subjectSet = new Set<string>();
    const gradeSet = new Set<string>();
    let hasIelts = false;

    // Process matched offerings
    matchedOfferings.forEach((o: any) => {
      const board = String(o.board_id || o.board || o.class?.board_id || '').trim().toLowerCase();
      const rawSub = String(o.subject_name || o.subject?.name || o.subject || '').trim();
      const subLower = rawSub.toLowerCase();
      const grade = String(o.class?.grade || o.grade || '').trim();

      if (board === 'ielts' || subLower.includes('ielts')) {
        hasIelts = true;
        subjectSet.add('IELTS Preparation');
      } else if (rawSub) {
        subjectSet.add(rawSub);
      }

      if (grade) {
        gradeSet.add(grade);
      }

      result.pairs.push({
        grade,
        subject: rawSub || (board === 'ielts' ? 'IELTS Preparation' : ''),
        board,
      });
    });

    // Also include subjects directly assigned on teacher record
    teacherDirectSubjects.forEach((s) => {
      const sLower = s.toLowerCase();
      if (sLower.includes('ielts')) {
        hasIelts = true;
        subjectSet.add('IELTS Preparation');
      } else {
        subjectSet.add(s);
      }
    });

    result.subjects = Array.from(subjectSet);
    result.normalizedSubjects = Array.from(subjectSet).map((s) => s.trim().toLowerCase());
    result.grades = Array.from(gradeSet).sort((a, b) => Number(a) - Number(b));
    result.hasIelts = hasIelts;
    result.isAssigned = result.subjects.length > 0;

    return result;
  } catch (err) {
    if (reportLoadFailure) throw err;
    console.warn('[getTeacherAssignedScope] error:', err);
    return result;
  }
}

/** Teacher: get tests assigned to teacher strictly matching their assigned subjects and classes */
export async function getTestsForTeacher(
  teacherId?: string,
  teacherEmail?: string,
  teacherName?: string
): Promise<TestPaper[]> {
  if (!teacherId && !teacherEmail && !teacherName) return [];
  try {
    const [scope, allTests] = await Promise.all([
      getTeacherAssignedScope(teacherId, teacherEmail, teacherName),
      getAllTests(),
    ]);

    if (!scope.isAssigned || allTests.length === 0) return [];

    // Filter strictly: test MUST match one of the teacher's assigned subjects
    return allTests.filter((t) => {
      return isSubjectAuthorizedForTeacher(t.subject, scope, t.board || undefined, t.grade || undefined);
    });
  } catch (err) {
    console.warn('[getTestsForTeacher] error:', err);
    return [];
  }
}

/** Upload test paper file to cloud storage via /api/tests/upload */
export async function uploadTestPaperToR2(
  file: File,
  payload: {
    title: string;
    instructions?: string;
    board?: string;
    subject: string;
    grade: string;
    stream: string;
    total_marks: number;
    due_date: string;
    teacher_id?: string | null;
    teacher_name: string;
    uploaded_by?: string | null;
    uploaded_by_name?: string | null;
    file_type?: 'pdf' | 'image' | 'doc';
  },
  onProgress?: (pct: number) => void
): Promise<any> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token || '';

  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('title', payload.title);
    if (payload.instructions) formData.append('instructions', payload.instructions);
    if (payload.board) formData.append('board', payload.board);
    formData.append('subject', payload.subject);
    formData.append('grade', payload.grade);
    formData.append('stream', payload.stream || 'all');
    formData.append('total_marks', String(payload.total_marks || 100));
    formData.append('due_date', payload.due_date);
    if (payload.teacher_id) formData.append('teacher_id', payload.teacher_id);
    formData.append('teacher_name', payload.teacher_name);
    if (payload.uploaded_by) formData.append('uploaded_by', payload.uploaded_by);
    if (payload.uploaded_by_name) formData.append('uploaded_by_name', payload.uploaded_by_name);
    formData.append('file_type', payload.file_type || 'pdf');

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/tests/upload');
    xhr.timeout = 45000; // 45s timeout guard against hung connections
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new Error('Invalid JSON response from test upload server.'));
        }
      } else {
        let errMsg = xhr.responseText;
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (parsed.error) errMsg = parsed.error;
        } catch {}
        if (xhr.status === 503 || xhr.status === 504 || (errMsg && /busy|timeout|remaining connection slots/i.test(errMsg))) {
          reject(new Error('The test server is currently busy with other uploads. Please wait a few seconds and retry.'));
        } else {
          reject(new Error(`Test upload failed (${xhr.status}): ${errMsg}`));
        }
      }
    };

    xhr.ontimeout = () => {
      reject(new Error('Upload timed out after 45 seconds. The server connection may be busy. Please check your connection and retry.'));
    };

    xhr.onerror = () => reject(new Error('Network error during test upload. Please verify your connection.'));
    xhr.send(formData);
  });
}

/** Teacher/Admin: delete a test paper */
export async function deleteTestPaper(
  testId: string,
  options?: { force?: boolean }
): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  let token = session?.access_token || '';
  if (!token) {
    const refreshed = await supabase.auth.refreshSession().catch(() => null);
    token = refreshed?.data?.session?.access_token || '';
  }

  if (!token) {
    throw new Error('Test delete failed: Unauthorized — missing sign-in token. Please sign in again.');
  }

  const qs = options?.force ? '?force=true&confirmed=true' : '';
  const response = await fetch(`/api/tests/del/${encodeURIComponent(testId)}${qs}`, {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!response.ok) {
    const errText = await response.text();
    let errMsg = `Could not delete test (HTTP ${response.status}).`;
    let parsed: any = null;
    try {
      parsed = JSON.parse(errText);
      if (parsed.error) errMsg = parsed.error;
    } catch {}
    const err: any = new Error(errMsg);
    err.status = response.status;
    err.code = parsed?.code;
    err.submissionCount = parsed?.submissionCount;
    err.answerCount = parsed?.answerCount;
    err.canForceDelete = parsed?.canForceDelete;
    throw err;
  }
}

/** Student: upload answer sheet file to cloud storage via /api/submissions/upload */
export async function uploadTestSubmissionToR2(
  file: File,
  payload: {
    test_id: string;
    student_name?: string;
    student_email?: string;
    grade?: string;
    stream?: string;
    subject?: string;
    file_type?: 'pdf' | 'image' | 'doc';
  },
  onProgress?: (pct: number) => void
): Promise<any> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token || '';

  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('test_id', payload.test_id);
    if (payload.student_name) formData.append('student_name', payload.student_name);
    if (payload.student_email) formData.append('student_email', payload.student_email);
    if (payload.grade) formData.append('grade', payload.grade);
    if (payload.stream) formData.append('stream', payload.stream);
    if (payload.subject) formData.append('subject', payload.subject);
    formData.append('file_type', payload.file_type || 'pdf');

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/submissions/upload');
    xhr.timeout = 45000;
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new Error('Invalid JSON response from submission server.'));
        }
      } else {
        let errMsg = xhr.responseText;
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (parsed.error) errMsg = parsed.error;
        } catch {}
        if (xhr.status === 503 || xhr.status === 504 || (errMsg && /busy|timeout/i.test(errMsg))) {
          reject(new Error('Submission server is temporarily busy. Please wait a moment and try again.'));
        } else {
          reject(new Error(`Submission upload failed (${xhr.status}): ${errMsg}`));
        }
      }
    };

    xhr.ontimeout = () => {
      reject(new Error('Submission upload timed out after 45 seconds. Please retry.'));
    };

    xhr.onerror = () => reject(new Error('Network error during submission upload.'));
    xhr.send(formData);
  });
}

/** Get all submissions for a specific test paper */
export async function getSubmissionsForTest(
  testId: string,
  teacherScope?: TeacherAssignedScope | null,
  reportLoadFailure = false
): Promise<TestSubmission[]> {
  try {
    if (teacherScope && teacherScope.isAssigned) {
      const { data: testData } = await (supabase as any)
        .from('tests')
        .select('id, subject, board, grade')
        .eq('id', testId)
        .maybeSingle();

      if (testData && !isSubjectAuthorizedForTeacher(testData.subject, teacherScope, testData.board || undefined, testData.grade || undefined)) {
        console.warn(`[getSubmissionsForTest] Unauthorized subject "${testData.subject}" for teacher`);
        return [];
      }
    }

    const [subsRes, profilesRes] = await Promise.all([
      (supabase as any).from('test_submissions').select('*').eq('test_id', testId).order('submitted_at', { ascending: false }),
      supabase.from('profiles').select('id, full_name, email:phone, phone, avatar_url')
    ]);

    if (subsRes.error) throw subsRes.error;
    const subs = subsRes.data || [];
    const profiles = profilesRes.data || [];
    const profileMap = new Map(profiles.map((p: any) => [p.id, p]));

    const merged = subs.map((s: any) => {
      const prof = profileMap.get(s.student_id);
      return {
        ...s,
        student_name: s.student_name || prof?.full_name || 'Student',
        student_email: s.student_email || prof?.phone || null,
        student: prof,
      };
    });

    return enrichSubmissionsUrls(merged);
  } catch (err) {
    if (reportLoadFailure) throw err;
    console.warn('[getSubmissionsForTest] error:', err);
    return [];
  }
}

/** Student: get all submissions submitted by a specific student */
export async function getSubmissionsForStudent(studentId: string, reportLoadFailure = false): Promise<TestSubmission[]> {
  try {
    const { data, error } = await (supabase as any)
      .from('test_submissions')
      .select('*, test:tests(*)')
      .eq('student_id', studentId)
      .order('submitted_at', { ascending: false });

    if (error) {
      if (reportLoadFailure) throw error;
      console.warn('[getSubmissionsForStudent] error:', error);
      return [];
    }

    if (reportLoadFailure && !Array.isArray(data)) throw new Error('Submission history unavailable');
    return await enrichSubmissionsUrls(data || []);
  } catch (err) {
    if (reportLoadFailure) throw err;
    console.warn('[getSubmissionsForStudent] catch:', err);
    return [];
  }
}

/** Teacher/Admin: grade a student test submission */
export async function gradeTestSubmission(
  submissionId: string,
  payload: {
    marks_obtained: number;
    max_marks?: number;
    teacher_feedback?: string;
    review: SubmissionReview;
  },
  options?: {
    teacherScope?: TeacherAssignedScope | null;
    teacherId?: string;
    role?: string;
  }
): Promise<TestSubmission> {
  const review = captureSubmissionReview(payload.review);
  if (!review || review.id !== submissionId) throw new Error('Refresh and review the answer sheet before grading.');
  // If teacher, perform pre-flight subject authorization check
  if (options?.role === 'teacher' && options?.teacherScope) {
    try {
      const { data: subData } = await (supabase as any)
        .from('test_submissions')
        .select('*, test:tests(*)')
        .eq('id', submissionId)
        .maybeSingle();

      const subSubject = subData?.subject || subData?.test?.subject;
      if (subSubject && !isSubjectAuthorizedForTeacher(subSubject, options.teacherScope, subData?.test?.board, subData?.grade || subData?.test?.grade)) {
        throw new Error(`Unauthorized: You are not assigned to grade submissions for subject "${subSubject}".`);
      }
    } catch (checkErr: any) {
      if (checkErr.message?.includes('Unauthorized')) {
        throw checkErr;
      }
    }
  }

  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token || '';

  const response = await fetch('/api/submissions/grade', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      submission_id: submissionId,
      review,
      marks_obtained: payload.marks_obtained,
      max_marks: payload.max_marks,
      teacher_feedback: payload.teacher_feedback,
      teacher_id: options?.teacherId,
      role: options?.role,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    let errMsg = errText;
    try {
      const parsed = JSON.parse(errText);
      if (parsed.error) errMsg = parsed.error;
    } catch {}
    throw new Error(`Grading failed: ${errMsg}`);
  }

  const result = (await response.json()) as any;
  const saved = result.submission;
  if (saved?.id !== submissionId || saved.test_id !== review.test_id || saved.student_id !== review.student_id ||
      submissionFileReviewKey(saved) !== submissionFileReviewKey(review) || saved.status !== 'graded' ||
      Number(saved.marks_obtained) !== payload.marks_obtained) throw new Error('Grade not confirmed. Refresh before grading again.');
  return saved;
}

/** Download test paper blob */
export async function downloadTestBlob(test: TestPaper, onProgress?: (progress: number) => void): Promise<void> {
  if (!test.id) throw new Error('Test ID is required.');
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token || '';

  const dlUrl = `/api/tests/dl/${test.id}`;
  const response = await fetch(dlUrl, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (!response.ok) throw new Error(`Download fetch failed with status ${response.status}`);

  const blob = await response.blob();
  if (onProgress) onProgress(100);

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  const cleanTitle = (test.title || 'test_paper').replace(/[^a-zA-Z0-9_\-\.]/g, '_');
  link.download = `${cleanTitle}.${test.file_type === 'pdf' ? 'pdf' : 'jpg'}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(objectUrl);
}

/** Download student submission answer sheet blob */
export async function downloadSubmissionBlob(sub: TestSubmission, onProgress?: (progress: number) => void): Promise<void> {
  if (!sub.id) throw new Error('Submission ID is required.');
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token || '';

  const dlUrl = `/api/submissions/dl/${sub.id}${submissionFileReviewQuery(sub)}`;
  const response = await fetch(dlUrl, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (!response.ok) throw new Error(response.status === 409 ? 'Answer sheet changed. Refresh and review again.' : `Download fetch failed with status ${response.status}`);

  const blob = await response.blob();
  if (onProgress) onProgress(100);

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  const cleanName = (sub.student_name || 'student').replace(/[^a-zA-Z0-9_\-\.]/g, '_');
  const ext = response.headers.get('content-disposition')?.match(/\.(pdf|docx?|png|jpe?g)"?$/i)?.[1]
    || ({'application/pdf':'pdf','image/png':'png','application/msword':'doc','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx'} as Record<string,string>)[blob.type] || 'jpg';
  link.download = cleanName + '_answer_sheet.' + ext;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(objectUrl);
}

// =============================================================================
// ADMIN: dashboard counts (fast COUNT queries)
// =============================================================================

export async function getDashboardCounts(): Promise<{
  students: number; teachers: number; offerings: number; admins: number; announcements: number;
}> {
  const [studentsRes, teachersRes, offeringsRes, adminProfilesRes, adminRosterRes, announcementsRes] = await Promise.all([
    supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'student'),
    supabase.from('teachers').select('id', { count: 'exact', head: true }),
    supabase.from('class_offerings').select('id', { count: 'exact', head: true }),
    supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'admin'),
    supabase.from('roster').select('id', { count: 'exact', head: true }).eq('role', 'admin'),
    supabase.from('announcements').select('id', { count: 'exact', head: true })
  ]);
  for (const result of [studentsRes, teachersRes, offeringsRes, adminProfilesRes, adminRosterRes, announcementsRes]) {
    if (result.error) throw result.error;
    if (result.count == null) throw new Error('Dashboard count unavailable');
  }
  return {
    students: studentsRes.count ?? 0,
    teachers: teachersRes.count ?? 0,
    offerings: offeringsRes.count ?? 0,
    admins: Math.max(adminProfilesRes.count ?? 0, adminRosterRes.count ?? 0),
    announcements: announcementsRes.count ?? 0,
  };
}

// =============================================================================
// ROSTER PROVISIONING
// =============================================================================

function normalizeCanonicalEmail(email?:string|null):string {return email?.trim().toLowerCase()||'';}

export async function getAllRoster():Promise<RosterEntry[]>{
 const [rosterEntries,profiles,teachers,rawOfferings]=await Promise.all([
  readCompleteDirectory<RosterEntry>((from,to)=>(supabase as any).from('roster').select('*',{count:'exact'}).order('id').range(from,to)),
  readCompleteDirectory<Profile>((from,to)=>supabase.from('profiles').select('*',{count:'exact'}).order('id').range(from,to)),
  readCompleteDirectory<Teacher>((from,to)=>supabase.from('teachers').select('*',{count:'exact'}).order('id').range(from,to)),
  readCompleteDirectory<{id:string;teacher_id:string|null}>((from,to)=>(supabase as any).from('class_offerings').select('id,teacher_id',{count:'exact'}).order('id').range(from,to))
 ]);
 const all=rosterEntries.map(r=>({...r}));
 const byProfile=new Map(all.filter(r=>r.profile_id).map(r=>[r.profile_id!,r]));
 for(const p of profiles){
  const entry=byProfile.get(p.id);
  if(entry){
   if(!(entry.role==='teacher'&&p.role==='student'))entry.role=p.role||entry.role;
   entry.full_name=p.full_name||entry.full_name;
   if(p.class_id&&!entry.class_ids.includes(p.class_id))entry.class_ids=[...entry.class_ids,p.class_id];
  }else{
   const x:RosterEntry={id:p.id,email:'No linked roster email',full_name:p.full_name||'Unnamed Account',role:p.role||'student',class_ids:p.class_id?[p.class_id]:[],profile_id:p.id,suspended:false,created_at:p.created_at||new Date().toISOString(),unlinked_teacher_profile:p.role==='teacher'};
   all.push(x);byProfile.set(p.id,x);
  }
 }
 for(const t of teachers){
  if(t.directory_archived_at)continue;
  const email=normalizeCanonicalEmail(t.email);
  const candidates=all.filter(r=>r.role==='teacher'&&email&&normalizeCanonicalEmail(r.email)===email&&(!t.user_id||!r.profile_id||r.profile_id===t.user_id));
  const byId=t.user_id?byProfile.get(t.user_id):profiles.some(p=>p.id===t.id&&p.role==='teacher')?byProfile.get(t.id):undefined;
  const e=(byId?.role==='teacher'?byId:undefined)||(candidates.length===1?candidates[0]:undefined);
  const assigned=rawOfferings.filter(o=>o.teacher_id===t.id).map(o=>o.id);
  if(e){
   e.full_name=t.full_name||e.full_name;e.unlinked_teacher_profile=false;
   if(email&&e.email==='No linked roster email')e.email=email;
   if(t.user_id&&!e.profile_id)e.profile_id=t.user_id;
   e.class_ids=[...new Set([...(e.class_ids||[]),...assigned])];
  }else all.push({id:t.id,email:email||'No linked roster email',full_name:t.full_name||'Teacher',role:'teacher',class_ids:assigned,profile_id:t.user_id||null,suspended:!t.is_active,created_at:t.created_at||new Date().toISOString(),unlinked_teacher_directory:!t.user_id&&!email&&!profiles.some(p=>p.id===t.id)});
 }
 return all;
}

export async function addRosterEntry(
  email: string,
  fullName: string,
  role: 'student' | 'teacher',
  classIds: string[],
  phone?: string
): Promise<RosterEntry> {
  if(role!=='teacher')throw new Error('Pre-provisioning of students is not allowed.');
  const normalizedEmail=email.trim().toLowerCase();
  const name=fullName.trim();
  if(!name||!/^\S+@\S+\.\S+$/.test(normalizedEmail))throw new Error('A valid teacher name and email are required.');
  const {data: result,error}=await (supabase as any).rpc('prepare_teacher_account',{
    p_email:normalizedEmail,p_full_name:name,p_offering_ids:[...new Set(classIds)],
    p_phone:phone?.trim()||null
  });
  if(error || !result?.saved || !result.roster_id || !result.teacher_id)throw error||new Error('Teacher preparation was not confirmed.');
  const {data: entry,error: readError}=await (supabase as any).from('roster').select('*').eq('id',result.roster_id).single();
  if(readError||entry?.role!=='teacher'||entry?.email?.trim().toLowerCase()!==normalizedEmail)throw new Error('Teacher account saved, but its roster receipt is unavailable. Refresh before retrying.');
  return {...entry,staff_preparation_pending:result.needs_admin_confirmation===true} as RosterEntry;
}

export async function updateRosterEntry(
  rosterId: string,
  classIds: string[],
  _explicitTeacherId?: string
): Promise<void> {
  const ids=[...new Set(classIds.filter(Boolean))].sort();
  const {data,error}=await (supabase as any).rpc('save_teacher_roster_assignments',{p_roster_id:rosterId,p_offering_ids:ids});
  if(error) throw new Error(error.message || 'Assignment transaction unavailable.');
  if(data?.saved!==true || !data.teacher_id || JSON.stringify(data.offering_ids)!==JSON.stringify(ids)) throw new Error('Teacher assignment transaction was not confirmed.');

}

/** Enrollment expansion only; backend rejects removals. */
export async function saveStudentRosterAcademics(input: {
 rosterId:string;profileId:string;name:string;boardId:string;classId:string;streamId:string;planType:'all'|'custom';subjects:string[];
}): Promise<void> {
 const {data,error}=await (supabase as any).rpc('save_student_roster_academics',{
    p_roster_id:input.rosterId,p_expected_profile_id:input.profileId,p_name:input.name,
    p_board_id:input.boardId,p_class_id:input.classId,p_stream_id:input.streamId || null,
    p_plan_type:input.planType,p_subjects:input.planType==='custom'?input.subjects:[],
 });
 if(error) throw new Error(error.message || 'Academic transaction unavailable.');
 if(data?.saved!==true || data.profile_id!==input.profileId || !Array.isArray(data.offering_ids) || !data.offering_ids.length) throw new Error('Academic transaction was not confirmed.');
}

type ExpectedRosterIdentity = Pick<RosterEntry, 'role' | 'profile_id'>;

/** Resolve exact roster rows only; never create an account as an access side effect. */
async function requireExactRoster(rosterId: string, expected?: ExpectedRosterIdentity) {
  const {data,error}=await (supabase as any).from('roster').select('id,role,profile_id').eq('id',rosterId).maybeSingle();
  if(error || !data || data.id!==rosterId || data.role==='admin' ||
     (expected && (data.role!==expected.role || (data.profile_id??null)!==(expected.profile_id??null)))) {
    throw new Error('Roster identity could not be verified. Refresh and select the account again.');
  }
  if(data.profile_id){
    const {data:profile,error:profileError}=await (supabase as any).from('profiles').select('id,role').eq('id',data.profile_id).maybeSingle();
    if(profileError||profile?.id!==data.profile_id||profile.role!==data.role)throw new Error('Linked account role could not be verified.');
  }
  return data;
}
function exactRosterWrite(entry:any,payload:Record<string,unknown>) {
  const query=(supabase as any).from('roster').update(payload).eq('id',entry.id).eq('role',entry.role);
  return (entry.profile_id ? query.eq('profile_id',entry.profile_id) : query.is('profile_id',null));
}
export async function toggleRosterAccess(rosterId:string,suspended:boolean,expected?:ExpectedRosterIdentity):Promise<void> {
  const entry=await requireExactRoster(rosterId,expected);
  const {data,error}=await exactRosterWrite(entry,{suspended}).select('id,suspended').single();
  if(error || data?.id!==entry.id || data.suspended!==suspended) throw new Error('Roster access change was not confirmed. Refresh before retrying.');
}
/** Teacher directory actions resolve exact linked staff IDs, never a matching email. */
export async function setTeacherAccountAccess(teacherId:string,expectedUserId:string|null,suspended:boolean):Promise<void> {
  const {data:t,error}=await (supabase as any).from('teachers').select('id,user_id,directory_archived_at').eq('id',teacherId).maybeSingle();
  if(error||t?.id!==teacherId||t.directory_archived_at||(t.user_id??null)!==expectedUserId)throw new Error('Teacher identity changed. Refresh before changing access.');
  let entry:any;
  if(t.user_id){
    const {data:rows,error:rosterError}=await (supabase as any).from('roster').select('id,profile_id,role').eq('profile_id',t.user_id);
    if(rosterError||!Array.isArray(rows)||rows.length!==1||rows[0].role!=='teacher'||rows[0].profile_id!==t.user_id)throw new Error('Teacher roster link is missing or ambiguous. Refresh or prepare the teacher first.');
    entry=rows[0];
  }else{
    const {data:prepared,error:preparedError}=await(supabase as any).from('prepared_teacher_accounts').select('teacher_id,roster_id,bound_auth_id').eq('teacher_id',teacherId).maybeSingle();
    if(preparedError||prepared?.teacher_id!==teacherId||!prepared.roster_id||prepared.bound_auth_id)throw new Error('Teacher link is unverified. Prepare or archive this directory entry first.');
    entry=await requireExactRoster(prepared.roster_id,{role:'teacher',profile_id:null});
  }
  await toggleRosterAccess(entry.id,suspended,{role:'teacher',profile_id:entry.profile_id??null});
  const write=(supabase as any).from('teachers').update({is_active:!suspended}).eq('id',teacherId).is('directory_archived_at',null);
  const {data:saved,error:writeError}=await (t.user_id?write.eq('user_id',t.user_id):write.is('user_id',null)).select('id,is_active').single();
  if(writeError||saved?.id!==teacherId||saved.is_active!==!suspended)throw new Error('Roster access was saved, but teacher directory access was not confirmed. Refresh and retry.');
}
export async function toggleFeeSuspension(rosterId:string,feeSuspended:boolean,expected?:ExpectedRosterIdentity):Promise<void> {
  const entry=await requireExactRoster(rosterId,expected);
  if(entry.role!=='student')throw new Error('Billing access applies only to students.');
  const payload=feeSuspended?{fee_suspended:true}:{fee_suspended:false,awaiting_termination:false};
  const {data,error}=await exactRosterWrite(entry,payload).select('id,fee_suspended,awaiting_termination').single();
  if(error || data?.id!==entry.id || data.fee_suspended!==feeSuspended || (!feeSuspended && data.awaiting_termination)) throw new Error('Fee suspension change was not confirmed. Refresh before retrying.');
}
export async function requestAccountTermination(profileId:string):Promise<void> {
  const {data,error}=await (supabase as any).from('roster').select('id,role,profile_id').eq('profile_id',profileId).eq('role','student');
  if(error || !Array.isArray(data) || data.length!==1 || data[0].profile_id!==profileId || data[0].role!=='student')throw new Error('Student roster could not be verified. Contact support before requesting termination.');
  const entry=data[0];
  const {data:saved,error:writeError}=await exactRosterWrite(entry,{awaiting_termination:true}).select('id,awaiting_termination').single();
  if(writeError || saved?.id!==entry.id || saved.awaiting_termination!==true)throw new Error('Termination request was not saved. Please retry or contact support.');
}
/** Revalidate the selected student and its stable link, never email-match or provision profiles. */
export async function requireRosterStudentProfile(entry:Pick<RosterEntry,'id'|'role'|'profile_id'>):Promise<string> {
  if(entry.role!=='student'||!entry.profile_id)throw new Error('Student profile is not linked. Refresh before changing payment.');
  const {data:profile,error:profileError}=await (supabase as any).from('profiles').select('id,role').eq('id',entry.profile_id).maybeSingle();
  if(profileError || profile?.id!==entry.profile_id || profile.role!=='student')throw new Error('Student profile could not be verified.');
  const {data:rows,error}=await (supabase as any).from('roster').select('id,role,profile_id').eq('profile_id',entry.profile_id);
  if(error || !Array.isArray(rows) || rows.length!==1 || rows[0].id!==entry.id || rows[0].role!=='student' || rows[0].profile_id!==entry.profile_id)throw new Error('Student roster link changed or is ambiguous. Refresh before changing payment.');
  return profile.id;
}

/** Remove only an exact, explicitly confirmed, unused roster placeholder. */
export async function deleteRosterEntry(entry:Pick<RosterEntry,'id'|'role'|'profile_id'|'email'|'full_name'>, confirmedName:string):Promise<void>{
  if(entry.role==='admin'||entry.profile_id||!confirmedName.trim()||confirmedName.trim().toLowerCase()!==entry.full_name.trim().toLowerCase())throw new Error('Only unlinked placeholders with matching confirmed names can be removed. Suspend linked accounts instead.');
  const {data,error}=await (supabase as any).rpc('remove_empty_roster_entry',{
    p_roster_id:entry.id,p_expected_role:entry.role,p_expected_profile_id:entry.profile_id??null,
    p_expected_email:entry.email,p_confirmed_name:confirmedName
  });
  if(error)throw new Error(error.message||'Roster removal unavailable. Refresh before retrying.');
  if(data?.removed!==true||data.roster_id!==entry.id||data.role!==entry.role)throw new Error('Roster removal was not confirmed. Refresh before retrying.');
}

/** Read the institution's actual roster ID. Never infer it from an auth UID. */
export async function getStudentIdForProfile(profileId: string, email?: string): Promise<string> {
  if (!profileId) return '';
  const isUuid = /^[0-9a-f-]{36}$/i.test(profileId);
  const roster = () => (supabase as any).from('roster').select('id');
  // Prefer the stable account relationship; only fall back to a verified auth email.
  let { data, error } = await roster().eq('profile_id', profileId).maybeSingle();
  if (error) throw error;
  if (!data?.id && email?.trim()) {
    ({ data, error } = await roster().eq('email', email.trim().toLowerCase()).maybeSingle());
    if (error) throw error;
  }
  if (!data?.id && !isUuid && /^\d+$/.test(profileId)) {
    ({ data, error } = await roster().eq('id', profileId).maybeSingle());
    if (error) throw error;
  }
  if (!data?.id) return '';
  const id = String(data.id);
  return id.includes('-') ? id.slice(0, 8) : id;
}

// =============================================================================
// FEE SYSTEM FUNCTIONS
// =============================================================================

export interface LiveGradeFee {
  class_id: string;
  board_id: string;
  grade: string;
  amount: number;
  payment_instructions: string;
  whatsapp_number: string;
}

/**
 * Fetches all live fee configurations in a single query across all classes and boards.
 * Bypasses all client-side caches to provide immediate fresh pricing data.
 */
export async function getAllLiveFeeConfigs(): Promise<{
  byKey: Record<string, number>;
  byClassId: Record<string, LiveGradeFee>;
  list: LiveGradeFee[];
}> {
  const { data, error } = await (supabase as any)
    .from('fee_configs')
    .select('amount, payment_instructions, whatsapp_number, class_id, classes:classes(id, grade, display_name, board_id)');

  const byKey: Record<string, number> = {};
  const byClassId: Record<string, LiveGradeFee> = {};
  const list: LiveGradeFee[] = [];

  if (!error && Array.isArray(data)) {
    data.forEach((row: any) => {
      const cls = row.classes;
      const amt = typeof row.amount === 'number' ? row.amount : parseInt(row.amount, 10) || 0;
      if (cls && amt > 0) {
        const item: LiveGradeFee = {
          class_id: cls.id,
          board_id: cls.board_id,
          grade: String(cls.grade),
          amount: amt,
          payment_instructions: row.payment_instructions,
          whatsapp_number: row.whatsapp_number,
        };
        byKey[`${cls.board_id}-${cls.grade}`] = amt;
        if (cls.board_id === 'fbise') {
          byKey[String(cls.grade)] = amt;
        }
        if (cls.display_name) {
          const normName = String(cls.display_name).trim().toLowerCase();
          byKey[`${cls.board_id}-${normName.replace(/\s+/g, '-')}`] = amt;
          byKey[`${cls.board_id}-${cls.display_name}`] = amt;
          byKey[cls.display_name] = amt;
          byKey[normName] = amt;
        }
        byClassId[cls.id] = item;
        list.push(item);
      }
    });
  }

  return { byKey, byClassId, list };
}

export async function getFeeConfig(classId: string): Promise<any | null>{
 if(!classId)return null;
 const {data,error}=await (supabase as any).from('fee_configs').select('*').eq('class_id',classId).limit(2);
 if(error||!Array.isArray(data)||data.length>1)throw new Error(error?.message||'Class fee configuration is ambiguous or unavailable.');
 const row=data[0];
 if(!row)return null;
 // Preserve the already deployed correction of the known legacy typo.
 return {...row,payment_instructions:typeof row.payment_instructions==='string'?row.payment_instructions.replace(/033353292094/g,'03335292094'):row.payment_instructions};
}
export async function getUniversalFeeConfig(): Promise<any | null>{
 const {data,error}=await (supabase as any).from('fee_configs').select('*').is('class_id',null).limit(2);
 if(error||!Array.isArray(data)||data.length>1)throw new Error(error?.message||'Universal payment configuration is ambiguous or unavailable.');
 return data[0]||null;
}

/** Resolve live fee configuration for a given grade / class with single source of truth resolution */
export async function resolveGradeFeeConfig(
  grade: string,
  classId?: string | null,
  boardId?: string,
  streamName?: string,
  studentId?: string
): Promise<{
  amount: number;
  original_amount?: number;
  explanation_label?: string;
  payment_instructions: string;
  whatsapp_number: string;
  paymentDetailsVerified:boolean;
  paymentDetailsMessage:string;
  plan_type?: 'custom' | 'all';
  subjects?: string[];
  per_subject_fee?: number;
}> {
  let targetClassId = classId;
  const targetBoard = boardId || 'fbise';
  if (!targetClassId) {
    const isIelts = targetBoard === 'ielts' || grade === 'IELTS' || grade === 'ielts';
    if (isIelts && streamName) {
      const isGt = streamName.toLowerCase().includes('general') || streamName.toLowerCase().includes('gt');
      const { data: clsData } = await (supabase as any)
        .from('classes')
        .select('id')
        .eq('board_id', 'ielts')
        .ilike('display_name', isGt ? '%General%' : '%Academic%')
        .limit(1);
      if (clsData?.[0]?.id) targetClassId = clsData[0].id;
    }
    if (!targetClassId) {
      const { data: clsData } = await (supabase as any)
        .from('classes')
        .select('id')
        .eq('board_id', targetBoard)
        .eq('grade', grade)
        .limit(1);
      if (clsData?.[0]?.id) targetClassId = clsData[0].id;
    }
  }

  let amount: number | null = null;
  let classConfig: any = null;
  let classReadOK=true;
  if (targetClassId) {
    try{classConfig=await getFeeConfig(targetClassId);}catch{classReadOK=false;}
    if (classConfig && typeof classConfig.amount === 'number' && classConfig.amount > 0) {
      amount = classConfig.amount;
    }
  }

  let config:any=null;let universalReadOK=true;
  try{config=await getUniversalFeeConfig();}catch{universalReadOK=false;}
  if ((amount === null || amount <= 0) && config && typeof config.amount === 'number' && config.amount > 0) {
    amount = config.amount;
  }
  if (amount === null || amount <= 0) {
    if (targetBoard === 'ielts' || grade === 'IELTS' || grade === 'ielts') {
      const isGt = streamName && (streamName.toLowerCase().includes('general') || streamName.toLowerCase().includes('gt'));
      amount = isGt || grade === '12' ? 3000 : 2500;
    } else if (targetBoard === 'alevel') {
      amount = 6500;
    } else if (targetBoard === 'olevel') {
      amount = 5000;
    } else {
      const fallbackPrice = ['11', '12'].includes(grade) ? 4000 : 3000;
      amount = fallbackPrice;
    }
  }

  const destination=resolveVerifiedPaymentDestination(config,classConfig,universalReadOK,classReadOK);

  let finalAmount = amount;
  let planType: 'custom' | 'all' = 'all';
  let studentSubjects: string[] | undefined = undefined;
  let perSubFee: number | undefined = undefined;

  if (studentId) {
    try {
      const plan = await getStudentSubjectPlan(studentId);
      const isCambridge = targetBoard === 'alevel' || targetBoard === 'olevel';

      let effectiveSubjects = (plan?.subjects && plan.subjects.length > 0) ? plan.subjects : null;
      let effectivePlanType = plan?.plan_type || (isCambridge ? 'custom' : 'all');

      if (!effectiveSubjects) {
        // Fallback: check profile in database
        const { data: prof } = await (supabase as any)
          .from('profiles')
          .select('subjects, plan_type')
          .eq('id', studentId)
          .maybeSingle();
        if (prof?.subjects && Array.isArray(prof.subjects) && prof.subjects.length > 0) {
          effectiveSubjects = prof.subjects;
          effectivePlanType = prof.plan_type || (isCambridge ? 'custom' : 'all');
        }
      }

      if ((effectivePlanType === 'custom' || isCambridge) && Array.isArray(effectiveSubjects) && effectiveSubjects.length > 0) {
        const settings = await getSubjectPricingSettings();
        perSubFee = targetBoard === 'alevel' ? 6500 : targetBoard === 'olevel' ? 5000 : settings.per_subject_fee;
        studentSubjects = effectiveSubjects;
        const feeCalc = calculateSubjectEnrollmentFee({
          baseClassFee: amount,
          selectedSubjects: effectiveSubjects,
          perSubjectFee: perSubFee,
          threshold: settings.auto_upgrade_threshold,
          boardId: targetBoard,
        });
        finalAmount = feeCalc.fee;
        planType = feeCalc.plan_type;
      }
    } catch (err) {
      console.warn('[db:resolveGradeFeeConfig] Custom subject plan resolution notice:', err);
    }
  }

  return {
    amount: finalAmount,
    original_amount: finalAmount,
    explanation_label: `Standard tuition fee: PKR ${finalAmount.toLocaleString()}`,
    ...destination,
    plan_type: planType,
    subjects: studentSubjects,
    per_subject_fee: perSubFee,
  };
}

export async function saveFeeConfig(
  classId: string,
  amount: number,
  paymentInstructions: string,
  whatsappNumber: string
): Promise<void> {
  const { error } = await (supabase as any)
    .from('fee_configs')
    .upsert({
      class_id: classId,
      amount,
      payment_instructions: paymentInstructions,
      whatsapp_number: whatsappNumber,
      updated_at: new Date().toISOString()
    }, { onConflict: 'class_id' });
  if (error) throw error;
}

export async function saveUniversalFeeConfig(paymentInstructions:string,whatsappNumber:string):Promise<void>{
 const instructions=paymentInstructions.trim();
 const phone=checkoutWhatsAppNumber(whatsappNumber);
 if(!instructions||!phone)throw new Error('Enter complete payment instructions and a valid verification number.');
 const existing=await getUniversalFeeConfig();
 const payload={payment_instructions:instructions,whatsapp_number:phone,updated_at:new Date().toISOString()};
 const tbl=(supabase as any).from('fee_configs');
 const query=existing?tbl.update(payload).eq('id',existing.id).is('class_id',null):tbl.insert({class_id:null,amount:0,...payload});
 const {data,error}=await query.select('id,class_id,payment_instructions,whatsapp_number').single();
 if(error||!data?.id||data.class_id!==null||data.payment_instructions!==instructions||data.whatsapp_number!==phone)throw new Error('Payment setup save was not confirmed. Refresh before retrying.');
}

export async function getFeeStatus(studentId: string): Promise<any | null> {
  if (!studentId) return null;
  const { data, error } = await (supabase as any)
    .from('fee_statuses')
    .select('*')
    .eq('student_id', studentId)
    .limit(1);
  if (error) throw error;
  return data?.[0] || (Array.isArray(data) ? data[0] : data) || null;
}

/** A review must use the exact pending row the administrator actually saw. */
export interface FeeReviewSnapshot {
 student_id:string; updated_at:string; proof_url:string|null; proof_uploaded_at:string|null;
}
export function captureFeeReview(row:any):FeeReviewSnapshot|null {
 if(row?.status!=='pending'||typeof row.student_id!=='string'||!row.student_id||typeof row.updated_at!=='string'||!row.updated_at)return null;
 return {student_id:row.student_id,updated_at:row.updated_at,proof_url:row.proof_url??null,proof_uploaded_at:row.proof_uploaded_at??null};
}
function requireFeeReview(studentId:string, expected:FeeReviewSnapshot|null|undefined):FeeReviewSnapshot {
 if(!expected||expected.student_id!==studentId||!expected.updated_at)throw new Error('Receipt review identity unavailable. Refresh before reviewing.');
 return expected;
}
export async function updateFeeStatus(
  studentId: string,
  status: 'unpaid' | 'pending' | 'paid',
  notes?: string,
  proofData?: {
    proof_url?: string;
    proof_filename?: string;
    proof_file_type?: string;
    proof_uploaded_at?: string;
    rejection_reason?: string | null;
  },
  expectedStatus?: string | null,
  expectedReceipt?:FeeReviewSnapshot
): Promise<{auditNoteSaved:boolean}> {
  // Backend flow: updates fee_statuses.
  const {data: existing, error: readError} = await (supabase as any).from('fee_statuses').select('*').eq('student_id', studentId).maybeSingle();
  if (readError) throw readError;
  if (expectedStatus!==undefined && (existing?.status??null)!==expectedStatus) throw new Error('Payment status changed. Refresh before changing it.');
  if(expectedReceipt){
    requireFeeReview(studentId,expectedReceipt);
    if(existing?.status!=='pending'||existing.updated_at!==expectedReceipt.updated_at||(existing.proof_url??null)!==expectedReceipt.proof_url||(existing.proof_uploaded_at??null)!==expectedReceipt.proof_uploaded_at)throw new Error('Receipt changed. Refresh and review the latest proof.');
  }
  if (status === 'pending' && ['pending','paid'].includes(existing?.status)) throw new Error('Payment already submitted. Refresh to see the current status.');
  const updatePayload: Record<string, any> = {
    status,
    updated_at: new Date().toISOString(),
  };

  if (proofData?.proof_url !== undefined) updatePayload.proof_url = proofData.proof_url;
  if (proofData?.proof_filename !== undefined) updatePayload.proof_filename = proofData.proof_filename;
  if (proofData?.proof_file_type !== undefined) updatePayload.proof_file_type = proofData.proof_file_type;
  if (proofData?.proof_uploaded_at !== undefined) updatePayload.proof_uploaded_at = proofData.proof_uploaded_at;
  if (proofData?.rejection_reason !== undefined) updatePayload.rejection_reason = proofData.rejection_reason;

  const table = (supabase as any).from('fee_statuses');
  let write = existing ? table.update(updatePayload).eq('student_id', studentId).eq('status', existing.status)
    : table.insert({student_id:studentId,...updatePayload});
  if(expectedReceipt){
    write=write.eq('updated_at',expectedReceipt.updated_at);
    write=expectedReceipt.proof_url===null?write.is('proof_url',null):write.eq('proof_url',expectedReceipt.proof_url);
    write=expectedReceipt.proof_uploaded_at===null?write.is('proof_uploaded_at',null):write.eq('proof_uploaded_at',expectedReceipt.proof_uploaded_at);
  }
  const {data:saved,error:writeError} = await write.select('*').single();
  if (writeError || saved?.status !== status || (expectedReceipt && saved?.student_id!==studentId) || (proofData?.proof_url && saved?.proof_url !== proofData.proof_url)) {
    throw new Error('Payment change was not confirmed. Refresh and check the receipt before retrying.');
  }
  // Status-change trigger remains authoritative; separately report a failed optional admin note.
  let auditNoteSaved=true;
  if(notes) {
    try {
      const {error}=await (supabase as any).from('fee_audit_trail').insert({
        student_id:studentId,status_from:existing?.status||'unpaid',status_to:status,
        notes,changed_at:new Date().toISOString()
      });
      if(error)auditNoteSaved=false;
    }catch{auditNoteSaved=false;}
  }
  return {auditNoteSaved};
}

/** Admin-only UI workflow: confirm paid status before clearing a linked fee lock. */
export async function clearPaidStudentFeeLock(studentId: string): Promise<void> {
  const payment=await getFeeStatus(studentId);
  if(payment?.status!=='paid') throw new Error('Payment status is not confirmed as paid.');
  const {data:entries,error}=await (supabase as any).from('roster').select('id,role,profile_id,fee_suspended,awaiting_termination').eq('profile_id',studentId).eq('role','student');
  if(error || !Array.isArray(entries) || entries.length>1) throw new Error('Payment saved; fee lock could not be verified. Review roster.');
  const entry=entries[0];
  if(!entry || (!entry.fee_suspended && !entry.awaiting_termination)) return;
  const {data,error:writeError}=await (supabase as any).from('roster').update({fee_suspended:false,awaiting_termination:false}).eq('id',entry.id).eq('profile_id',studentId).eq('role','student').select('id,fee_suspended,awaiting_termination').single();
  if(writeError || data?.id!==entry.id || data.fee_suspended || data.awaiting_termination) throw new Error('Payment saved; fee lock release could not be verified. Review roster.');
}

export async function reviewPendingPayment(studentId:string, status:'paid'|'unpaid',note:string,expected:FeeReviewSnapshot|null|undefined,proofData?:{rejection_reason?:string|null}):Promise<{auditNoteSaved:boolean}>{
 const reviewed=requireFeeReview(studentId,expected);
 return updateFeeStatus(studentId,status,note,proofData,'pending',reviewed);
}
export async function adminRejectPayment(
 studentId:string,rejectionReason:string,expected:FeeReviewSnapshot|null|undefined
):Promise<{auditNoteSaved:boolean;notificationSaved:boolean}>{
 const reason=rejectionReason.trim();
 if(!reason)throw new Error('A rejection reason is required.');
 const result=await reviewPendingPayment(studentId,'unpaid',`Payment proof rejected: ${reason}`,expected,{rejection_reason:reason});
 // Approval/rejection is durable independently of the optional delivery.
 const message='Your submitted fee proof was not approved: '+reason+'. Please review and submit a new receipt.';
 let notificationSaved=false;
 try {
  const {error}=await (supabase as any).from('notifications').insert({
   recipient_id:studentId,user_id:studentId,title:'Payment verification update',message,body:message,
   type:'announcement',severity:'normal',is_read:false
  });
  // Production RLS permits admin INSERT but only the recipient can SELECT.
  // A successful INSERT response confirms persistence without requiring another user's read permission.
  notificationSaved=!error;
 }catch{}
 return {...result,notificationSaved};
}

export async function getPendingFeeStatuses(): Promise<any[]> {
  let rawData: any[] = [];
  try {
    const { data, error } = await (supabase as any)
      .from('fee_statuses')
      .select(`
        student_id,
        status,
        base_fee,
        discount_percent,
        discount_status,
        payable_amount,
        proof_url,
        proof_filename,
        proof_file_type,
        proof_uploaded_at,
        rejection_reason,
        updated_at,
        profiles!inner (
          id,
          full_name,
          phone,
          board_id,
          class_id,
          stream,
          stream_id,
          subjects,
          plan_type,
          enrollments (
            class_offerings (
              id,
              class:classes (
                id,
                grade,
                board:boards (
                  id,
                  name
                )
              ),
              subject:subjects (
                id,
                name
              )
            )
          )
        )
      `)
      .eq('status', 'pending');

    if (error) throw error;
    rawData = data || [];
  } catch (complexErr: any) {
    console.warn('[db:getPendingFeeStatuses] Complex join notice, falling back to simple select:', complexErr?.message);
    // Simple query fallback
    const { data: simpleData, error: simpleErr } = await (supabase as any)
      .from('fee_statuses')
      .select('*')
      .eq('status', 'pending');

    if (simpleErr) {
      console.error('[db:getPendingFeeStatuses] Database error on fee_statuses:', {
        message: simpleErr.message,
        code: simpleErr.code,
        details: simpleErr.details,
        hint: simpleErr.hint,
      });
      throw simpleErr;
    }

    if (simpleData && simpleData.length > 0) {
      const studentIds = simpleData.map((d: any) => d.student_id).filter(Boolean);
      const { data: profs } = await (supabase as any)
        .from('profiles')
        .select('id, full_name, phone, board_id, class_id, stream, stream_id, subjects, plan_type')
        .in('id', studentIds);

      const pMap = new Map<string, any>();
      (profs || []).forEach((p: any) => pMap.set(p.id, p));

      rawData = simpleData.map((row: any) => ({
        ...row,
        profiles: pMap.get(row.student_id) || {
          id: row.student_id,
          full_name: 'Student',
          phone: '',
          board_id: 'fbise',
          class_id: null
        }
      }));
    } else {
      rawData = [];
    }
  }

  // Concurrent lookups for single source of truth resolution:
  const [allFeeConfigsRes, allClassesRes, allPlans, pricingSettings, rosterRes, auditRes] = await Promise.all([
    (supabase as any).from('fee_configs').select('class_id, amount'),
    (supabase as any).from('classes').select('id, grade, board_id'),
    getAllStudentSubjectPlans().catch(() => ({})),
    getSubjectPricingSettings().catch(() => ({ per_subject_fee: 1000, auto_upgrade_threshold: 3 })),
    (supabase as any).from('roster').select('profile_id, email, full_name'),
    (supabase as any).from('fee_audit_trail').select('student_id, notes, changed_at').order('changed_at', { ascending: false }).limit(200),
  ]);

  const feeMap = new Map<string, number>();
  (allFeeConfigsRes.data || []).forEach((fc: any) => {
    if (fc.class_id && typeof fc.amount === 'number') {
      feeMap.set(fc.class_id, fc.amount);
    }
  });

  const classMap = new Map<string, { id: string; grade: string; board_id: string }>();
  (allClassesRes.data || []).forEach((c: any) => {
    if (c.id) {
      classMap.set(c.id, c);
    }
  });

  const emailMap = new Map<string, string>();
  (rosterRes.data || []).forEach((r: any) => {
    if (r.profile_id && r.email) {
      emailMap.set(r.profile_id, r.email);
    }
  });

  const latestAuditNotes = new Map<string, string>();
  (auditRes.data || []).forEach((a: any) => {
    if (a.student_id && a.notes && !latestAuditNotes.has(a.student_id)) {
      latestAuditNotes.set(a.student_id, a.notes);
    }
  });

  return (rawData || []).map((row: any) => {
    const studentId = row.student_id;
    const prof = row.profiles;
    const classOfferings = prof?.enrollments?.map((e: any) => e.class_offerings).filter(Boolean) || [];

    // Extract enrolled offering subjects
    const enrolledSubjects = Array.from(
      new Set(
        classOfferings
          .map((co: any) => co.subject?.name)
          .filter(Boolean)
      )
    ) as string[];

    // Grade and board determination
    const classId = prof?.class_id;
    const classObj = classId ? classMap.get(classId) : null;
    const rawBoard = ((prof?.board_id || classObj?.board_id || classOfferings[0]?.class?.board?.id || 'fbise') as string).toLowerCase() as BoardId;
    const boardDef = getBoardDef(rawBoard);
    const grade = classObj?.grade || classOfferings[0]?.class?.grade || '10';

    // Base class fee
    let baseFee = classId && feeMap.has(classId) ? feeMap.get(classId)! : null;
    if (baseFee === null || baseFee <= 0) {
      baseFee = ['11', '12'].includes(grade) ? 4000 : 3000;
    }

    // Determine student's active subjects & plan type
    const storedPlan = (allPlans as Record<string, any>)[studentId] || getStudentSubjectPlanSync(studentId);
    let activeSubjects: string[] = [];
    let planType: 'custom' | 'all' = 'all';

    const isCambridge = rawBoard === 'alevel' || rawBoard === 'olevel';

    if (storedPlan && Array.isArray(storedPlan.subjects) && storedPlan.subjects.length > 0) {
      activeSubjects = storedPlan.subjects.filter(Boolean);
      planType = storedPlan.plan_type || (isCambridge ? 'custom' : 'custom');
    } else if (prof?.subjects && Array.isArray(prof.subjects) && prof.subjects.length > 0) {
      activeSubjects = prof.subjects.filter(Boolean);
      planType = prof.plan_type || (isCambridge ? 'custom' : 'custom');
    } else if (isCambridge && enrolledSubjects.length > 0) {
      activeSubjects = enrolledSubjects;
      planType = 'custom';
    } else if (prof?.plan_type === 'custom' && enrolledSubjects.length > 0) {
      activeSubjects = enrolledSubjects;
      planType = 'custom';
    } else {
      activeSubjects = enrolledSubjects;
      planType = 'all';
    }

    // Fee calculation using the central calculateSubjectEnrollmentFee engine
    let calculatedClassFee = baseFee;
    if ((planType === 'custom' || isCambridge) && activeSubjects.length > 0) {
      const perSubRate = rawBoard === 'alevel' ? 6500 : rawBoard === 'olevel' ? 5000 : pricingSettings.per_subject_fee;
      const calc = calculateSubjectEnrollmentFee({
        baseClassFee: baseFee,
        selectedSubjects: activeSubjects,
        perSubjectFee: perSubRate,
        threshold: pricingSettings.auto_upgrade_threshold,
        boardId: rawBoard,
      });
      calculatedClassFee = calc.fee;
      planType = calc.plan_type;
    }

    const baseToUse = Number(row.base_fee) || calculatedClassFee;

    // Human-readable class name display (Clean: "Grade 9" not "Gr. Grade 9")
    const formattedGrade = formatGradeDisplay(grade, rawBoard);
    const gradeClean = formattedGrade.toLowerCase().startsWith('grade') ? formattedGrade : `Grade ${formattedGrade}`;
    let className = 'No Class';
    if (rawBoard === 'ielts') {
      className = `IELTS (${formattedGrade})`;
    } else if (planType === 'custom' && activeSubjects.length > 0) {
      className = `${boardDef.shortName} ${gradeClean} (${activeSubjects.length} ${activeSubjects.length === 1 ? 'Subject' : 'Subjects'})`;
    } else if (grade) {
      className = `${boardDef.shortName} ${gradeClean} (All Subjects)`;
    }

    let proofUrl = row.proof_url || null;
    let proofFilename = row.proof_filename || null;
    let proofFileType = row.proof_file_type || null;
    let proofUploadedAt = row.proof_uploaded_at || null;

    // Fallback: check if audit note contains receipt URL
    const latestNote = latestAuditNotes.get(studentId) || null;
    if (!proofUrl && latestNote) {
      const match = latestNote.match(/Receipt URL:\s*([^\s]+)/i) || latestNote.match(/(https?:\/\/[^\s]+|\/api\/fees\/[^\s]+)/i);
      if (match) {
        proofUrl = match[1];
        if (proofUrl.toLowerCase().includes('.pdf')) proofFileType = 'application/pdf';
        else proofFileType = 'image/jpeg';
        proofFilename = proofFilename || 'receipt';
        proofUploadedAt = proofUploadedAt || row.updated_at;
      }
    }

    return {
      student_id: studentId,
      review_snapshot: captureFeeReview(row),
      full_name: prof?.full_name || 'Unknown Student',
      email: emailMap.get(studentId) || '',
      phone: prof?.phone || '',
      status: row.status,
      proof_url: proofUrl,
      proof_filename: proofFilename,
      proof_file_type: proofFileType,
      proof_uploaded_at: proofUploadedAt,
      rejection_reason: row.rejection_reason || null,
      updated_at: row.updated_at,
      class_name: className,
      subjects: activeSubjects,
      plan_type: planType,
      grade,
      board_id: rawBoard,
      board_name: boardDef.name,
      submission_note: latestAuditNotes.get(studentId) || null,
      amount: baseToUse,
      original_amount: baseToUse,
      explanation_label: `Standard tuition fee: PKR ${baseToUse.toLocaleString()}`,
    };
  });
}

export async function getFeeAuditLogs(studentId: string): Promise<any[]> {
  if (!studentId) return [];
  const { data, error } = await (supabase as any)
    .from('fee_audit_trail')
    .select('*')
    .eq('student_id', studentId)
    .order('changed_at', { ascending: false });
  if (error) {
    console.warn('[db:getFeeAuditLogs] error:', error);
    return [];
  }
  return data || [];
}

export async function syncPricingToFeeConfigs(
  classIdOrBoard: string,
  amountOrGrade: number | string,
  maybeAmount?: number
): Promise<void> {
  let classId: string;
  let amount: number;

  if (typeof amountOrGrade === 'string' && typeof maybeAmount === 'number') {
    // Legacy fallback: called as syncPricingToFeeConfigs(board, grade, amount)
    const { data: clsRow, error: clsErr } = await (supabase as any)
      .from('classes')
      .select('id')
      .eq('board_id', classIdOrBoard)
      .eq('grade', amountOrGrade)
      .maybeSingle();
    if (clsErr) throw clsErr;
    if (!clsRow) return;
    classId = clsRow.id;
    amount = maybeAmount;
  } else if (typeof amountOrGrade === 'number') {
    // Direct robust call: called as syncPricingToFeeConfigs(classId, amount)
    classId = classIdOrBoard;
    amount = amountOrGrade;
  } else {
    throw new Error('[syncPricingToFeeConfigs] Invalid arguments');
  }

  amount = parseWholeRupee(amount);
  const { data: existing, error: configsError } = await (supabase as any)
    .from('fee_configs')
    .select('*')
    .eq('class_id', classId)
    .maybeSingle();

  if (configsError) throw configsError;

  const now=new Date().toISOString();
  const table=(supabase as any).from('fee_configs');
  let query:any;
  if(existing){
    query=table.update({amount,updated_at:now}).eq('id',existing.id).eq('class_id',classId);
  }else{
    const universal=await getUniversalFeeConfig();
    query=table.insert({class_id:classId,amount,payment_instructions:universal?.payment_instructions||'',whatsapp_number:universal?.whatsapp_number||'',updated_at:now});
  }
  const {data,error}=await query.select('id,class_id,amount').single();
  if(error||!data?.id||data.class_id!==classId||Number(data.amount)!==amount)throw new Error('Tuition rate save was not confirmed. Refresh before retrying.');
}

export interface ClassWithFeeConfig {
  id: string; // class_id
  board_id: string;
  grade: string;
  display_name: string;
  board_name: string;
  fee_config_id: string | null;
  amount: number;
  is_set: boolean;
  payment_instructions?: string;
  whatsapp_number?: string;
  updated_at?: string | null;
}

/**
 * Lists all classes across all boards joined with their respective fee_configs.
 * If a class does not yet have a fee_configs row, it returns is_set: false and amount: 0.
 */
export async function getClassesWithFeeConfigs(): Promise<ClassWithFeeConfig[]> {
  const [{ data: classesData, error: clsError }, { data: feeConfigsData, error: fcError }] = await Promise.all([
    (supabase as any).from('classes').select('*, board:boards(*)'),
    (supabase as any).from('fee_configs').select('*')
  ]);

  if (clsError) throw clsError;
  if (fcError) throw fcError;

  const feeMap = new Map<string, any>();
  (feeConfigsData || []).forEach((fc: any) => {
    if (fc.class_id) {
      feeMap.set(fc.class_id, fc);
    }
  });

  const universalConfig = (feeConfigsData || []).find((fc: any) => !fc.class_id) || null;

  const result: ClassWithFeeConfig[] = (classesData || []).map((cls: any) => {
    const fc = feeMap.get(cls.id);
    const hasConfig = !!fc;
    const amount = fc && typeof fc.amount === 'number' ? fc.amount : (fc?.amount ? Number(fc.amount) : 0);
    const boardName = cls.board?.name || getBoardDef(cls.board_id)?.name || 'Federal Board (FBISE)';

    return {
      id: cls.id,
      board_id: cls.board_id,
      grade: cls.grade,
      display_name: cls.display_name,
      board_name: boardName,
      fee_config_id: fc?.id || null,
      amount: amount || 0,
      is_set: hasConfig && fc.amount !== null,
      payment_instructions: universalConfig ? universalConfig.payment_instructions : fc?.payment_instructions,
      whatsapp_number: universalConfig ? universalConfig.whatsapp_number : fc?.whatsapp_number,
      updated_at: fc?.updated_at || null,
    };
  });

  result.sort((a, b) => {
    if (a.board_id !== b.board_id) {
      const idxA = BOARDS.findIndex((bd) => bd.id === a.board_id);
      const idxB = BOARDS.findIndex((bd) => bd.id === b.board_id);
      return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB);
    }
    return parseInt(a.grade, 10) - parseInt(b.grade, 10);
  });

  return result;
}

let cachedTaxonomy: any = null;

export async function getTaxonomy(): Promise<{
  boards: BoardEntry[];
  classes: ClassEntry[];
  streams: StreamEntry[];
  subjects: SubjectEntry[];
  streamSubjects: { stream_id: string; subject_id: string }[];
}> {
  if (cachedTaxonomy) return cachedTaxonomy;

  const [b, c, s, sub, ss] = await Promise.all([
    supabase.from('boards').select('*').order('name'),
    supabase.from('classes').select('*, board:boards(*)'),
    supabase.from('streams').select('*, class:classes(*)').order('name'),
    supabase.from('subjects').select('*').order('name'),
    supabase.from('stream_subjects').select('*'),
  ]);

  const boardsList: BoardEntry[] = [...(b.data || [])];
  // Ensure all boards are represented
  for (const boardDef of BOARDS) {
    if (!boardsList.some((bItem) => bItem.id === boardDef.id)) {
      boardsList.push({
        id: boardDef.id,
        name: boardDef.name,
      } as any);
    }
  }

  const classesData: ClassEntry[] = [...(c.data || [])];
  // Ensure classes exist for all boards (FBISE, Sindh, IELTS)
  for (const boardDef of BOARDS) {
    const grades = getGradesForBoard(boardDef.id);
    for (const g of grades) {
      if (!classesData.some((cls) => cls.board_id === boardDef.id && String(cls.grade) === String(g.grade))) {
        classesData.push({
          id: `${boardDef.id}-${g.grade}`,
          board_id: boardDef.id,
          grade: g.grade,
          display_name: g.displayName,
          board: { id: boardDef.id, name: boardDef.name },
        } as any);
      }
    }
  }
  classesData.sort((a: any, b: any) => parseInt(a.grade || '0', 10) - parseInt(b.grade || '0', 10));

  const streamsData: StreamEntry[] = [...(s.data || [])];
  // Ensure streams exist for all classes with subjects populated
  for (const cls of classesData) {
    const grades = getGradesForBoard(cls.board_id);
    const gradeDef = grades.find((g) => String(g.grade) === String(cls.grade));
    if (gradeDef) {
      for (const st of gradeDef.streams) {
        const existing = streamsData.find((sItem) => sItem.class_id === cls.id && sItem.name.toLowerCase() === st.name.toLowerCase());
        if (!existing) {
          streamsData.push({
            id: st.name,
            class_id: cls.id,
            name: st.name,
            subjects: st.subjects,
          } as any);
        } else if (!(existing as any).subjects || (existing as any).subjects.length === 0) {
          (existing as any).subjects = st.subjects;
        }
      }
    }
  }

  const subjectsData: SubjectEntry[] = [...(sub.data || [])];
  const streamSubjectsData = [...(ss.data || [])];

  cachedTaxonomy = {
    boards: boardsList,
    classes: classesData,
    streams: streamsData,
    subjects: subjectsData,
    streamSubjects: streamSubjectsData,
  };
  return cachedTaxonomy;
}

/**
 * DB-backed replacement for the old taxonomy.ts getSubjectsForStream.
 * Supports board-aware lookup with fallback to taxonomy definition.
 */
export function getSubjectsForStream(grade: string, streamName: string, boardId?: string): string[] {
  const normBoard = (boardId || '').trim().toLowerCase();
  const isIelts =
    normBoard === 'ielts' ||
    grade === 'IELTS' ||
    grade === 'ielts' ||
    streamName?.toLowerCase().includes('ielts') ||
    ((streamName?.toLowerCase() === 'academic' || streamName?.toLowerCase() === 'general training') && (!normBoard || normBoard === 'ielts'));

  if (isIelts) {
    const isGt =
      streamName?.toLowerCase().includes('general') ||
      streamName?.toLowerCase().includes('gt');
    if (isGt) {
      return [
        'IELTS Listening',
        'IELTS Reading (GT)',
        'IELTS Writing (GT)',
        'IELTS Reading (Academic)',
        'IELTS Writing (Academic)',
        'IELTS Speaking',
      ];
    }
    return [
      'IELTS Listening',
      'IELTS Reading (Academic)',
      'IELTS Writing (Academic)',
      'IELTS Speaking',
    ];
  }

  const targetBoard = boardId || 'fbise';
  const rawGrade = String(grade || '').trim();
  const cleanGrade = rawGrade.replace(/^(grade|class)\s*/i, '').replace(/th$/i, '').trim().toLowerCase();

  if (!cachedTaxonomy || !cachedTaxonomy.classes.length) {
    const grades = getGradesForBoard(targetBoard);
    const g = grades.find((gr) => gr.grade.toLowerCase() === cleanGrade || gr.grade.toLowerCase() === rawGrade.toLowerCase()) || grades[0];
    if (!g) return ['English', 'Urdu', 'Physics', 'Chemistry', 'Mathematics', 'Biology', 'Computer Science'];
    if (!streamName) return g.commonSubjects || [];
    const norm = streamName.trim().toLowerCase();
    const st = g.streams.find((s) => s.name.toLowerCase() === norm || norm.includes(s.name.toLowerCase()));
    return st?.subjects || g.streams[0]?.subjects || g.commonSubjects || ['English', 'Urdu', 'Physics', 'Chemistry', 'Mathematics', 'Biology', 'Computer Science'];
  }

  const gradeClass =
    cachedTaxonomy.classes.find(
      (c: any) =>
        (String(c.grade).toLowerCase() === cleanGrade || String(c.grade).toLowerCase() === rawGrade.toLowerCase()) &&
        (!boardId || c.board_id === boardId)
    ) ||
    cachedTaxonomy.classes.find(
      (c: any) => String(c.grade).toLowerCase() === cleanGrade || String(c.grade).toLowerCase() === rawGrade.toLowerCase()
    );

  if (!gradeClass) {
    const grades = getGradesForBoard(targetBoard);
    const g = grades.find((gr) => gr.grade.toLowerCase() === cleanGrade || gr.grade.toLowerCase() === rawGrade.toLowerCase()) || grades[0];
    return g ? (g.streams[0]?.subjects || g.commonSubjects || []) : ['English', 'Urdu', 'Physics', 'Chemistry', 'Mathematics', 'Biology', 'Computer Science'];
  }

  if (!streamName) {
    // "All Streams" — return every subject across all streams for this grade, deduplicated
    const gradeStreamIds = new Set(
      cachedTaxonomy.streams
        .filter((s: any) => s.class_id === gradeClass.id)
        .map((s: any) => s.id)
    );
    const subjects = cachedTaxonomy.streamSubjects
      .filter((ss: any) => gradeStreamIds.has(ss.stream_id))
      .map((ss: any) => cachedTaxonomy.subjects.find((sub: any) => sub.id === ss.subject_id)?.name)
      .filter(Boolean) as string[];

    if (subjects.length > 0) return Array.from(new Set(subjects)).sort();
    const grades = getGradesForBoard(gradeClass.board_id || targetBoard);
    const g = grades.find((gr) => gr.grade.toLowerCase() === cleanGrade || gr.grade.toLowerCase() === rawGrade.toLowerCase()) || grades[0];
    return g ? Array.from(new Set(g.streams.flatMap(s => s.subjects))).sort() : ['English', 'Urdu', 'Physics', 'Chemistry', 'Mathematics', 'Biology', 'Computer Science'];
  }

  const norm = streamName.trim().toLowerCase();
  const stream = cachedTaxonomy.streams.find(
    (s: any) =>
      s.class_id === gradeClass.id &&
      (
        s.name.toLowerCase() === norm ||
        norm.includes(s.name.toLowerCase()) ||
        s.name.toLowerCase().includes(norm)
      )
  );

  if (stream) {
    const subjects = cachedTaxonomy.streamSubjects
      .filter((ss: any) => ss.stream_id === stream.id)
      .map((ss: any) => cachedTaxonomy.subjects.find((sub: any) => sub.id === ss.subject_id)?.name)
      .filter(Boolean) as string[];
    if (subjects.length > 0) return Array.from(new Set(subjects)).sort();
  }

  const grades = getGradesForBoard(gradeClass.board_id || targetBoard);
  const g = grades.find((gr) => gr.grade.toLowerCase() === cleanGrade || gr.grade.toLowerCase() === rawGrade.toLowerCase()) || grades[0];
  if (!g) return ['English', 'Urdu', 'Physics', 'Chemistry', 'Mathematics', 'Biology', 'Computer Science'];
  const st = g.streams.find((s) => s.name.toLowerCase() === norm || norm.includes(s.name.toLowerCase()));
  return st?.subjects || g.streams[0]?.subjects || g.commonSubjects || ['English', 'Urdu', 'Physics', 'Chemistry', 'Mathematics', 'Biology', 'Computer Science'];
}

// =============================================================================
// ANNOUNCEMENTS
// =============================================================================

export async function getAnnouncements(options?: { type?: 'public' | 'dashboard' | 'all' }): Promise<Announcement[]> {
  let query = supabase
    .from('announcements')
    .select('*, class:classes(*, board:boards(*)), stream:streams(*), creator:profiles(*)');

  if (options?.type && options.type !== 'all') {
    query = query.eq('announcement_type', options.type);
  }

  const { data, error } = await query.order('created_at', { ascending: false });
  const rows = throwOnError(data, error, 'getAnnouncements');
  return rows as unknown as Announcement[];
}

export async function createAnnouncement(payload: any): Promise<any> {
  if (payload && 'message' in payload && !('body' in payload)) {
    return createSiteAnnouncement(payload);
  }
  if (!payload?.body?.trim() || (payload.scope === 'class' && !payload.class_id)) throw new Error('Announcement body and class scope are required.');
  const { data, error } = await (supabase as any)
    .from('announcements')
    .insert([{
      title: payload.title,
      body: payload.body,
      severity: payload.severity || 'normal',
      scope: payload.scope || 'system',
      class_id: payload.class_id || null,
      stream_id: payload.stream_id || null,
      created_by: payload.created_by || null,
    }])
    .select('*, class:classes(*, board:boards(*)), stream:streams(*), creator:profiles(*)')
    .single();
  const newAnn = throwOnError(data, error, 'createAnnouncement') as unknown as Announcement;

  // Fan-out notifications to actual recipients
  try {
    const recipientIds = new Set<string>();

    if (payload.scope === 'system' || !payload.scope) {
      // scope='system': one row per profile of role Student and Teacher
      const { data: profiles, error: profilesError } = await supabase
        .from('profiles')
        .select('id')
        .in('role', ['student', 'teacher']);
      
      if (profilesError) throw profilesError;
      if (profiles) {
        profiles.forEach((p: any) => recipientIds.add(p.id));
      }
    } else if (payload.scope === 'class' && payload.class_id) {
      // scope='class' (with or without stream):
      // 1. Enrolled students via enrollments + class_offerings
      const { data: enrolledData, error: enrolledDataError } = await supabase
        .from('enrollments')
        .select('student_id, offering:class_offerings!inner(class_id, stream_id)')
        .eq('offering.class_id', payload.class_id);
      
      if (enrolledDataError) throw enrolledDataError;
      if (enrolledData) {
        enrolledData.forEach((e: any) => {
          if (!payload.stream_id || !e.offering?.stream_id || e.offering.stream_id === payload.stream_id) {
            recipientIds.add(e.student_id);
          }
        });
      }

      // Also include student profiles directly assigned to class_id (+ stream_id if set)
      const { data: studentProfiles, error: studentProfilesError } = await supabase
        .from('profiles')
        .select('id, stream_id')
        .eq('role', 'student')
        .eq('class_id', payload.class_id);
      
      if (studentProfilesError) throw studentProfilesError;
      if (studentProfiles) {
        studentProfiles.forEach((p: any) => {
          if (!payload.stream_id || !p.stream_id || p.stream_id === payload.stream_id) {
            recipientIds.add(p.id);
          }
        });
      }

      // 2. Teachers assigned to that class via class_offerings.teacher_id
      const { data: teacherOfferings, error: teacherOfferingsError } = await supabase
        .from('class_offerings')
        .select('teacher_id')
        .eq('class_id', payload.class_id);
      
      if (teacherOfferingsError) throw teacherOfferingsError;
      const teacherIds=new Set<string>();
      if (teacherOfferings) {
        teacherOfferings.forEach((o: any) => {
          if (o.teacher_id) teacherIds.add(o.teacher_id);
        });
      }

      if (teacherIds.size) {
        const {data: linked,error: linkingError}=await (supabase as any).from('teachers').select('user_id').in('id',[...teacherIds]);
        if(linkingError) throw linkingError;
        for(const row of linked||[]) if(row.user_id) recipientIds.add(row.user_id);
      }
      // Plus existing teacher-class relationship via roster
      const { data: rosterRows, error: rosterRowsError } = await supabase
        .from('roster')
        .select('profile_id, class_ids');
      
      if (rosterRowsError) throw rosterRowsError;
      if (rosterRows) {
        rosterRows.forEach((r: any) => {
          if (Array.isArray(r.class_ids) && r.class_ids.includes(payload.class_id!)) {
            if (r.profile_id) recipientIds.add(r.profile_id);
          }
        });
      }
      // Note: Do not add extra Admin rows for scope='class' beyond creator having full visibility via announcements table
    }

    if (recipientIds.size > 0) {
      const notifRows = Array.from(recipientIds).map((uid) => ({
        recipient_id: uid,
        announcement_id: newAnn.id,
        type: 'announcement',
        title: newAnn.title,
        message: newAnn.body,
        severity: newAnn.severity || 'normal',
        is_read: false,
      }));

      const {error: deliveryError} = await (supabase as any).from('notifications').insert(notifRows);
      if(deliveryError) throw deliveryError;
    }
  } catch (fanoutErr) {
    console.error('[createAnnouncement] Fan-out notification error:', fanoutErr);
    throw new Error('Announcement saved, but notification delivery is unconfirmed. Do not republish blindly.');
  }

  return newAnn;
}

export async function deleteAnnouncement(id: string): Promise<void> {
  try {
    const { data } = await (supabase as any).from('site_announcements').select('id').eq('id', id).maybeSingle();
    if (data?.id) {
      await deleteSiteAnnouncement(id);
      return;
    }
  } catch {}

  const { error } = await supabase
    .from('announcements')
    .delete()
    .eq('id', id);
  if (error) throw error;
}

// =============================================================================
// SITE ANNOUNCEMENTS (Top Banner System)
// =============================================================================

export const DEFAULT_SITE_ANNOUNCEMENT: SiteAnnouncement = {
  id: '00000000-0000-4000-a000-000000000099',
  title: 'Issues resolved!',
  message: 'Please check every part of your dashboard. If you find any issue, contact +923222314436.',
  type: 'success',
  audience: ['student', 'teacher', 'admin'],
  start_at: '2026-01-01T00:00:00.000Z',
  end_at: null,
  is_active: true,
  is_dismissible: true,
  created_by: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

/**
 * Fetch active site-wide banner announcements matching the current user role and current time.
 */
export async function getActiveSiteAnnouncements(userRole?: string): Promise<SiteAnnouncement[]> {
  try {
    const nowIso = new Date().toISOString();
    const query = (supabase as any)
      .from('site_announcements')
      .select('*')
      .eq('is_active', true)
      .lte('start_at', nowIso)
      .order('created_at', { ascending: false });

    const { data, error } = await query;
    if (error) {
      console.warn('[db:getActiveSiteAnnouncements] Query warning (table may be freshly created):', error.message);
      const defValid = DEFAULT_SITE_ANNOUNCEMENT.is_active &&
        (!userRole || DEFAULT_SITE_ANNOUNCEMENT.audience.includes(userRole as any));
      return defValid ? [DEFAULT_SITE_ANNOUNCEMENT] : [];
    }

    const rows: SiteAnnouncement[] = (data || []).filter((item: SiteAnnouncement) => {
      if (!item.is_active) return false;
      const nowTime = Date.now();
      if (item.start_at && new Date(item.start_at).getTime() > nowTime) return false;
      if (item.end_at && new Date(item.end_at).getTime() < nowTime) return false;
      if (userRole && Array.isArray(item.audience) && !item.audience.includes(userRole as any)) {
        return false;
      }
      return true;
    });

    if (rows.length === 0 && (!data || data.length === 0)) {
      const defValid = !userRole || DEFAULT_SITE_ANNOUNCEMENT.audience.includes(userRole as any);
      if (defValid) return [DEFAULT_SITE_ANNOUNCEMENT];
    }

    return rows;
  } catch (err) {
    console.warn('[db:getActiveSiteAnnouncements] Failed to fetch site announcements:', err);
    return [DEFAULT_SITE_ANNOUNCEMENT];
  }
}

/**
 * Admin: List all site banner announcements (active, inactive, future scheduled, expired)
 */
export async function listAllSiteAnnouncements(): Promise<SiteAnnouncement[]> {
  try {
    const { data, error } = await (supabase as any)
      .from('site_announcements')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      console.warn('[db:listAllSiteAnnouncements] Supabase select notice:', error.message);
      return [DEFAULT_SITE_ANNOUNCEMENT];
    }
    if (!data || data.length === 0) {
      return [DEFAULT_SITE_ANNOUNCEMENT];
    }
    return data as SiteAnnouncement[];
  } catch (err) {
    console.warn('[db:listAllSiteAnnouncements] Error:', err);
    return [DEFAULT_SITE_ANNOUNCEMENT];
  }
}

/**
 * Admin: Create a new site banner announcement
 */
export async function createSiteAnnouncement(payload: {
  title?: string | null;
  message: string;
  type?: SiteAnnouncementType;
  audience?: ('student' | 'teacher' | 'admin')[];
  start_at?: string;
  end_at?: string | null;
  is_active?: boolean;
  is_dismissible?: boolean;
  created_by?: string | null;
}): Promise<SiteAnnouncement> {
  const row = {
    title: payload.title?.trim() || null,
    message: payload.message.trim(),
    type: payload.type || 'success',
    audience: payload.audience && payload.audience.length > 0 ? payload.audience : ['student', 'teacher', 'admin'],
    start_at: payload.start_at || new Date().toISOString(),
    end_at: payload.end_at || null,
    is_active: payload.is_active ?? true,
    is_dismissible: payload.is_dismissible ?? true,
    created_by: payload.created_by || null,
  };

  const { data, error } = await (supabase as any)
    .from('site_announcements')
    .insert([row])
    .select('*')
    .single();

  if (error) {
    throw new Error(`[db:createSiteAnnouncement] ${error.message}`);
  }
  return data as SiteAnnouncement;
}

/**
 * Admin: Update an existing site banner announcement
 */
export async function updateSiteAnnouncement(
  id: string,
  payload: Partial<SiteAnnouncement>
): Promise<SiteAnnouncement> {
  const updates: any = {
    ...payload,
    updated_at: new Date().toISOString(),
  };
  delete updates.id;
  delete updates.created_at;

  const { data, error } = await (supabase as any)
    .from('site_announcements')
    .update(updates)
    .eq('id', id)
    .select('*')
    .single();

  if (error) {
    throw new Error(`[db:updateSiteAnnouncement] ${error.message}`);
  }
  return data as SiteAnnouncement;
}

/**
 * Admin: Delete a site banner announcement
 */
export async function deleteSiteAnnouncement(id: string): Promise<void> {
  const { error } = await (supabase as any)
    .from('site_announcements')
    .delete()
    .eq('id', id);

  if (error) {
    throw new Error(`[db:deleteSiteAnnouncement] ${error.message}`);
  }
}

// Aliases matching prompt specifications
export const getActiveAnnouncements = getActiveSiteAnnouncements;
export const listAllAnnouncements = listAllSiteAnnouncements;
export const updateAnnouncement = updateSiteAnnouncement;

export interface NotificationRow {
  id: string;
  user_id?: string;
  recipient_id?: string;
  class_id?: string | null;
  notify_date?: string | null;
  dedupe_key?: string | null;
  announcement_id?: string | null;
  type: 'announcement' | 'class_reminder' | 'class_started' | 'teacher_reminder' | 'admin_live_alert' | string;
  title: string;
  body?: string;
  message?: string;
  url?: string | null;
  severity?: 'normal' | 'crucial';
  is_read: boolean;
  created_at: string;
}

export async function getNotificationsForUser(userId: string): Promise<NotificationRow[]> {
  const { data, error } = await supabase
    .from('notifications')
    .select('*')
    .or(`user_id.eq.${userId},recipient_id.eq.${userId}`)
    .order('created_at', { ascending: false })
    // Cap at 50 — a reasonable inbox size. Notification tables grow quickly;
    // fetching all historical records would slow down every page load.
    .limit(50);
  const rows = throwOnError(data, error, 'getNotificationsForUser');
  return rows as unknown as NotificationRow[];
}

export async function markNotificationRead(id: string): Promise<void> {
  const { data, error } = await (supabase as any)
    .from('notifications')
    .update({ is_read: true })
    .eq('id', id)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error(`mark-read affected 0 rows for notification ${id}`);
  }
}

export async function markAllNotificationsRead(userId: string): Promise<void> {
  // Update notifications matching either recipient_id or user_id
  const { error: err1 } = await (supabase as any)
    .from('notifications')
    .update({ is_read: true })
    .eq('recipient_id', userId);

  const { error: err2 } = await (supabase as any)
    .from('notifications')
    .update({ is_read: true })
    .eq('user_id', userId);

  if (err1 || err2) throw new Error('Not all notifications could be marked read. Refresh to confirm.');
}

export async function deleteNotification(id: string): Promise<void> {
  const { error } = await supabase
    .from('notifications')
    .delete()
    .eq('id', id);
  if (error) throw error;
}

export async function createNotification(payload: {
  userId: string;
  title: string;
  message: string;
  type?: string;
  severity?: 'normal' | 'crucial';
  url?: string;
}): Promise<void> {
  const row = {
    recipient_id: payload.userId,
    user_id: payload.userId,
    title: payload.title,
    message: payload.message,
    body: payload.message,
    type: payload.type || 'class_reminder',
    severity: payload.severity || 'normal',
    url: payload.url || null,
    is_read: false,
  };
  try {
    await (supabase as any).from('notifications').insert(row);
  } catch (err) {
    console.warn('[db:createNotification] insert warning:', err);
  }
}

/**
 * Checks for overlapping classes at the same time and sends the required teacher notification:
 * "You have 2 classes at 4:00 PM: [Class A] and [Class B]. Add a link for each."
 */
export async function notifyTeacherOverlappingClasses(
  teacherId: string,
  classNames: string[],
  timeStr: string,
  dedupeSuffix: string = ''
): Promise<void> {
  if (!teacherId || classNames.length < 2) return;
  const count = classNames.length;
  const classesListStr = classNames.join(' and ');
  const title = `${count} Overlapping Classes at ${timeStr}`;
  const message = `You have ${count} classes at ${timeStr}: ${classesListStr}. Add a link for each.`;

  // Deduplicate in sessionStorage or notifications table
  const dedupeKey = `overlap_${teacherId}_${timeStr}_${dedupeSuffix}`;
  if (typeof window !== 'undefined') {
    if (sessionStorage.getItem(dedupeKey)) return;
    sessionStorage.setItem(dedupeKey, 'true');
  }

  await createNotification({
    userId: teacherId,
    title,
    message,
    type: 'class_reminder',
    severity: 'crucial',
    url: '/teacher',
  });

  // Also trigger system browser Notification if granted
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(title, {
        body: message,
        icon: '/logo.png',
        tag: dedupeKey,
      });
    } catch (e) {
      console.warn('[notifyTeacherOverlappingClasses] browser notification error:', e);
    }
  }
}

