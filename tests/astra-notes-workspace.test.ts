import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {noteMonth,sortNotes,noteTitle,noteSubject} from '../src/components/common/noteWorkspaceModel';
import type {Note} from '../src/types';
const read=(p:string)=>readFileSync(p,'utf8');
const notes=[
 {id:'a',title:'Zeta',chapter_name:'Wave properties',created_at:'2026-12-31T18:59:00Z',offering:{subject_name:'Physics'}},
 {id:'b',title:'Alpha',chapter_name:'Acids',created_at:'2026-12-31T19:00:00Z',offering:{subject_name:'Chemistry'}},
 {id:'c',title:'Biology',chapter_name:'',created_at:'invalid',offering:{subject_name:'Biology'}},
] as Note[];
test('notes grouping uses Pakistan month boundary, sorts real notes, does not broaden empty filters',()=>{
 assert.equal(noteMonth(notes[0].created_at),'2026-12');
 assert.equal(noteMonth(notes[1].created_at),'2027-01');
 assert.equal(noteMonth(notes[2].created_at),'');
 assert.deepEqual(sortNotes(notes,'newest').map(n=>n.id),['b','a','c']);
 assert.deepEqual(sortNotes(notes,'oldest').map(n=>n.id),['a','b','c']);
 assert.deepEqual(sortNotes(notes,'title').map(n=>n.id),['b','c','a']);
 assert.deepEqual(sortNotes(notes,'newest','2027-01').map(n=>n.id),['b']);
 assert.deepEqual(sortNotes(notes,'newest','2026-11'),[]);
 assert.equal(noteTitle(notes[2]),'Biology'); assert.equal(noteSubject(notes[0]),'Physics');
 assert.deepEqual(notes.map(n=>n.id),['a','b','c']);
});
test('notes workspace keeps controls and access scope; no fabricated counts or teacher upload',()=>{
 const student=read('src/pages/student/NotesPage.tsx'),teacher=read('src/pages/teacher/TeacherNotesPage.tsx'),admin=read('src/pages/admin/NotesManagerPage.tsx');
 for(const [source,role] of [[student,'student'],[teacher,'teacher'],[admin,'admin']]){
  assert.match(source,new RegExp('NotesWorkspace role="'+role+'"'));
  assert.match(source,/key=\{profile\?\.id/);
  assert.match(source,/generation\.current/);
  assert.match(source,/NoteViewerModal/);
 }
 assert.match(student,/getNotesForOfferings\(ids, true\)/);
 assert.match(teacher,/getNotesForOfferings\(ids,true\)/);
 assert.match(teacher,/if\(!teacherId\)/);
 assert.match(teacher,/next\.filter\(n=>allowed\.has\(n\.offering_id\)\)/);
 assert.doesNotMatch(teacher,/onUpload=|onDelete=|'t1'/);
 assert.match(admin,/onUpload=\{handleUploadTrigger\}/);
 assert.match(admin,/onDelete=\{handleDeleteTrigger\}/);
 assert.match(admin,/onConfirm=\{handleConfirmDelete\}/);
 assert.match(admin,/const receipt = await deleteNote\(targetId\)/);
 const workspace=read('src/components/common/NotesWorkspace.tsx');
 assert.match(workspace,/await downloadNoteBlob\(note,setProgress\)/);
 assert.match(workspace,/blocked=\{unavailable\}/);
 assert.match(workspace,/sortNotes\(notes,sort,month\)/);
 assert.match(workspace,/<NotesFilter label="Month"/);
 assert.match(workspace,/role==='student'&&recentId\?rows\.find/);
 assert.doesNotMatch(workspace,/Page 2 of 8|100%|Wave properties/);
 assert.match(read('src/components/common/notes-workspace.css'),/prefers-reduced-motion/);
 assert.doesNotMatch(read('src/components/student/NoteViewerModal.tsx'),/<X size=/);
});
