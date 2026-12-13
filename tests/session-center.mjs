import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
await db.exec(`
create role anon;create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql as $$ select current_setting('test.uid')::uuid $$;
create table auth.users(id uuid,email text);
create table profiles(id uuid,role text,full_name text);
create table roster(profile_id uuid,email text,role text,suspended boolean,fee_suspended boolean);
create table classes(id uuid,board_id text,grade text);
create table subjects(id uuid,name text);
create table streams(id uuid,name text);
create table teachers(id uuid,email text,is_active boolean,full_name text);
create table class_offerings(id uuid primary key,class_id uuid,subject_id uuid,teacher_id uuid);
create table enrollments(student_id uuid,offering_id uuid);
insert into classes values('${id(10)}','fbise','9');
insert into subjects values('${id(11)}','Physics'),('${id(12)}','English');
insert into class_offerings values('${id(20)}','${id(10)}','${id(11)}','${id(2)}'),('${id(21)}','${id(10)}','${id(12)}','${id(3)}');
insert into enrollments values('${id(4)}','${id(20)}'),('${id(6)}','${id(20)}');
`);
for (let i = 1; i <= 6; i++) {
  const role = i === 1 ? 'admin' : i <= 3 ? 'teacher' : 'student';
  await db.exec(
    `insert into auth.users values('${id(i)}','user${i}'); insert into profiles values('${id(i)}','${role}','name');` +
      (i === 1
        ? ''
        : `insert into roster values('${id(i)}','user${i}','${role}',false,false)`),
  );
}
await db.exec(
  readFileSync('supabase/migrations/20261213000100_session.sql', 'utf8'),
);
async function rpc(n, action, args = {}) {
  await db.exec(`set role authenticated;set test.uid='${id(n)}'`);
  return (
    await db.query('select session_center($1,$2) as data', [
      action,
      JSON.stringify(args),
    ])
  ).rows[0].data;
}
const paper = {
  course: id(20),
  opens: '2035-01-01',
  closes: '2035-01-02',
  title: 'Physics',
  body: 'question',
};
await rpc(2, 'publish', paper);
const p = { id: (await rpc(1, 'list')).papers[0].id };
for (const n of [3, 4, 5]) {
  await assert.rejects(
    rpc(n, 'publish', { ...paper, opens: '2035-01-01 01:00' }),
  );
  await assert.rejects(rpc(n, 'read', p));
}
assert.equal((await rpc(3, 'list')).papers.length, 0);
await assert.rejects(db.query('select * from session_papers'));
await db.exec(
  "reset role;update session_papers set opens=now()-interval '1 minute'",
);
assert.equal((await rpc(4, 'read', p)).body, 'question');
for (const n of [3, 5]) await assert.rejects(rpc(n, 'read', p));
const answer = { ...p, answer: 'my work' };
await rpc(4, 'save', answer);
assert.equal((await rpc(2, 'read', p)).answers.length, 0);
await rpc(4, 'submit', answer);
await assert.rejects(rpc(4, 'save', answer));
await rpc(6, 'save', answer);
assert.equal((await rpc(2, 'read', p)).answers.length, 1);
await db.exec('reset role;update session_papers set closes=now()');
await assert.rejects(rpc(6, 'submit', answer));
assert.equal((await rpc(2, 'read', p)).answers.length, 2);
await rpc(2, 'review', { ...p, student: id(4), feedback: 'ok' });
assert.equal((await rpc(4, 'list')).papers[0].feedback, 'ok');
console.log('Session checks passed');
await db.close();
