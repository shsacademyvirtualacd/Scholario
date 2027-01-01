import React from 'react';
import { StudentClassCard } from './shared/StudentClassCard';
import type { Attendance, ClassSlot } from '../../types';
interface MultiClassLiveCardProps {
  slot: ClassSlot;
  studentId: string;
  sessionDate: string;
  initialAttendance?: Attendance | null;
  onAttendanceMarked?: (slotId: string, record: Attendance) => void;
  isNextOrLive?: boolean;
}
// Delegate all joining and attendance to the shared protected card.
export const MultiClassLiveCard: React.FC<MultiClassLiveCardProps> = ({slot,studentId,sessionDate,initialAttendance,onAttendanceMarked,isNextOrLive}) =>
  <StudentClassCard slot={slot} studentId={studentId} sessionDate={sessionDate} attendanceRecord={initialAttendance} onAttendanceMarked={onAttendanceMarked} isNextOrLive={isNextOrLive}/>;
export default MultiClassLiveCard;
