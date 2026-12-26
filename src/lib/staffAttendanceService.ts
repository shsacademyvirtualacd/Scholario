import { supabase } from './supabase';
import type {
  StaffShift,
  StaffAttendanceLog,
  StaffPresenceSummary,
  ClockInPayload,
  ClockOutPayload,
  HeartbeatPayload,
  StaffShiftSegment,
  StaffAttendanceStatus,
} from '../types/staffAttendance';
import type { Profile } from '../types/database';

// A successful attendance operation must have a remote receipt. Historical
// local-only records are deliberately left untouched, but never shown as saved.
function requireResult<T>(data: T | null, error: { message?: string } | null, label: string): T {
  if (error) throw new Error(label + ': ' + (error.message || 'Database request failed'));
  if (data == null) throw new Error(label + ': No database receipt. Refresh and try again.');
  return data;
}

/**
 * Parses "HH:MM" into minutes from midnight
 */
export function timeToMinutes(timeStr: string): number {
  if (!timeStr) return 0;
  const [h, m] = timeStr.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Returns current day of week: 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat, 7=Sun
 */
export function getCurrentDayOfWeek(date = new Date()): number {
  const day = date.getDay(); // 0=Sun, 1=Mon...
  return day === 0 ? 7 : day;
}

/**
 * Formats seconds into human-readable HH:MM:SS or "Xh Ym"
 */
export function formatDurationHuman(seconds: number): string {
  if (!seconds || seconds <= 0) return '0m';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hrs > 0) {
    return `${hrs}h ${mins}m`;
  }
  return `${mins}m`;
}

export function formatDurationTimer(seconds: number): string {
  if (!seconds || seconds < 0) return '00:00:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
}

/**
 * Finds the currently active or upcoming segment for a shift given a specific time
 */
export function getActiveOrUpcomingSegment(
  shift: StaffShift,
  targetDate = new Date()
): { segment: StaffShiftSegment; isCurrentlyActive: boolean; minutesUntilStart: number } | null {
  if (!shift || !shift.segments || shift.segments.length === 0) return null;

  const currentMins = targetDate.getHours() * 60 + targetDate.getMinutes();

  // 1. Check if currently inside any segment
  for (const seg of shift.segments) {
    const startMins = timeToMinutes(seg.start_time);
    const endMins = timeToMinutes(seg.end_time);

    // If within segment (or within 30 min before start)
    if (currentMins >= startMins - 30 && currentMins <= endMins + shift.grace_period_minutes) {
      return {
        segment: seg,
        isCurrentlyActive: currentMins >= startMins && currentMins <= endMins,
        minutesUntilStart: Math.max(0, startMins - currentMins),
      };
    }
  }

  // 2. Find next upcoming segment today
  const upcoming = shift.segments
    .filter((s) => timeToMinutes(s.start_time) > currentMins)
    .sort((a, b) => timeToMinutes(a.start_time) - timeToMinutes(b.start_time))[0];

  if (upcoming) {
    const startMins = timeToMinutes(upcoming.start_time);
    return {
      segment: upcoming,
      isCurrentlyActive: false,
      minutesUntilStart: startMins - currentMins,
    };
  }

  // Fallback to first segment
  return {
    segment: shift.segments[0],
    isCurrentlyActive: false,
    minutesUntilStart: 0,
  };
}

/**
 * Evaluates lateness for clock-in against scheduled segment start time
 */
export function evaluateLateness(
  clockInTime: Date,
  segmentStartTimeStr: string,
  gracePeriodMinutes = 15
): { isLate: boolean; minutesLate: number } {
  if (!segmentStartTimeStr) return { isLate: false, minutesLate: 0 };

  const clockInMins = clockInTime.getHours() * 60 + clockInTime.getMinutes();
  const scheduledStartMins = timeToMinutes(segmentStartTimeStr);

  const diff = clockInMins - scheduledStartMins;
  if (diff > gracePeriodMinutes) {
    return { isLate: true, minutesLate: diff };
  }
  return { isLate: false, minutesLate: 0 };
}

// ─── API & Database Calls ───────────────────────────────────────────────────

/**
 * Fetch all staff shifts, optionally filtered by staff_id
 */
export async function getStaffShifts(staffId?: string): Promise<StaffShift[]> {
  let query = (supabase as any).from('staff_shifts').select('*').order('created_at', { ascending: false });
  if (staffId) query = query.eq('staff_id', staffId);
  const { data, error } = await query;
  return requireResult(data, error, 'Unable to load staff shifts') as StaffShift[];
}

/**
 * Upsert staff shift
 */
export async function upsertStaffShift(shift: Partial<StaffShift>): Promise<StaffShift> {
  const { data, error } = await (supabase as any).from('staff_shifts')
    .upsert({ ...shift, updated_at: new Date().toISOString() }).select().single();
  return requireResult(data, error, 'Unable to save staff shift') as StaffShift;
}

