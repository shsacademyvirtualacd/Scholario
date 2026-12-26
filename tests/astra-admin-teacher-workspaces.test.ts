import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('admin calendar preserves existing weekly overview and slot edit/select callbacks',()=>{
 const grid=readFileSync('src/components/admin/schedule/WeeklyGrid.tsx','utf8');
 const admin=readFileSync('src/pages/admin/ScheduleManagerPage.tsx','utf8');
 assert.match(grid,/if \(!showMobileWeekMiniGrid\)/);
 assert.match(grid,/workspaceScheduleDays\(pktnow, slots, 'next-occurrence'\)/);
 assert.match(grid,/onClick=\{onSelectSlot\}/);
 assert.match(grid,/onToggleSelect=\{onToggleSelectSlot\}/);
 assert.match(grid,/onAddSlot\(activeMobileDay\)/);
 assert.match(grid,/setShowMobileWeekMiniGrid\(true\)/);
 assert.match(grid,/setShowMobileWeekMiniGrid\(false\)/);
 assert.match(grid,/<table/);
 assert.match(admin,/slots=\{filteredSlots\}/);
 assert.match(admin,/filteredSlots\.map\(\(s\) => s.id\)/);
});
test('teacher actual claims and confirmed counts stay separate and changing a mark is still protected',()=>{
 const t=readFileSync('src/pages/teacher/TeacherAttendancePage.tsx','utf8');
 assert.match(t,/const totalMarked = presentCount \+ lateCount \+ absentCount/);
 assert.match(t,/const pendingCount = scopedRecords.filter\(r=>r.status==='pending'\).length/);
 assert.match(t,/const allPending=attendanceRecords.filter\(r=>r.status==='pending'\)/);
 assert.match(t,/setStatusFilter\('pending'\)/);
 assert.match(t,/setSelectedOfferingId\('all'\);setSearchQuery\(''\);setStatusFilter\('pending'\)/);
 assert.match(t,/executeAttendanceUpdate/);
 assert.match(t,/Update Recorded Attendance/);
 assert.match(t,/to="\/teacher\/timecard"/);
 assert.match(t,/unavailable\|\|stats.overallRate===null\?'—'/);
});
