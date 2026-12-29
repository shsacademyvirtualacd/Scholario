// Keep the authoritative class assignment separate from teacher account readiness.
type OfferingExaminer = {
  teacher_id?: string | null;
  teacher?: { id?: string | null; user_id?: string | null; full_name?: string | null; is_active?: boolean | null; directory_archived_at?: string | null } | null;
};
type Examiner = { teacherId: string | null; teacher: string; examinerReady: boolean };

export function assessmentExaminer(offering: OfferingExaminer, admin: boolean, userId: string): Examiner | null {
  const teacher = offering.teacher;
  const assignedId = offering.teacher_id;
  if (!assignedId) return admin ? { teacherId: null, teacher: 'Administration (unassigned)', examinerReady: true } : null;
  // Never silently publish under Administration for an assigned but unavailable teacher.
  const exact = teacher?.id === assignedId;
  const linked = exact && teacher?.is_active === true && !teacher.directory_archived_at && !!teacher.user_id && !!teacher.full_name?.trim();
  if (!admin && (!linked || teacher?.user_id !== userId)) return null;
  return linked
    ? { teacherId: assignedId, teacher: teacher!.full_name!, examinerReady: true }
    : { teacherId: null, teacher: ((exact ? teacher?.full_name?.trim() : '') || 'Assigned teacher') + ' (verification pending)', examinerReady: false };
}
