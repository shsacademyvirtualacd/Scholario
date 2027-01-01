import './student-workspace-detail.css';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Calendar, ClipboardCheck, CreditCard, BookOpen } from 'lucide-react';
import { ScheduleDayPanel, ScheduleSummary, ScheduleShortcut, ScheduleHint } from '../../components/common/ScheduleWorkspace';
import { workspaceScheduleDays } from '../../lib/workspaceSchedule';
import StudentShell from '../../components/student/StudentShell';
import { StudentPageHeader } from '../../components/student/shared/StudentPageHeader';
import { StudentClassCard } from '../../components/student/shared/StudentClassCard';
import { StudentEmptyState } from '../../components/student/shared/StudentEmptyState';
import { StudentClassCardSkeleton } from '../../components/student/shared/StudentSkeleton';
import { useClassClock } from '../../hooks/useClassClock';
import { useAuth } from '../../features/auth/AuthContext';
import { getSlotsForStudent, getAttendanceForStudent, getSessionLink } from '../../lib/db';
import { pageCache } from '../../lib/pageCache';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';
import type { ClassSlot, Attendance } from '../../types';
import {
  classWidgetState,
  formatCountdown,
  getSlotSubject,
  formatTime12h,
  getLinkAvailabilityStatus,
  getClosestDateForDayOfWeek,
} from '../../lib/scheduleUtils';
import { formatStandardDate } from '../../utils/studentFormatting';

const DAYS_OF_WEEK = [
  { short: 'Mon', full: 'Monday', index: 0 },
  { short: 'Tue', full: 'Tuesday', index: 1 },
  { short: 'Wed', full: 'Wednesday', index: 2 },
  { short: 'Thu', full: 'Thursday', index: 3 },
  { short: 'Fri', full: 'Friday', index: 4 },
  { short: 'Sat', full: 'Saturday', index: 5 },
  { short: 'Sun', full: 'Sunday', index: 6 },
];

