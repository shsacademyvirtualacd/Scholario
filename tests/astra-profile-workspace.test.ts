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
    assert.doesNotMatch(source,/<ProfileWorkspaceDisclosure/);
    assert.match(source,/sch-profile-identity/);
    assert.match(source,/sch-profile-settings/);
    assert.match(source,/sch-profile-hero-line/);
    assert.ok(source.indexOf("<AccountSecurityCard />")<source.indexOf("Workspace &amp; preferences"));
    assert.match(source,/<ProfileAvatar/);
  }
  const student=read('src/pages/student/ProfilePage.tsx');
  assert.match(student,/<PushNotificationSettings \/>/);
  assert.match(student,/<ChatPrivacySettingCard \/>/);
  assert.match(student,/<StudentDataRightsCard \/>/);
  assert.doesNotMatch(student,/feeConfig\?\.amount \|\| 3000/);
  const css=read('src/profile-page.css');
  assert.match(css,/grid-template-columns:minmax\(265px,\.86fr\) minmax\(0,1\.75fr\)/);
  assert.match(css,/sch-profile-identity\{position:sticky/);
  assert.match(css,/overflow-wrap:anywhere/);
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

test('personal-details edit action remains single-line and does not squeeze its label on narrow screens',()=>{
  const css=read('src/profile-page.css');
  const base='\\.sch-profile-settings #profile-personal-details > \\.justify-between';
  assert.match(css,new RegExp(base+' > :is\\(div,h3\\)\\{flex:1 1 0;min-width:0\\}'));
  assert.match(css,new RegExp(base+' > button\\{flex:0 0 auto;min-height:44px;white-space:nowrap;overflow-wrap:normal;word-break:normal\\}'));
  assert.match(css,new RegExp(base+' > button svg\\{flex-shrink:0\\}'));
  for(const role of ['student','admin']){
    const source=read('src/pages/'+role+'/ProfilePage.tsx').split('id="profile-personal-details"')[1];
    assert.match(source,/^.*\n\s*<div className="flex items-center justify-between/);
    assert.match(source,/<button[\s\S]*?onClick=\{\(\) => setIsEditing\(true\)\}[\s\S]*?<span>Edit(?: details)?<\/span>/);
  }
  assert.doesNotMatch(read('src/pages/teacher/ProfilePage.tsx').split('id="profile-personal-details"')[1].split('Sign-in & Security')[0],/setIsEditing/);
});
