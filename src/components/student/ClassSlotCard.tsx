import React from 'react';
import { useAuth } from '../../features/auth/AuthContext';
import { StudentClassCard } from './shared/StudentClassCard';
import type { Attendance, ClassSlot } from '../../types';

interface ClassSlotCardProps {
  slot: ClassSlot;
  sessionDate?: string;
  sessionLinkUrl?: string | null;
  attendanceRecord?: Attendance | null;
  onAttendanceMarked?: (slotId: string, record: Attendance) => void;
  isMarkedPresent?: boolean;
}

// Delegate all joining and attendance to the shared protected card.
export const ClassSlotCard: React.FC<ClassSlotCardProps> = ({slot,sessionDate,attendanceRecord,onAttendanceMarked}) => {
  const {user} = useAuth();
  return <StudentClassCard slot={slot} studentId={user?.id || ''} sessionDate={sessionDate} attendanceRecord={attendanceRecord} onAttendanceMarked={onAttendanceMarked}/>;
};
export default ClassSlotCard;