export const SchedulePage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { profile } = useAuth();
  const studentId = profile?.id || '';

  const [scheduleSlots, setScheduleSlots] = useState<ClassSlot[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<Attendance[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(false);
  const [attendanceError, setAttendanceError] = useState(false);
  const loadOwner = useRef(studentId);
  loadOwner.current = studentId;
  const scheduleRequest = useRef(0), attendanceRequest = useRef(0);
  const { pktnow, ready: clockReady } = useClassClock();

  // Initial day selection
  const getInitialDay = () => {
    const urlDay = searchParams.get('day');
    if (urlDay !== null) {
      const parsed = parseInt(urlDay, 10);
      if (!isNaN(parsed) && parsed >= 0 && parsed <= 6) return parsed;
    }
    return pktnow.dayIndex <= 6 ? pktnow.dayIndex : 0;
  };

  const [activeDay, setActiveDay] = useState<number>(getInitialDay);

  useEffect(() => { if (clockReady && searchParams.get('day') === null) setActiveDay(pktnow.dayIndex); }, [clockReady, pktnow.dayIndex, searchParams]);

  // Sync day if query param changes
  useEffect(() => {
    const urlDay = searchParams.get('day');
    if (urlDay !== null) {
      const parsed = parseInt(urlDay, 10);
      if (!isNaN(parsed) && parsed >= 0 && parsed <= 6) {
        setActiveDay(parsed);
      }
    }
  }, [searchParams]);

  const fetchAttendance = async () => {
    if (!studentId) return;
    const id = ++attendanceRequest.current;
    const current = () => loadOwner.current === studentId && id === attendanceRequest.current;
    try {
      const att = await getAttendanceForStudent(studentId);
      if (current()) { setAttendanceRecords(att || []); setAttendanceError(false); }
    } catch (err) {
      if (current()) setAttendanceError(true);
      console.warn('[SchedulePage] Attendance unavailable:', err);
    }
  };

  const fetchSlots = async () => {
    if (!studentId) return;
    const id = ++scheduleRequest.current;
    const current = () => loadOwner.current === studentId && id === scheduleRequest.current;
    setLoading(true);
    setFetchError(false);
    try {
      const slots = await getSlotsForStudent(studentId);
      if (current()) setScheduleSlots(slots || []);
    } catch (err) {
      console.warn('[SchedulePage] Fetch error:', err);
      if (current()) setFetchError(true);
    } finally {
      if (current()) setLoading(false);
    }
  };

  const refresh = () => { void fetchSlots(); void fetchAttendance(); };
  useEffect(() => {
    setScheduleSlots([]);
    setAttendanceRecords([]);
    setAttendanceError(false);
    refresh();
    return () => { ++scheduleRequest.current; ++attendanceRequest.current; };
  }, [studentId]);

  useRealtimeTable({
    table: 'class_slots',
    debounceMs: 1500,
    onAny: fetchSlots,
  });
  useRealtimeTable({table:'attendance_claims',filter:studentId?`student_id=eq.${studentId}`:undefined,debounceMs:700,onAny:fetchAttendance});
  useRealtimeTable({table:'attendance',debounceMs:500,onAny:fetchAttendance});

  const handleSelectDay = (dayIndex: number) => {
    setActiveDay(dayIndex);
    setSearchParams({ day: String(dayIndex) });
  };

  // Student timetable keeps the existing Monday–Sunday date semantics.
  const weekDayData = useMemo(() => workspaceScheduleDays(pktnow, scheduleSlots, 'current-week'), [pktnow, scheduleSlots]);
  const selectedDate = weekDayData.find(d=>d.index===activeDay) || weekDayData[0];
  const activeDayDateStr = selectedDate.date;

  // Filter slots for selected day
  const activeSlots = useMemo(() => {
    return scheduleSlots
      .filter((s) => !s.is_cancelled && s.day_of_week === activeDay)
      .sort((a, b) => (a.start_time || '').localeCompare(b.start_time || ''));
  }, [scheduleSlots, activeDay]);

  const activeDayName = DAYS_OF_WEEK.find((d) => d.index === activeDay)?.full || 'Today';

  return (
    <StudentShell>
      <div className="sch-student-schedule workspace-schedule space-y-5 max-w-7xl mx-auto">
        {/* Header */}
        <StudentPageHeader
          title="Weekly Schedule"
          description="View your full weekly lecture timetable, room links, and class times in Pakistan Standard Time (PKT) and your local time."
          action={
            <button
              type="button"
              onClick={() => handleSelectDay(pktnow.dayIndex)}
              className="min-h-[44px] min-w-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-amber-400 hover:bg-amber-300 text-neutral-950 flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
            >
              <span>Today</span>
            </button>
          }
        />

        <div className="workspace-schedule-grid">
          <section className="workspace-schedule-main">
            <div className="workspace-astra-panel">
              <ScheduleDayPanel days={weekDayData} activeDay={activeDay} select={handleSelectDay} loading={loading || fetchError} />

        {/* ── Day Header & Schedule List ── */}
        <div className="space-y-4">
          <div className="flex items-center justify-between pb-1 border-b border-neutral-200 dark:border-neutral-800">
            <div className="flex items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-neutral-900 dark:text-white">
                {activeDayName} Classes
              </h2>
              {activeDay === pktnow.dayIndex && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                  Today
                </span>
              )}
            </div>
            <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">
              {loading || fetchError ? '—' : `${activeSlots.length} ${activeSlots.length === 1 ? "class" : "classes"} scheduled`}
            </span>
          </div>

          {attendanceError && !fetchError && <div className="workspace-schedule-error" role="status">Attendance status is temporarily unavailable. Your class schedule is independent. <button type="button" onClick={fetchAttendance}>Retry attendance</button></div>}

          {loading || !clockReady ? (
            <div className="space-y-3">
              <StudentClassCardSkeleton />
              <StudentClassCardSkeleton />
              <StudentClassCardSkeleton />
            </div>
          ) : fetchError ? (
            <div className="workspace-schedule-error" role="alert">Could not load your schedule. Please try again.<br/><button type="button" onClick={refresh}>Try again</button></div>
          ) : activeSlots.length === 0 ? (
            <StudentEmptyState
              icon={<Calendar size={28} />}
              title={`No classes on ${activeDayName}`}
              description="You have no scheduled lectures for this day. You can review past chapter notes or prepare for upcoming class tests."
              action={{
                label: 'Browse Study Notes',
                onClick: () => window.location.assign('/student/notes'),
              }}
            />
          ) : (
            <div className="workspace-session-list workspace-fade-in" key={activeDayDateStr}>
              {activeSlots.map((slot) => {
                const att = attendanceRecords.find(
                  (a) => a.slot_id === slot.id && a.session_date === activeDayDateStr
                );
                return (
                  <StudentClassCard
                    key={slot.id}
                    slot={slot}
                    studentId={studentId}
                    sessionDate={activeDayDateStr}
                    attendanceRecord={att}
                    onAttendanceMarked={(slotId, rec) => {
                      setAttendanceRecords((prev) => [
                        rec,
                        ...prev.filter(
                          (a) => !(a.slot_id === slotId && a.session_date === rec.session_date)
                        ),
                      ]);
                    }}
                  />
                );
              })}
            </div>
          )}
        </div>
            </div>
          </section>
          <aside className="workspace-schedule-aside">
            <ScheduleSummary day={selectedDate} loading={loading || fetchError} />
            <section className="workspace-astra-panel">
              <h2>Class access</h2>
              <ScheduleShortcut icon={ClipboardCheck} title="My attendance" detail="Review recorded sessions and pending claims" to="/student/attendance"/>
              <ScheduleShortcut icon={CreditCard} title="Enrollment & fees" detail="Check your course access" to="/student/checkout"/>
              <ScheduleShortcut icon={BookOpen} title="Study notes" detail="Prepare for your scheduled classes" to="/student/notes"/>
            </section>
            <ScheduleHint title="Join early">Class links open 10 minutes before the scheduled start. If no link is ready, follow the instructions on the class card.</ScheduleHint>
          </aside>
        </div>
      </div>
    </StudentShell>
  );
};

export default SchedulePage;
