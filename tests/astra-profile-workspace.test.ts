import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(p:string)=>readFileSync(p,'utf8');
test('profile retains real security, privacy and sign-out actions for each account',()=>{
  for(const role of ['student','teacher','admin']){
    const source=read('src/pages/'+role+'/ProfilePage.tsx');
    assert.match(source,/ProfilePageContent key=\{profile\?\.id/);
    assert.match(source,/<AccountSecurityCard \/>/);
    assert.match(source,/onClick=\{handleProfileSignOut\}/);
    assert.match(source,/<ProfileWorkspaceDisclosure/);
    assert.match(source,/sch-profile-main/);
    assert.match(source,/sch-profile-workspace/);
    assert.match(source,/<ProfileAvatar/);
  }
  const student=read('src/pages/student/ProfilePage.tsx');
  assert.match(student,/<PushNotificationSettings \/>/);
  assert.match(student,/<ChatPrivacySettingCard \/>/);
  assert.match(student,/<StudentDataRightsCard \/>/);
  assert.doesNotMatch(student,/feeConfig\?\.amount \|\| 3000/);
  const disclosure=read('src/components/common/ProfileWorkspace.tsx');
  assert.match(disclosure,/<details/);
  assert.match(disclosure,/\{children\}/);
});
test('profile never fabricates admin identity or teacher email and failed assignment/fee loads are explicit',()=>{
  const admin=read('src/pages/admin/ProfilePage.tsx');
  assert.doesNotMatch(admin,/admin@scholario\.pk/);
  assert.match(admin,/counts\?\.students \?\? '—'/);
  const teacher=read('src/pages/teacher/ProfilePage.tsx');
  assert.doesNotMatch(teacher,/data\[0\]\.teacher\.email/);
  assert.match(teacher,/if \(!active\) return/);
  assert.match(teacher,/Teaching assignments could not be loaded/);
  assert.match(read('src/pages/student/ProfilePage.tsx'),/Registered subjects unavailable/);
});
