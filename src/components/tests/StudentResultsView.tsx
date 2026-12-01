import React, { useState, useEffect } from 'react';
import { WrittenTestSubmissionsList } from '../teacher/WrittenTestSubmissionsList';
import type { ClassOffering } from '../../types';
import {
  getTeacherAssignedScope,
  type TeacherAssignedScope,
} from '../../lib/db';
import { useAuth } from '../../features/auth/AuthContext';

interface StudentResultsViewProps {
  isTeacher?: boolean;
  teacherOfferings?: ClassOffering[];
  teacherId?: string;
  teacherEmail?: string;
  teacherName?: string;
}

export const StudentResultsView: React.FC<StudentResultsViewProps> = ({
  isTeacher = false,
  teacherId,
  teacherEmail,
  teacherName,
}) => {
  const { user, profile } = useAuth();
  const [teacherScope, setTeacherScope] = useState<TeacherAssignedScope | null>(null);

  useEffect(() => {
    let active = true;
    if (!isTeacher) {
      setTeacherScope(null);
      return;
    }
    const effTeacherId = teacherId || profile?.id;
    const effEmail = teacherEmail || user?.email || (profile as any)?.email;
    const effName = teacherName || profile?.full_name;

    getTeacherAssignedScope(effTeacherId, effEmail, effName)
      .then((scope) => {
        if (active) setTeacherScope(scope);
      })
      .catch((err) => {
        console.error('Error loading teacher scope for student results:', err);
      });

    return () => {
      active = false;
    };
  }, [isTeacher, teacherId, teacherEmail, teacherName, profile?.id, profile?.full_name, user?.email]);

  return (
    <div className="space-y-6">
      <WrittenTestSubmissionsList isTeacher={isTeacher} teacherScope={teacherScope} />
    </div>
  );
};

export default StudentResultsView;
