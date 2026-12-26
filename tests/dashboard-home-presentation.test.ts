import test from 'node:test';
import assert from 'node:assert/strict';
import { attendanceWeek, upcomingDashboardExams } from '../src/lib/dashboardHomePresentation';
import type { FbiseScheduleEntry } from '../src/lib/fbiseScheduleImportService';

test('weekly chart represents actual PKT attendance, omits pending and distinguishes zero from no records',()=>{
 const now=Date.parse('2026-12-28T00:15:00+05:00');
 const result=attendanceWeek([{session_date:'2026-12-28',status:'absent'},{session_date:'2026-12-27',status:'present'},{session_date:'2026-12-27',status:'late'},{session_date:'2026-12-27',status:'pending'},{session_date:'2026-12-01',status:'present'}],now);
 assert.equal(result.length,7);assert.deepEqual(result.at(-1),{date:'2026-12-28',attended:0,total:1,rate:0});
 assert.deepEqual(result.at(-2),{date:'2026-12-27',attended:2,total:2,rate:100});
 assert.equal(result[0].rate,null);
});
test('home exam preview uses published schedule window and never exposes paper URL or notes',()=>{
 const now=Date.parse('2026-12-28T15:45:00+05:00');
 const entry=(id:string, status:string,start:string,end:string,setup='ready')=>({id,status,setup_status:setup,test_date:'2026-12-28',start_time:start,end_time:end,subject:'Physics',phase_label:'Round 1',paper_file_url:'private',test_url:'private',instructions:'private'} as FbiseScheduleEntry);
 const result=upcomingDashboardExams([entry('future','published','17:00','17:30'),entry('next','published','16:00','16:30'),entry('draft','draft','16:00','17:00'),entry('closed','closed','16:00','17:00'),entry('expired','published','13:00','14:00'),entry('live','live','15:30','16:00','live'),entry('invalid','published','19:00','18:00')],now);
 assert.deepEqual(result.map(row=>row.id),['live','next','future']);
 assert.equal(result[0].isLive,true);assert.equal(result[1].isLive,false);assert.equal(JSON.stringify(result).includes('private'),false);
});

test('dashboard integrations retain existing class actions, staff clock and scoped assessment access', async()=>{
 const {readFileSync}=await import('node:fs');
 const read=(p:string)=>readFileSync(p,'utf8');
 const student=read('src/pages/student/StudentDashboardPage.tsx');
 const teacher=read('src/pages/teacher/TeacherDashboardPage.tsx');
 const admin=read('src/pages/admin/AdminDashboardPage.tsx');
 assert.match(student,/<StudentClassCard/);
 assert.match(student,/listFbiseEntriesForStudent/);
 assert.match(student,/visibleSchedule\?\.error/);
 assert.match(teacher,/<StaffAttendanceWidget standalone=\{false\} dashboardCompact/);
 assert.match(teacher,/teacher-student-attendance/);
 assert.match(teacher,/handleMarkAllPresent/);
 assert.match(admin,/getAllAttendance\(true\)/);
 assert.match(admin,/getOverallAttendanceStats\(verifiedRows\)/);
 assert.match(admin,/day\.rate === null \? '—'/);
 assert.match(read('src/components/common/portal-shell.css'),/@media\(prefers-reduced-motion:reduce\)/);
 assert.match(read('src/components/common/portal-shell.css'),/\.portal-workspace \.portal-page-content \{animation:portal-content-arrive/);
});