export async function deleteStaffShift(shiftId: string): Promise<boolean> {
  const { data, error } = await (supabase as any).from('staff_shifts').delete().eq('id', shiftId).select('id').single();
  requireResult(data, error, 'Unable to delete staff shift');
  return true;
}

/**
 * Fetch staff attendance logs
 */
export async function getStaffAttendanceLogs(options?: {
  staffId?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
}): Promise<StaffAttendanceLog[]> {
  let query = (supabase as any).from('staff_attendance_logs').select('*').order('clock_in_at', { ascending: false });
  if (options?.staffId) query = query.eq('staff_id', options.staffId);
  if (options?.startDate) query = query.gte('clock_in_at', `${options.startDate}T00:00:00+05:00`);
  if (options?.endDate) query = query.lte('clock_in_at', `${options.endDate}T23:59:59.999+05:00`);
  if (options?.limit) query = query.limit(options.limit);
  const { data, error } = await query;
  return requireResult(data, error, 'Unable to load staff attendance') as StaffAttendanceLog[];
}

/**
 * Get active (currently clocked-in) attendance log for a staff member
 */
export async function getActiveStaffAttendanceLog(staffId: string): Promise<StaffAttendanceLog | null> {
  const { data, error } = await (supabase as any).from('staff_attendance_logs').select('*')
    .eq('staff_id', staffId).is('clock_out_at', null).order('clock_in_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error('Unable to check open attendance session: ' + error.message);
  return data as StaffAttendanceLog | null;
}

/**
 * Clock in staff member
 */
export async function clockInStaff(payload: ClockInPayload): Promise<StaffAttendanceLog> {
  const clientTime = payload.client_time || new Date().toISOString();

  // Supabase RLS authenticates this write; never retry through a local fake log.
  const active = await getActiveStaffAttendanceLog(payload.staff_id);
  if (active) return active;

  // Direct Supabase insert
  let status: StaffAttendanceStatus = 'present';
  let notes = payload.notes || '';

  // Calculate lateness if shift provided
  if (payload.shift_id) {
    const shifts = await getStaffShifts(payload.staff_id);
    const matchedShift = shifts.find((s) => s.id === payload.shift_id);
    if (matchedShift && matchedShift.segments) {
      const segment = matchedShift.segments.find(
        (s) => s.segment_index === (payload.segment_index ?? 0)
      ) || matchedShift.segments[0];

      if (segment) {
        const { isLate, minutesLate } = evaluateLateness(
          new Date(clientTime),
          segment.start_time,
          matchedShift.grace_period_minutes
        );
        if (isLate) {
          status = 'late';
          notes = notes
            ? `${notes} (Late by ${minutesLate} mins)`
            : `Late by ${minutesLate} mins (Grace: ${matchedShift.grace_period_minutes}m)`;
        }
      }
    }
  }

  const logRecord: Partial<StaffAttendanceLog> = {
    staff_id: payload.staff_id,
    shift_id: payload.shift_id || null,
    segment_index: payload.segment_index ?? 0,
    clock_in_at: clientTime,
    clock_out_at: null,
    status,
    notes: notes || null,
    idle_flagged: false,
    idle_minutes: 0,
    device_info: typeof navigator !== 'undefined' ? navigator.userAgent : 'Web Browser',
    last_heartbeat_at: clientTime,
  };

  const { data, error } = await (supabase as any).from('staff_attendance_logs').insert(logRecord).select().single();
  return requireResult(data, error, 'Clock in was not confirmed') as StaffAttendanceLog;
}

/**
 * Clock out staff member
 */
async function closeRemoteSession(logId: string, time: string, appendNote: string | undefined, label: string): Promise<StaffAttendanceLog> {
  const { data, error } = await (supabase as any).from('staff_attendance_logs')
    .select('*').eq('id', logId).single();
  const existing = requireResult(data, error, label) as StaffAttendanceLog;
  if (existing.clock_out_at) throw new Error('This attendance session is already closed. Refresh attendance.');
  const start = Date.parse(existing.clock_in_at);
  const end = Date.parse(time);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end > Date.now() + 1000) {
    throw new Error('Choose a valid clock-out time between clock-in and now.');
  }
  const notes = appendNote ? [existing.notes, appendNote].filter(Boolean).join(' | ') : existing.notes;
  const saved = await (supabase as any).from('staff_attendance_logs').update({
    clock_out_at: time, total_active_seconds: Math.floor((end - start) / 1000),
    notes, updated_at: new Date().toISOString(),
  }).eq('id', logId).is('clock_out_at', null).select().single();
  return requireResult(saved.data, saved.error, label) as StaffAttendanceLog;
}

export async function clockOutStaff(payload: ClockOutPayload): Promise<StaffAttendanceLog> {
  return closeRemoteSession(payload.log_id, payload.client_time || new Date().toISOString(),
    payload.notes, 'Clock out was not confirmed');
}

