import React, { useEffect, useState } from 'react';
import TeacherShell from '../../components/teacher/TeacherShell';
import AssessmentCentre from '../../components/tests/AssessmentCentre';
import { TeacherIELTSWritingGrading } from '../../components/ielts/TeacherIELTSWritingGrading';
import { getOfferingsForTeacher, getTeacherAssignedScope, isSubjectAuthorizedForTeacher, type TeacherAssignedScope } from '../../lib/db';
import { useAuth } from '../../features/auth/AuthContext';
import type { ClassOffering } from '../../types';

export const TeacherTestsPage: React.FC = () => {
  const { profile } = useAuth();
  return <TeacherShell>{profile?.id && <TeacherWorkspace key={profile.id} />}</TeacherShell>;
};

function TeacherWorkspace() {
  const { user, profile } = useAuth();
  const [offerings, setOfferings] = useState<ClassOffering[]>([]);
  const [teacherScope, setTeacherScope] = useState<TeacherAssignedScope | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!profile?.id) return;
    let active = true;
    setError(false);
    Promise.all([getOfferingsForTeacher(profile.id), getTeacherAssignedScope(profile.id, user?.email || profile.email, profile.full_name, true)])
      .then(([rows, scope]) => { if (active) { setOfferings(rows); setTeacherScope(scope); } })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [profile?.id, profile?.email, user?.email, profile?.full_name, retry]);
  // Strict subject authorization check: IELTS tools must only be shown to authorized IELTS instructors
  const isIeltsAuthorized = React.useMemo(() => {
    if (teacherScope && teacherScope.isAssigned) {
      if (teacherScope.hasIelts) return true;
      if (isSubjectAuthorizedForTeacher('IELTS Preparation', teacherScope)) return true;
      if (isSubjectAuthorizedForTeacher('IELTS Writing', teacherScope)) return true;
      if (isSubjectAuthorizedForTeacher('IELTS', teacherScope)) return true;
      return false;
    }
    if (offerings.length > 0) {
      return offerings.some((o) => {
        const bId = String(o.board || o.board_id || (o as any).class?.board_id || '').toLowerCase();
        const sName = String(o.subject_name || o.subject?.name || (typeof o.subject === 'string' ? o.subject : '')).toLowerCase();
        return bId.includes('ielts') || sName.includes('ielts');
      });
    }
    return false;
  }, [teacherScope, offerings]);
  return <>
    {error && <p role="alert">Could not check subject assignments. <button onClick={() => setRetry(x => x + 1)}>Retry</button></p>}
    <AssessmentCentre role="teacher" scope={teacherScope} ielts={isIeltsAuthorized ? <TeacherIELTSWritingGrading isTeacher teacherScope={teacherScope} /> : undefined} />
  </>;
}

export default TeacherTestsPage;
