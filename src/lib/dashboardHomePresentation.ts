import { getPKTDateString } from '../utils/pktUtils';
import { importedExamBounds, isImportedExamOpen } from './importedExamWindow';
import type { FbiseScheduleEntry } from './fbiseScheduleImportService';

type AttendanceSample = { session_date: string; status: string };
export function attendanceWeek(rows: readonly AttendanceSample[], now = Date.now()) {
  const buckets = new Map<string, { attended: number; total: number }>();
  for (let i = 6; i >= 0; i--) buckets.set(getPKTDateString(now - i * 86400000), { attended: 0, total: 0 });
  for (const row of rows) {
    const bucket = buckets.get(row.session_date);
    if (!bucket || !['present','late','absent'].includes(row.status)) continue;
    bucket.total++;
    if (row.status !== 'absent') bucket.attended++;
  }
  return Array.from(buckets, ([date, b]) => ({date, ...b, rate: b.total ? Math.round(b.attended * 100 / b.total) : null}));
}

export function upcomingDashboardExams(rows: readonly FbiseScheduleEntry[], now = Date.now()) {
  return rows.flatMap(row => {
    if (!['published', 'live'].includes(row.status) || row.setup_status === 'completed') return [];
    const bounds = importedExamBounds(row);
    if (!bounds || bounds.end < now) return [];
    return [{id: row.id, subject: row.subject, date: row.test_date, start: bounds.start, end: bounds.end, phase: row.phase_label, status: row.status, isLive: isImportedExamOpen(row, now)}];
  }).sort((a,b) => a.start-b.start || a.id.localeCompare(b.id)).slice(0,3);
}