export async function adminCloseStaffSession(payload: {
  log_id: string; clock_out_at: string; notes: string; admin_name?: string;
}): Promise<StaffAttendanceLog> {
  const note = `[Admin closed${payload.admin_name ? ` by ${payload.admin_name}` : ''}: ${payload.notes}]`;
  const saved = await closeRemoteSession(payload.log_id, payload.clock_out_at || new Date().toISOString(), note,
    'Admin close was not confirmed');
  // Existing optional audit table is secondary; only log once the real row was updated.
  try {
    await (supabase as any).from('admin_audit_logs').insert({
      action: 'close_teacher_session', target_id: payload.log_id,
      details: { clock_out_at: saved.clock_out_at, notes: payload.notes, durationSeconds: saved.total_active_seconds },
      created_at: new Date().toISOString(),
    });
  } catch { /* The attendance row already contains the durable administrative note. */ }
  return saved;
}

/**
 * Send activity heartbeat to keep session verified and update idle status
 */
export async function sendStaffHeartbeat(payload: HeartbeatPayload): Promise<boolean> {
  const clientTime = payload.client_time || new Date().toISOString();
  const idleMins = payload.idle_minutes ?? 0;
  const isIdleFlagged = idleMins >= 30;

  const { data, error } = await (supabase as any).from('staff_attendance_logs')
    .update({ last_heartbeat_at: clientTime, idle_minutes: idleMins, idle_flagged: isIdleFlagged, updated_at: clientTime })
    .eq('id', payload.log_id).is('clock_out_at', null).select('id').single();
  requireResult(data, error, 'Attendance heartbeat was not confirmed');
  return true;
}

/**
 * Trigger auto clock-out check across all staff
 */
export async function triggerAutoClockOutSweep(): Promise<{ affectedCount: number; records: any[] }> {
  try {
    const res = await fetch('/api/staff-attendance/auto-clock-out', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    if (res.ok) {
      const result = await res.json();
      if (Number.isInteger(result?.affectedCount) && result.affectedCount >= 0 && Array.isArray(result.records)) return result;
    }
  } catch (err) {
    console.warn('[StaffAttendanceService] Auto clock-out trigger note:', err);
  }

  throw new Error('Automatic clock-out could not be confirmed by the server. No local records were changed.');
}

/**
 * Consolidates presence summaries for all staff members today
 */
export function buildStaffPresenceSummaries(
  staffProfiles: Profile[],
  allShifts: StaffShift[],
  allLogs: StaffAttendanceLog[],
  targetDateStr = new Date().toISOString().slice(0, 10)
): StaffPresenceSummary[] {
  const currentDayOfWeek = getCurrentDayOfWeek();

  return staffProfiles.map((staff) => {
    // Find active shift assigned to this staff member for today's day of week
    const staffShifts = allShifts.filter((s) => s.staff_id === staff.id && s.is_active);
    const todayShift = staffShifts.find((s) => s.days_of_week.includes(currentDayOfWeek)) || staffShifts[0] || null;

    // Filter today's logs for this staff member
    const todayLogs = allLogs.filter(
      (l) => l.staff_id === staff.id && l.clock_in_at.startsWith(targetDateStr)
    );

    // Active log (no clock_out_at)
    const activeLog = todayLogs.find((l) => !l.clock_out_at) || null;

    // Calculate total hours worked today across all segments (summing broken/split shifts)
    let totalSeconds = 0;
    todayLogs.forEach((log) => {
      if (log.clock_out_at) {
        const inTime = new Date(log.clock_in_at).getTime();
        const outTime = new Date(log.clock_out_at).getTime();
        totalSeconds += Math.max(0, Math.floor((outTime - inTime) / 1000));
      } else {
        // Active: sum elapsed so far
        const inTime = new Date(log.clock_in_at).getTime();
        const now = Date.now();
        totalSeconds += Math.max(0, Math.floor((now - inTime) / 1000));
      }
    });

    const activeSegInfo = todayShift ? getActiveOrUpcomingSegment(todayShift) : null;
    const hasIdleWarning = activeLog ? activeLog.idle_flagged : false;
    const isAutoClockedOutToday = todayLogs.some((l) => l.status === 'auto_clocked_out');

    return {
      staff_id: staff.id,
      staff_name: staff.full_name || 'Staff Member',
      email: (staff as any).email || (staff.phone ? `Phone: ${staff.phone}` : 'Remote Staff'),
      role: staff.role || 'teacher',
      avatar_url: staff.avatar_url,
      current_shift: todayShift,
      active_log: activeLog,
      is_clocked_in: !!activeLog,
      today_logs: todayLogs,
      total_today_hours: Number((totalSeconds / 3600).toFixed(2)),
      has_idle_warning: hasIdleWarning,
      is_auto_clocked_out_today: isAutoClockedOutToday,
      active_segment: activeSegInfo?.segment || null,
    };
  });
}
