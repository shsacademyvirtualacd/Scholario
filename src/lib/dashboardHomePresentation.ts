import { assessmentWindowState } from './testDeadline';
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


// Only the authenticated student projection may identify completed attempts.
// An unknown flag is not a verified outstanding test.
export function nextDashboardAssessment<T extends {id:string;starts_at?:string|null;due_date:string;has_submission?:boolean;history_only?:boolean}>(rows:readonly T[],now=Date.now()) {
  const pktDay=(ms:number)=>Math.floor((ms+5*3600000)/86400000);
  return rows.flatMap(test=>{
    if(test.has_submission!==false||test.history_only)return [];
    const window=assessmentWindowState(test.starts_at,test.due_date,now);
    if(!window||window.phase==='closed')return [];
    // Include an active paper even when its window crosses midnight PKT.
    if(window.phase==='upcoming'&&pktDay(window.start)!==pktDay(now))return [];
    return [{test,window}];
  }).sort((a,b)=>Number(a.window.phase!=='open')-Number(b.window.phase!=='open')||a.window.start-b.window.start||a.test.id.localeCompare(b.test.id))[0]??null;
}
