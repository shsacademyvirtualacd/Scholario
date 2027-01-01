import { toast } from 'sonner';
import '../../../pages/student/student-workspace-detail.css';
import React, { useState, useEffect, useRef } from 'react';
import {
  Video,
  VideoOff,
  Clock,
  Lock,
  CheckCircle2,
  XCircle,
  Play,
  Calendar,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import {
  formatTime12h,
  calcDuration,
  getSlotSubject,
  getClosestDateForDayOfWeek,
} from '../../../lib/scheduleUtils';
import { getSubjectCardClasses } from '../../../lib/scheduleCardTheme';
import { markStudentSelfAttendance } from '../../../lib/db';
import { supabase } from '../../../lib/supabase';
import { useRealtimeTable } from '../../../hooks/useRealtimeTable';
import { useClassClock } from '../../../hooks/useClassClock';
import { classOccurrence, classPhase, formatClassOccurrence, viewerTimeZone } from '../../../lib/classTime';
import { serverClassNow } from '../../../lib/classClock';
import type { ClassSlot, Attendance } from '../../../types';
import { formatProperName, formatBoardLabel } from '../../../utils/studentFormatting';

interface StudentClassCardProps {
  slot: ClassSlot;
  studentId: string;
  sessionDate?: string; // YYYY-MM-DD
  attendanceRecord?: Attendance | null;
  onAttendanceMarked?: (slotId: string, record: Attendance) => void;
  isNextOrLive?: boolean;
}

export const StudentClassCard: React.FC<StudentClassCardProps> = ({
  slot,
  studentId,
  sessionDate: propSessionDate,
  attendanceRecord: initialAttendance,
  onAttendanceMarked,
  isNextOrLive = false,
}) => {
  const { pktnow, ready: clockReady, nowMs } = useClassClock();
  const [meeting, setMeeting] = useState<{
    key: string;
    hasLink: boolean;
    link: string | null;
    teacher?: string | null;
    restricted?: boolean;
    error?: string;
  }>();
  const requestId = useRef(0);
  const pending = useRef<string | null>(null);
  const [isMarking, setIsMarking] = useState(false);
  const [localAttendance, setLocalAttendance] = useState<Attendance | null>(initialAttendance && !initialAttendance.id.startsWith('att-') ? initialAttendance : null);

  const effectiveSessionDate = propSessionDate || (
    slot.day_of_week === pktnow.dayIndex
      ? pktnow.dateString
      : getClosestDateForDayOfWeek(slot.day_of_week ?? 0, pktnow)
  );

  useEffect(() => {
    setLocalAttendance(initialAttendance && !initialAttendance.id.startsWith('att-') ? initialAttendance : null);
  }, [initialAttendance]);

  const key = [studentId, slot.id, slot.offering_id, effectiveSessionDate].join(':');
  const freshMeeting = meeting?.key === key ? meeting : undefined;
  const effectiveLink = freshMeeting?.link || null;
  const hasLink = Boolean(effectiveLink || freshMeeting?.hasLink);
  const targetUrl = effectiveLink || '';
  const substituteTeacher = freshMeeting?.teacher || slot.substitute_teacher_name || null;

  const subject = getSlotSubject(slot);
  const rawTeacherName =
    substituteTeacher ||
    slot.offering?.teacher?.full_name ||
    (slot as any).teacher_name ||
    (slot.offering as any)?.teacher_name ||
    'Teacher not assigned';
  const teacherName = formatProperName(rawTeacherName);

  const rawGrade = slot.offering?.grade || (slot.offering as any)?.class?.grade || '';
  const cleanGrade = rawGrade.replace(/^grade\s+/i, '').trim();
  const rawBoard =
    slot.offering?.board ||
    (slot.offering as any)?.class?.board?.name ||
    (slot.offering as any)?.board_name ||
    '';
  const boardLabel = formatBoardLabel(rawBoard);

  const occurrence = classOccurrence(effectiveSessionDate, slot.start_time, slot.end_time);
  const phase = clockReady ? classPhase(occurrence, nowMs) : 'unknown';
  const isToday = effectiveSessionDate === pktnow.dateString;
  const isPastDate = clockReady && effectiveSessionDate < pktnow.dateString;
  const isOngoing = phase === 'live' && !slot.is_cancelled;
  const isFinished = phase === 'ended' || Boolean(slot.is_cancelled);
  const isUpcoming = phase === 'scheduled' || phase === 'joining';
  const secsUntilStart = occurrence ? Math.max(0, Math.ceil((occurrence.startMs - nowMs) / 1000)) : 0;
  const minsUntilStart = Math.floor(secsUntilStart / 60);
  const joinWindow = !slot.is_cancelled && (phase === 'joining' || phase === 'live');
  const localTime = occurrence ? formatClassOccurrence(occurrence, viewerTimeZone()) : null;
  const fetchLink = async () => {
    if (!clockReady || document.hidden || !studentId || !slot.id || slot.is_cancelled || isFinished || pending.current === key) return;
    pending.current = key;
    const n = ++requestId.current;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session || session.user.id !== studentId) {
        if (n === requestId.current) setMeeting({ key, hasLink: false, link: null, error: 'Sign in again to check the meeting link.' });
        return;
      }
      const params = new URLSearchParams({ slot: slot.id, date: effectiveSessionDate });
      const res = await fetch('/api/student-class-meeting?' + params, {
        headers: { Authorization: 'Bearer ' + session.access_token },
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (n !== requestId.current) return;
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          setMeeting({ key, hasLink: false, link: null, restricted: res.status === 403, error: res.status === 401 ? 'Sign in again to check the meeting link.' : undefined });
        } else if (res.status === 409) {
          setMeeting({ key, hasLink: false, link: null, error: 'Meeting link needs correction by your teacher.' });
        } else {
          setMeeting({ key, hasLink: false, link: null, error: 'Could not verify the meeting link. Please retry.' });
        }
        return;
      }
      const body = await res.json();
      if (n === requestId.current) {
        const nextLink = body.link || null;
        setMeeting({
          key,
          hasLink: Boolean(body.hasLink || nextLink),
          link: nextLink,
          teacher: body.teacher,
          restricted: false,
        });
      }
    } catch {
      if (n === requestId.current) setMeeting({ key, hasLink: false, link: null, error: 'Could not verify the meeting link. Please retry.' });
    } finally {
      if (n === requestId.current) pending.current = null;
    }
  };
  useEffect(() => {
    if (!clockReady) { setMeeting(undefined); return; }
    if (!studentId || !slot.id || slot.is_cancelled || isFinished) return;
    void fetchLink();
    // A five-second fallback also catches link updates when Realtime is offline.
    const timer = joinWindow ? setInterval(fetchLink, 5000) : null;
    const resume = () => { if (!document.hidden) void fetchLink(); };
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      ++requestId.current; pending.current = null;
      if (timer) clearInterval(timer);
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [key, joinWindow, clockReady, isFinished, slot.is_cancelled]);
  useRealtimeTable({ table: 'class_session_links', filter: 'slot_id=eq.' + slot.id, debounceMs: 250, onAny: fetchLink });
  useRealtimeTable({ table: 'class_slots', filter: 'id=eq.' + slot.id, debounceMs: 250, onAny: fetchLink });
  useRealtimeTable({ table: 'live_sessions', filter: 'slot_id=eq.' + slot.id, debounceMs: 250, onAny: fetchLink });

  const handleMarkAttendance = async () => {
    if (!studentId || !isOngoing || isMarking) return;
    setIsMarking(true);
    try {
      const rec = await markStudentSelfAttendance(studentId, slot.id, effectiveSessionDate);
      setLocalAttendance(rec);
      onAttendanceMarked?.(slot.id, rec);
    } catch (err) {
      console.error('[StudentClassCard] Failed to mark attendance:', err);
      toast.error(err instanceof Error ? err.message : 'Attendance claim was not saved. Please retry.');
    } finally {
      setIsMarking(false);
    }
  };

  const handleJoinClass = () => {
    const authoritativeNow = serverClassNow();
    if (authoritativeNow === null || !occurrence || !['joining', 'live'].includes(classPhase(occurrence, authoritativeNow)) || !joinWindow || !targetUrl) return;
    if (isOngoing && (!localAttendance || (localAttendance.status === 'absent' && !['teacher','admin'].includes(localAttendance.marked_by || '')))) {
      handleMarkAttendance();
    }
    if (targetUrl) {
      try {
        window.open(targetUrl, '_blank', 'noopener,noreferrer');
      } catch (err) {
        console.warn('Window open fallback:', err);
      }
    }
  };

  // Formatted countdown string
  const renderCountdown = () => {
    if (!clockReady || !occurrence || isPastDate && !joinWindow || isFinished) return null;
    if (minsUntilStart <= 10) {
      const mins = Math.floor(secsUntilStart / 60);
      const secs = secsUntilStart % 60;
      return `${mins}m ${secs.toString().padStart(2, '0')}s`;
    }
    const hours = Math.floor(minsUntilStart / 60);
    const mins = minsUntilStart % 60;
    return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
  };

  const theme = getSubjectCardClasses(subject);

  return (
    <div
      data-session-state={isFinished ? "ended" : isOngoing ? "live" : "upcoming"}
      className={`sch-student-class-card rounded-2xl border p-4 sm:p-5 transition-all duration-200 border-l-[4px] flex flex-col justify-between gap-3.5 shadow-2xs ${
        isFinished
          ? 'bg-slate-50 border-slate-200 border-l-slate-300 opacity-85'
          : isOngoing
          ? 'bg-white border-emerald-300 border-l-emerald-500 shadow-xs'
          : isNextOrLive
          ? 'bg-white border-violet-300 border-l-violet-600 shadow-xs'
          : 'bg-white border-violet-200/90 border-l-violet-400'
      }`}
    >
      {/* Header Info */}
      <div className="sch-class-heading flex items-start justify-between gap-3">
        <span className="sch-class-icon" aria-hidden="true"><Calendar size={21}/></span>
        <div className="space-y-1 min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-base sm:text-lg font-bold text-[#1E1B2E] break-words">
              {subject}
            </h3>
            {cleanGrade && (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                Grade {cleanGrade}
              </span>
            )}
            {boardLabel && (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-violet-50 text-violet-700 border border-violet-200">
                {boardLabel}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 text-xs text-slate-600 flex-wrap">
            <span>{teacherName}</span>
            {substituteTeacher && (
              <span className="text-[10px] font-semibold text-violet-700 bg-violet-100 px-1.5 py-0.2 rounded">
                Substitute
              </span>
            )}
          </div>
        </div>

        {/* Status Pill */}
        <div className="shrink-0">
          {(!clockReady || !occurrence) ? <span className="text-xs text-neutral-500">{clockReady ? "Time unavailable" : "Syncing time…"}</span> : isOngoing ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-2.5 py-1 rounded-full animate-pulse">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
              {effectiveLink ? "Live Now" : "Class in progress"}
            </span>
          ) : isFinished ? (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-neutral-500 dark:text-neutral-400 bg-neutral-100 dark:bg-neutral-800 px-2.5 py-1 rounded-full border border-neutral-200 dark:border-neutral-700">
              <Clock size={12} />
              Ended
            </span>
          ) : isNextOrLive ? (
            <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 px-2.5 py-1 rounded-full border border-amber-300 dark:border-amber-800">
              Next Up
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-neutral-600 dark:text-neutral-400 bg-neutral-100 dark:bg-neutral-800 px-2.5 py-1 rounded-full border border-neutral-200 dark:border-neutral-700">
              Scheduled
            </span>
          )}
        </div>
      </div>

      {/* Class Timing */}
      <div className="sch-class-time flex items-center gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800/80 text-xs text-neutral-600 dark:text-neutral-400">
        <Clock size={14} className={isOngoing ? 'text-emerald-500' : 'text-neutral-400'} />
        <span className="font-semibold text-neutral-800 dark:text-neutral-200">
          {formatTime12h(slot.start_time)} – {formatTime12h(slot.end_time)} PKT
        </span>
        <span>•</span>
        <span>{calcDuration(slot.start_time, slot.end_time) || '1 hr'}</span>
      </div>

      {localTime && <p className="text-xs text-neutral-600 dark:text-neutral-400" data-local-class-time>Your time: {localTime}</p>}

      {/* Single State Action / Badge Slot */}
      <div className="sch-class-action pt-1">
        {!clockReady && <p role="status" className="text-xs text-neutral-500">Synchronizing with Scholario time. Joining will be available when connected.</p>}
        {/* State 1: Finished */}
        {isFinished && (
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-neutral-100/70 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700 text-xs">
            {localAttendance?.status === 'present' || localAttendance?.status === 'late' ? (
              <span className="inline-flex items-center gap-1.5 font-bold text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 size={15} />
                Attended ({localAttendance.status === 'late' ? 'Late' : 'Present'})
              </span>
            ) : localAttendance?.status === 'absent' && (localAttendance.marked_by === 'teacher' || localAttendance.marked_by === 'admin') ? (
              <span className="inline-flex items-center gap-1.5 font-bold text-rose-600 dark:text-rose-400">
                <XCircle size={15} />
                Missed (Absent)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 font-medium text-neutral-500 dark:text-neutral-400">
                <Clock size={15} />
                Class Ended
              </span>
            )}
            <span className="text-[11px] text-neutral-500 dark:text-neutral-400">Session closed</span>
          </div>
        )}

        {clockReady && !isFinished && !effectiveLink && freshMeeting?.error && (
          <div role="status" className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 p-3 text-xs font-semibold">
            <span>{freshMeeting.error}</span>
            <button type="button" className="shrink-0 underline" onClick={() => void fetchLink()}>Retry</button>
          </div>
        )}
        {!isFinished && isOngoing && freshMeeting?.restricted && (
          <p className="text-xs font-semibold text-amber-800 mb-2">Link locked — verify enrollment/fee status</p>
        )}
        {/* State 2: Ongoing */}
        {isOngoing && (
          <div>
            {!effectiveLink && !freshMeeting?.error && !freshMeeting?.restricted && <p role="status" className="text-xs text-neutral-600 mb-2">Waiting for teacher link. This updates automatically.</p>}
            {effectiveLink && joinWindow ? (
              <button
                type="button"
                onClick={handleJoinClass}
                className="min-h-[44px] min-w-[44px] w-full py-2.5 px-4 rounded-xl font-black text-sm bg-violet-600 hover:bg-violet-700 text-white flex items-center justify-center gap-2 shadow-xs transition-all cursor-pointer"
              >
                <Video size={17} />
                <span>Join Now</span>
                {(!localAttendance || (localAttendance.status === 'absent' && !['teacher','admin'].includes(localAttendance.marked_by || ''))) && (
                  <span className="text-[11px] font-semibold text-violet-100 bg-white/15 px-2 py-0.5 rounded-md">
                    Marks attendance
                  </span>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleMarkAttendance}
                disabled={isMarking || Boolean(localAttendance && localAttendance.status !== 'absent')}
                className={`min-h-[44px] min-w-[44px] w-full py-2.5 px-4 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all shadow-xs ${
                  localAttendance?.status === 'present' || localAttendance?.status === 'late'
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-300'
                    : localAttendance?.status === 'pending'
                    ? 'bg-violet-50 text-violet-700 border border-violet-300'
                    : 'bg-violet-600 hover:bg-violet-700 text-white font-black cursor-pointer'
                }`}
              >
                {localAttendance?.status === 'present' || localAttendance?.status === 'late' ? (
                  <>
                    <CheckCircle2 size={16} />
                    <span>Attendance Confirmed</span>
                  </>
                ) : localAttendance?.status === 'pending' ? (
                  <>
                    <Clock size={16} />
                    <span>Attendance Claim Submitted</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={16} />
                    <span>{isMarking ? 'Submitting...' : freshMeeting?.error || freshMeeting?.restricted ? 'Mark Attendance' : 'Mark Attendance (Link Pending)'}</span>
                  </>
                )}
              </button>
            )}
            {effectiveLink && localAttendance && ['present', 'late', 'pending'].includes(localAttendance.status || '') && (
              <div className="sch-class-attendance-status"><CheckCircle2 size={15}/>
                <span>{localAttendance.status === 'pending' ? 'Attendance claim submitted for review' : 'Attendance confirmed'}</span>
              </div>
            )}
          </div>
        )}

        {/* State 3: Upcoming */}
        {isUpcoming && (
          <div>
            {effectiveLink && joinWindow ? (
              <button
                type="button"
                onClick={handleJoinClass}
                className="min-h-[44px] min-w-[44px] w-full py-2.5 px-4 rounded-xl font-black text-sm bg-violet-600 hover:bg-violet-700 text-white flex items-center justify-center gap-2 shadow-xs transition-all cursor-pointer"
              >
                <Video size={17} />
                <span>Join Now</span>
                <span className="text-[11px] font-semibold text-violet-100 bg-white/15 px-2 py-0.5 rounded-md">
                  Starts in {renderCountdown()}
                </span>
              </button>
            ) : hasLink ? (
              <div
                title="Class link is ready. Unlocks 10 minutes before class start time."
                className="min-h-[44px] min-w-[44px] w-full py-2.5 px-4 rounded-xl text-xs font-semibold bg-violet-50 border border-violet-200 text-violet-800 flex items-center justify-between"
              >
                <div className="flex items-center gap-2">
                  <Play size={14} className="text-violet-600 shrink-0" />
                  <span>Link ready</span>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-violet-700">
                  <Lock size={12} />
                  <span>
                    {isToday && renderCountdown() ? `Starts in ${renderCountdown()}` : 'Unlocks 10m before'}
                  </span>
                </div>
              </div>
            ) : freshMeeting?.error ? null : freshMeeting?.restricted ? (
              <div
                title="Your account fee status or class enrollment currently restricts live meeting link access."
                className="min-h-[44px] min-w-[44px] w-full py-2.5 px-4 rounded-xl text-xs font-semibold bg-amber-50 border border-amber-200 text-amber-900 flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle size={14} className="text-amber-600 shrink-0" />
                  <span className="truncate">Link locked — verify enrollment/fee status</span>
                </div>
              </div>
            ) : (
              <div
                title="Your teacher will publish the class link before session start time."
                className="min-h-[44px] min-w-[44px] w-full py-2.5 px-4 rounded-xl text-xs font-medium bg-[#F7F5FF] border border-dashed border-violet-200 text-slate-600 flex items-center justify-between"
              >
                <div className="flex items-center gap-2">
                  <VideoOff size={14} className="text-slate-400 shrink-0" />
                  <span>Waiting for teacher link</span>
                </div>
                {(isToday || joinWindow) && renderCountdown() && (
                  <span className="text-[11px] font-semibold text-violet-700">
                    Starts in {renderCountdown()}
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default StudentClassCard;
