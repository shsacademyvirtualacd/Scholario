import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceScheduleDays, formatWorkspaceDate } from '../src/lib/workspaceSchedule';
import { getClosestDateForDayOfWeek, type PKTNow } from '../src/lib/scheduleUtils';
const sunday:PKTNow={dateString:'2026-12-27',dayIndex:6,totalMins:120,hour:2,minute:0,second:0};
test('student current-week date cells preserve historical Monday and actual attendance dates',()=>{
  const days=workspaceScheduleDays(sunday,[{day_of_week:0},{day_of_week:0,is_cancelled:true},{day_of_week:6}],'current-week');
  assert.equal(days.length,7);assert.equal(days[0].date,'2026-12-21');assert.equal(days[0].count,1);assert.equal(days[6].date,sunday.dateString);assert.equal(days[6].today,true);
});
test('teacher calendar uses next-occurrence dates matching the existing session link editor',()=>{
  const days=workspaceScheduleDays(sunday,[{day_of_week:0},{day_of_week:6,is_cancelled:true}],'next-occurrence');
  assert.deepEqual(days.map(d=>d.date),['2026-12-27','2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02']);
  for(const d of days) assert.equal(d.date,getClosestDateForDayOfWeek(d.index,sunday));
  assert.equal(days[0].count,0);assert.equal(days[1].count,1);
});
test('date labels remain stable outside Pakistan and at year rollover',()=>{
  assert.equal(formatWorkspaceDate('2027-01-01',{weekday:'long',month:'long'}),'Friday, 1 January 2027');
  assert.equal(formatWorkspaceDate('2026-12-27',{weekday:undefined,day:undefined,month:'long',year:'numeric'}),'December 2026');
});
test('timetable pages keep existing link and attendance actions and use real date cells',async()=>{
  const {readFileSync}=await import('node:fs');
  const student=readFileSync('src/pages/student/SchedulePage.tsx','utf8');
  const teacher=readFileSync('src/pages/teacher/TeacherSchedulePage.tsx','utf8');
  assert.match(student,/<StudentClassCard/);assert.match(student,/sessionDate=\{activeDayDateStr\}/);assert.match(student,/onAttendanceMarked=/);assert.match(student,/fetchError \?/);
  assert.match(teacher,/<LiveLinkEditor/);assert.match(teacher,/sessionDate=\{activeSessionDate\}/);assert.match(teacher,/workspaceScheduleDays\(pktnow, scheduleSlots, 'next-occurrence'\)/);
  assert.match(readFileSync('src/components/common/schedule-workspace.css','utf8'),/prefers-reduced-motion:reduce/);
});
test('attendance design uses real confirmed, on-time and pending records without changing attendance actions',async()=>{
  const {readFileSync}=await import('node:fs');
  const a=readFileSync('src/pages/student/AttendancePage.tsx','utf8');
  assert.match(a,/r.status!=='pending'/);
  assert.match(a,/r.status === 'present'\)\.length/);
  assert.match(a,/r.status === 'pending'\)\.length/);
  assert.match(a,/unknown \|\| totalClasses===0 \? '—'/);
  assert.match(a,/<AttendanceCalendar/);
  assert.match(a,/onSelectDay=\{handleDayClick\}/);
  assert.match(a,/setPolicyOpen\(true\)/);
});

test('teacher schedule has one Today action in the calendar, not a duplicate in its page heading',async()=>{
  const {readFileSync}=await import('node:fs');
  const page=readFileSync('src/pages/teacher/TeacherSchedulePage.tsx','utf8');
  const shared=readFileSync('src/components/common/ScheduleWorkspace.tsx','utf8');
  const header=page.match(/<header className="workspace-schedule-header">[\s\S]*?<\/header>/)?.[0];
  assert.ok(header);
  assert.doesNotMatch(header,/<button|workspace-today/);
  assert.match(page,/<ScheduleDayPanel days=\{calendarDays\} activeDay=\{activeDay\} select=\{selectDay\}/);
  assert.equal((shared.match(/className="workspace-today"/g)||[]).length,1);
  assert.match(shared,/onClick=\{\(\)=>select\(today.index\)\}>Today<\/button>/);
  assert.match(shared,/day.today\?'Today':'Selected day'/);
  const days=workspaceScheduleDays(sunday,[],'next-occurrence');
  assert.equal(days.find(d=>d.index===sunday.dayIndex)?.today,true);
  assert.equal(days.find(d=>d.index===0)?.today,false);
});
