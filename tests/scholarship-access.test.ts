import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { canOpenStudentPath, unpaidStudentHome } from '../src/lib/studentSections';
import { handleStudentSections } from '../functions/api/admin/student-sections';

const migration = 'supabase/migrations/20261214000200_student_section_access.sql';
const id = (n: number) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');

test('student route grants leave enrollment, payment and bookstore policies separate', () => {
  assert.equal(canOpenStudentPath('/student/scholarship-test', false, []), true);
  assert.equal(unpaidStudentHome([]), '/student/checkout');
  assert.equal(unpaidStudentHome(['tests']), '/student/tests?tab=timed');
  assert.equal(canOpenStudentPath('/student/tests', false, ['tests']), true);
  for (const path of ['/student', '/student/notes', '/student/schedule', '/student/chat', '/student/sage']) {
    assert.equal(canOpenStudentPath(path, false, ['tests']), false);
    assert.equal(canOpenStudentPath(path, true, []), true);
  }
  assert.equal(canOpenStudentPath('/student/notes', false, ['notes']), true);
  assert.equal(canOpenStudentPath('/student/tests', false, ['notes']), false);
});

async function fixture(db: PGlite) {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; grant usage on schema auth to authenticated;
      create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
      create table auth.users(id uuid primary key,email text);
      create table public.profiles(id uuid primary key,role text,full_name text, class_id uuid,stream_id uuid);
      create table public.roster(profile_id uuid,email text,role text,suspended boolean,fee_suspended boolean);
      create function public.is_admin() returns boolean language sql stable security definer
        set search_path='' as $$ select exists(select 1 from public.profiles where id=auth.uid() and role='admin') $$;
      create table public.fee_statuses(student_id uuid,status text);
      alter table public.fee_statuses enable row level security;
      grant select,insert,update on public.fee_statuses to authenticated;
      create policy fixture_self_fee on public.fee_statuses for all to authenticated using(student_id=auth.uid() or public.is_admin())
        with check(student_id=auth.uid() or public.is_admin());
      grant select,update on public.roster to authenticated;
      alter table public.roster enable row level security;
      create policy fixture_self_link on public.roster for all to authenticated
        using(profile_id=auth.uid()) with check(profile_id=auth.uid());
      create table public.classes(id uuid primary key,board_id text,grade text);
      create table public.subjects(id uuid default gen_random_uuid() primary key,name text unique);
      create table public.streams(id uuid default gen_random_uuid() primary key,class_id uuid,name text,unique(class_id,name));
      create table public.stream_subjects(stream_id uuid,subject_id uuid,primary key(stream_id,subject_id));
      create table public.teachers(id uuid,email text,is_active boolean,full_name text);
      create table public.class_offerings(id uuid primary key,class_id uuid,subject_id uuid,teacher_id uuid);
      create table public.enrollments(student_id uuid,offering_id uuid);
      insert into classes values('${id(100)}','fbise','9');
      insert into subjects values('${id(101)}','Physics');
      insert into class_offerings values('${id(102)}','${id(100)}','${id(101)}','${id(2)}');
      insert into teachers values('${id(2)}','member2@example.org',true,'Teacher Name');
      insert into enrollments values('${id(4)}','${id(102)}');
    `);
    for (const name of ['tests','test_submissions','notes','class_slots','class_session_links']) {
      await db.exec(`create table ${name}(description text);
        insert into ${name} values('fixture');
        alter table ${name} enable row level security;
        grant select, insert on ${name} to authenticated;
        create policy baseline on ${name} for all to authenticated using(true) with check(true);`);
    }
    for (let i = 1; i <= 15; i++) {
      const role = i === 1 ? 'admin' : i === 2 ? 'teacher' : 'student';
      const email = 'member' + i + '@example.org';
      await db.query('insert into auth.users values($1,$2)', [id(i), email]);
      await db.query('insert into profiles(id,role,full_name,class_id) values($1,$2,$3,$4)', [id(i), role, 'Member ' + i, id(100)]);
      if (i !== 1) await db.query('insert into roster values($1,$2,$3,$4,false)', [id(i),email,role,i === 15]);
    }
    await db.query("insert into fee_statuses values($1,'paid')", [id(3)]);
    await db.exec(await readFile('supabase/migrations/20261213000100_session.sql', 'utf8'));
    const sql = await readFile(migration, 'utf8');
    await db.exec(sql);
}

test('scholarship is submitted privately, graded once closed and awards exactly ten', async () => {
  const db = new PGlite();
  try {
    await fixture(db);
    const role = async (n: number) => db.exec(`reset role; set test.uid='${id(n)}'; set role authenticated;`);
    const student = async (n: number, text?: string) => {
      await role(n);
      return (await db.query<{data: any}>('select sch_scholarship_student($1) as data',[text ?? null])).rows[0].data;
    };
    const manager = async (action: string, args: object = {}) => {
      await db.exec('reset role;set role service_role');
      return (await db.query<{data: any}>('select sch_scholarship_manage($1,$2,$3) as data',
        [action,JSON.stringify(args),id(1)])).rows[0].data;
    };
    const nRows = async (name: string) => (await db.query('select * from ' + name)).rows.length;
    const grants = async () => (await db.query<{sections: string[]}>('select sch_my_extra_student_sections() as sections')).rows[0].sections;

    await role(3);
    assert.equal(await nRows('tests'),1);
    assert.equal(await nRows('notes'),1);
    assert.equal(await nRows('class_slots'),1);
    await role(2);
    await assert.doesNotReject(db.query("select session_center('list')"));
    await role(4);
    assert.equal(await nRows('tests'),0);
    assert.equal(await nRows('notes'),0);
    assert.equal(await nRows('class_slots'),0);
    await assert.rejects(db.query("insert into fee_statuses values($1,'paid')",[id(4)]), /row-level security/);
    await assert.rejects(db.query("update roster set fee_suspended=true where profile_id=$1",[id(4)]), /administrator/);
    await assert.rejects(db.query("insert into test_submissions values('not allowed')"), /row-level security/);
    await assert.rejects(db.query("select session_center('list')"), /access is not enabled/);
    await assert.rejects(db.query("select sch_session_center_core('list','{}')"), /permission denied/);
    await assert.rejects(db.query('select * from sch_scholarship_entries'), /permission denied/);
    await assert.rejects(db.query("select sch_scholarship_manage('award','{}',$1)",[id(1)]), /permission denied/);
    assert.equal((await student(4)).state,'unpublished');
    await assert.rejects(student(15),/active student/);
    await manager('publish',{title:'December',paper:'Question one',opens:'2035-01-01T00:00:00Z',closes:'2035-01-02T00:00:00Z'});
    const upcoming = await student(4);
    assert.equal(upcoming.state,'upcoming');
    assert.equal(upcoming.paper,null);
    await assert.rejects(student(4,'before the opening'), /not accepting/);
    await assert.rejects(manager('award'), /until the scholarship test closes/);
    await db.exec("reset role; update sch_scholarship_exam set opens=now()-interval '15 minutes'");
    assert.equal((await student(4)).paper,'Question one');
    for (let n=4;n<=14;n++) assert.ok((await student(n,'Final answer '+n)).submittedAt);
    const second = await student(4,'Try to replace');
    assert.equal(second.paper,null);
    assert.equal(second.score,null);
    await db.exec("reset role; update sch_scholarship_exam set closes=clock_timestamp()");
    await assert.rejects(student(4,'after closing'), /not accepting/);
    await assert.rejects(manager('award'), /Grade every submission/);
    await assert.rejects(manager('score',{student:id(4),score:101}), /whole score/);
    for (let n=4;n<=14;n++) await manager('score',{student:id(n),score:n===4 ? 100 : 80});
    assert.equal((await student(4)).score,null);
    assert.equal((await manager('award')).awarded,10);
    await assert.rejects(manager('award'), /already been finalized/);
    assert.equal((await student(4)).winner,true);
    assert.equal((await student(14)).winner,false);
    assert.equal((await student(4)).score,100);
    await db.exec('reset role');
    assert.equal((await db.query('select answer from sch_scholarship_entries where student_id=$1',[id(4)])).rows[0].answer,'Final answer 4');
    assert.equal((await db.query('select * from fee_statuses')).rows.length,1);
    await role(4);
    const after20 = Date.now() >= Date.parse('2026-12-19T19:00:00Z');
    assert.equal((await grants()).includes('tests'),after20);
    // Exercise the same rule on the other side of the time boundary in this fixture only.
    await db.exec('reset role');
    const fn = (await db.query<{definition:string}>("select pg_get_functiondef('public.sch_student_section_allowed(text)'::regprocedure) as definition")).rows[0].definition;
    await db.exec(fn.replace(/2026-12-20 00:00:00\+05/g,'2020-12-20 00:00:00+05'));
    await role(4);
    assert.deepEqual(await grants(), ['tests']);
    assert.equal(await nRows('tests'),1);
    assert.equal(await nRows('notes'),0);
    assert.equal(await nRows('class_slots'),0);
    await db.query("insert into test_submissions values('submitted')");
    const papers = await db.query<{result:any}>("select session_center('list') as result");
    assert.equal(papers.rows[0].result.staff,false);
    assert.equal(Object.keys(papers.rows[0].result.courses).length,1);

    await role(14);
    assert.deepEqual(await grants(), []);
    assert.equal(await nRows('tests'),0);
    await db.exec('reset role');
    await db.query("update student_section_grants set sections='{}' where student_id=$1",[id(4)]);
    await role(4);
    assert.deepEqual(await grants(), []);
    assert.equal(await nRows('tests'),0);
  } finally {
    await db.close();
  }
});

test('scholarship admin API requires an authenticated and trusted dashboard admin', async t => {
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = oldFetch; });
  const env = { SUPABASE_URL:'https://db.invalid', SUPABASE_SERVICE_ROLE_KEY:'fixture-only',
    SCHOLARIO_PROVISIONING_OWNER_IDS:id(1) };
  let writes = 0;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input,init);
    const url = new URL(request.url);
    if (url.pathname === '/auth/v1/user')
      return Response.json({ id:request.headers.get('Authorization')?.replace('Bearer ',''), app_metadata:{} });
    if (url.pathname === '/rest/v1/profiles') {
      const role = url.searchParams.get('id') === 'eq.' + id(1) ? 'admin' : 'student';
      return Response.json({ role });
    }
    if (url.pathname === '/rest/v1/fee_statuses') return Response.json({ status:'unpaid' });
    if (url.pathname === '/rest/v1/sch_live_stream_catalog') return Response.json([{grade:'9',stream_key:'biology',label:'Biology'}]);
    if (url.pathname === '/rest/v1/sch_live_attempts') return Response.json({ winner:false });
    if (url.pathname === '/rest/v1/student_section_grants' && request.method === 'POST') {
      ++writes;
      return new Response(null,{status:201});
    }
    if (url.pathname === '/rest/v1/rpc/sch_live_manage') {
      ++writes;
      const body = await request.json();
      assert.equal(body.admin_id,id(1));
      return Response.json({ok:true,awarded:10});
    }
    throw new Error('Unrecognized requested fixture');
  };
  const request = (path:string, actor:number|null, body:object) => handleStudentSections(new Request('https://scholario.me/api/admin/' + path, {
    method:'PUT', headers:actor ? {Authorization:'Bearer ' + id(actor)} : {},
    body:JSON.stringify(body),
  }),env);
  assert.equal((await request('scholarship-exam',null,{action:'award'})).status,401);
  assert.equal((await request('scholarship-exam',4,{action:'award'})).status,403);
  assert.equal((await request('scholarship-exam',1,{action:'score',student:id(4),score:101})).status,400);
  assert.equal((await request('student-sections?student='+id(4),1,{sections:['tests']})).status,409);
  assert.equal((await request('student-sections?student='+id(4),1,{sections:['booklets']})).status,400);
  assert.equal(writes,0);
  assert.equal((await request('student-sections?student='+id(4),1,{sections:['notes']})).status,200);
  assert.equal((await request('scholarship-exam',1,{action:'award'})).status,200);
  assert.equal(writes,2);
});

test('live grade paper serves only the current question and closes duplicate seats', async () => {
  const db = new PGlite();
  try {
    await fixture(db);
    await db.exec(await readFile('supabase/migrations/20261214000300_live_scholarship.sql','utf8'));
    const execAs = async (student: number, action: string, seat = id(200), step: number | null = null, text: string | null = null) => {
      await db.exec(`reset role; set test.uid='${id(student)}';set role authenticated`);
      return (await db.query<{result:any}>('select sch_live_exam($1,$2,$3,$4) as result',[action,seat,step,text])).rows[0].result;
    };
    const manage = async (action: string, args: object = {}) => {
      await db.exec('reset role;set role service_role');
      return (await db.query<{result:any}>('select sch_live_manage($1,$2,$3) as result',[action,JSON.stringify(args),id(1)])).rows[0].result;
    };
    const paper = {grade:'9',title:'Grade 9 live test',questions:['First private question','Second private question'],seconds:90,
      opens:'2035-01-01T00:00:00Z',closes:'2035-01-02T00:00:00Z'};
    await manage('publish',paper);
    const waiting = await execAs(4,'status');
    assert.equal(waiting.state,'upcoming');
    assert.equal(waiting.question,null);
    await assert.rejects(db.query('select * from sch_live_papers'),/permission denied/);
    await db.exec("reset role; update sch_live_papers set opens=now()-interval '1 hour'");
    const start = await execAs(4,'start');
    assert.equal(start.question,'First private question');
    assert.equal(start.questionNo,1);
    assert.ok(!JSON.stringify(start).includes('Second private question'));
    await execAs(4,'save',id(200),2,'Early next answer must be rejected');
    await execAs(4,'save',id(200),1,'My first answer');
    await db.exec("reset role; update sch_live_attempts set started_at=started_at-interval '100 seconds',ends_at=ends_at-interval '100 seconds'");
    const second = await execAs(4,'status');
    assert.equal(second.question,'Second private question');
    assert.equal(second.questionNo,2);
    await execAs(4,'save',id(200),1,'Late first answer must be rejected');
    await execAs(4,'save',id(200),2,'My second answer');
    const duplicate = await execAs(4,'status',id(201));
    assert.equal(duplicate.state,'submitted');
    assert.equal(duplicate.reason,'second_session');
    assert.equal(duplicate.question,null);
    await execAs(4,'leave',id(200),2,'Too late to overwrite');
    await db.exec('reset role');
    const row = await db.query<{answers:Record<string,string>}>('select answers from sch_live_attempts where student_id=$1',[id(4)]);
    assert.deepEqual(row.rows[0].answers,{'1':'My first answer','2':'My second answer'});

    assert.equal((await execAs(5,'start')).state,'running');
    const left = await execAs(5,'leave',id(200),1,'Preserved on leave');
    assert.equal(left.state,'submitted');
    assert.equal(left.reason,'left_exam');

    await execAs(6,'start');
    await db.exec(`reset role; update sch_live_attempts set started_at=started_at-interval '200 seconds',ends_at=ends_at-interval '200 seconds' where student_id='${id(6)}'`);
    const expired = await execAs(6,'status');
    assert.equal(expired.reason,'time');
    assert.equal(expired.state,'submitted');
    assert.equal(expired.question,null);
    await assert.rejects(manage('award'),/all scheduled class papers/);
    await db.exec("reset role; update sch_live_papers set closes=now()");
    await assert.rejects(manage('award'),/Grade all class papers/);
    for(const n of [4,5,6]) await manage('score',{student:id(n),score:100,grade:'9'});
    assert.equal((await manage('award')).awarded,3);
    assert.equal((await execAs(5,'status')).winner,true);
    await assert.rejects(manage('award'),/already|finalized/);
  } finally { await db.close(); }
});

test('grades cannot enter another stream and Statistics is a separate offered stream', async () => {
  const db = new PGlite();
  try {
    await fixture(db);
    await db.exec(await readFile('supabase/migrations/20261214000300_live_scholarship.sql','utf8'));
    await db.exec(`
      insert into streams(id,class_id,name) values('${id(501)}','${id(100)}','Science (Biology)'),
        ('${id(502)}','${id(100)}','Science (Computer Science)');
      update profiles set stream_id='${id(501)}' where id='${id(4)}';
      update profiles set stream_id='${id(502)}' where id='${id(5)}';
    `);
    await db.exec(await readFile('supabase/migrations/20261214000400_stream_scholarship.sql','utf8'));
    await db.exec('set role service_role');
    const catalog = (await db.query<{stream_key:string}>("select stream_key from sch_live_stream_catalog where grade='9' order by stream_key")).rows.map(r=>r.stream_key);
    assert.deepEqual(catalog, ['biology','computer-science','statistics']);
    await db.exec('reset role');
    assert.deepEqual((await db.query("select s.name from stream_subjects ss join subjects s on s.id=ss.subject_id join streams t on t.id=ss.stream_id where t.name='Statistics'")).rows,[{name:'Statistics'}]);
    const paper = {grade:'9',title:'Live test',questions:['One','Two'],seconds:90,opens:'2035-01-01T00:00:00Z',closes:'2035-01-02T00:00:00Z'};
    const publish = (stream: string, first: string) => db.query('select sch_live_manage($1,$2,$3)',[
      'publish',JSON.stringify({...paper,stream,questions:[first,'Second question']}),id(1)]);
    await db.query("insert into sch_live_papers(grade,stream_key,title,questions,seconds_per_question) values ('9','statistics','Private draft', array['Secret 1','Secret 2'],90)");
    await db.exec(`set test.uid='${id(6)}';update profiles p set stream_id=(select id from streams where name='Statistics' and class_id='${id(100)}') where p.id='${id(6)}';set role authenticated`);
    const beforePublish = (await db.query<{result:any}>("select sch_live_exam('start',$1) as result",[id(606)])).rows[0].result;
    assert.equal(beforePublish.state,'unpublished');
    assert.ok(!JSON.stringify(beforePublish).includes('Secret'));
    await db.exec('reset role;set role service_role');
    await assert.rejects(publish('pre-engineering','Not offered'), /offered grade and stream/);
    await publish('biology','Biology only');
    await publish('computer-science','Computing only');
    await publish('statistics','Statistics only');
    await db.exec(`reset role; update sch_live_papers set opens=now()-interval '15 minutes';
      update profiles p set stream_id=(select id from streams where name='Statistics' and class_id='${id(100)}')
      where p.id='${id(6)}';`);
    for (const [student,expected,track] of [[4,'Biology only','biology'],[5,'Computing only','computer-science'],[6,'Statistics only','statistics']] as const) {
      await db.exec(`reset role;set test.uid='${id(student)}';set role authenticated;`);
      const {rows} = await db.query<{result:any}>("select sch_live_exam('start',$1) as result",[id(600+student)]);
      assert.equal(rows[0].result.question,expected);
      assert.equal(rows[0].result.stream,track);
    }
    await db.exec(`reset role;set test.uid='${id(7)}';set role authenticated;`);
    const {rows} = await db.query<{result:any}>("select sch_live_exam('start',$1) as result",[id(607)]);
    assert.equal(rows[0].result.state,'unpublished');
    assert.equal(rows[0].result.question,undefined);
  } finally { await db.close(); }
});

test('scholarship applications require approval and match the authorized class before any questions are served', async () => {
  const db=new PGlite();
  try {
    await fixture(db);
    await db.exec(await readFile('supabase/migrations/20261214000300_live_scholarship.sql','utf8'));
    await db.exec(`insert into streams(id,class_id,name) values('${id(701)}','${id(100)}','Science (Biology)'),
      ('${id(702)}','${id(100)}','Computer Science');
      update profiles set stream_id='${id(701)}' where role='student' and id<>'${id(7)}';`);
    await db.exec(await readFile('supabase/migrations/20261214000400_stream_scholarship.sql','utf8'));
    await db.exec(await readFile('supabase/migrations/20261214000500_scholarship_applications.sql','utf8'));
    await db.query(`insert into sch_live_papers(grade,stream_key,title,questions,seconds_per_question,opens,closes)
      values ('9','biology','Test',array['First private question','Second private question'],90,now()-interval '5 minutes',now()+interval '1 hour'),
      ('9','computer-science','Computing test',array['Computing first','Computing second'],90,now()-interval '5 minutes',now()+interval '1 hour')`);
    const actor=async(n:number)=>db.exec(`reset role;set test.uid='${id(n)}';set role authenticated;`);
    const read=async(statement:string|null=null,accept=false)=>(await db.query<{data:any}>(
      'select sch_exam_application($1,$2) as data',[statement,accept])).rows[0].data;
    const start=async(n:number,operation='start')=>(await db.query<{data:any}>(
      'select sch_live_exam($1,$2) as data',[operation,id(n+750)])).rows[0].data;
    const decide=async(n:number,status:string,when:string,note='')=>{
      await db.exec('reset role; set role service_role');
      return (await db.query<{data:any}>('select sch_exam_application_review($1,$2,$3,$4,$5) as data',
        [id(n),status,note,id(1),when])).rows[0].data;
    };

    await actor(4);
    assert.equal((await read()).status,'not_applied');
    await assert.rejects(start(4),/approved scholarship application/);
    await assert.rejects(db.query("select sch_live_exam_approved_core('start',$1)",[id(754)]),/permission denied/);
    await assert.rejects(db.query('select * from sch_exam_applications'),/permission denied/);
    await assert.rejects(read('short',true),/20 to 600/);
    await assert.rejects(read('I want to practice and improve my science exam results.'),/accept the exam rules/);
    const pending=await read('I want to practice and improve my science exam results.',true);
    assert.equal(pending.status,'pending');
    const duplicate=await read('I will not submit a duplicate record.',true);
    assert.equal(duplicate.submittedAt,pending.submittedAt);
    await assert.rejects(start(4,'status'),/approved scholarship application/);
    await assert.rejects(db.query("select sch_exam_application_review($1,'approved','',$2,$3)",[id(4),id(1),pending.submittedAt]),/permission denied/);
    await assert.rejects(decide(4,'approved','2001-01-01T00:00:00Z'),/changed/);
    assert.equal((await decide(4,'approved',pending.submittedAt)).status,'approved');
    await actor(4);
    assert.equal((await read()).status,'approved');
    assert.equal((await start(4)).question,'First private question');
    await assert.rejects(decide(4,'declined',pending.submittedAt),/started their exam/);

    await actor(5);
    const second=await read('Please consider my application for the scheduled test.',true);
    await decide(5,'declined',second.submittedAt,'Check your details with the academy.');
    await actor(5);
    const denied=await read();
    assert.equal(denied.status,'declined');
    assert.equal(denied.note,'Check your details with the academy.');
    assert.equal((await read('No same-paper reapplication once declined.',true)).status,'declined');
    await assert.rejects(start(5),/approved scholarship application/);
    await db.exec(`reset role;update profiles set stream_id='${id(702)}' where id='${id(5)}'`);
    await actor(5);
    assert.equal((await read()).status,'changed');
    await assert.rejects(start(5),/approved scholarship application/);
    const updated=await read('Please consider my updated computing stream.',true);
    assert.equal(updated.status,'pending');
    assert.notEqual(updated.submittedAt,second.submittedAt);
    await assert.rejects(decide(5,'approved',second.submittedAt),/changed/);
    await decide(5,'approved',updated.submittedAt);
    await actor(5);
    assert.equal((await start(5)).question,'Computing first');

    await actor(7);
    assert.equal((await read()).status,'unassigned');
    await actor(15);
    assert.equal((await read()).status,'ineligible');
  } finally {await db.close();}
});

test('front-page scholarship application needs verified email and admin approval, and never unlocks paid sections',async()=>{
  const db=new PGlite();
  try {
    await fixture(db);
    await db.exec(`alter table auth.users add column raw_app_meta_data jsonb;
      alter table profiles add column plan_type text,add column onboarding_complete boolean;
      alter table roster add column id text primary key default gen_random_uuid()::text,add column full_name text,add column class_ids uuid[];
      alter table fee_statuses add unique(student_id);
      create function public.generate_unique_student_id() returns text language sql as $$ select gen_random_uuid()::text $$;
      insert into streams(id,class_id,name) values('${id(701)}','${id(100)}','Science (Biology)');
    `);
    for (const name of ['20261214000300_live_scholarship','20261214000400_stream_scholarship','20261214000500_scholarship_applications','20261214000600_public_scholarship_intake'])
      await db.exec(await readFile('supabase/migrations/'+name+'.sql','utf8'));
    await db.exec(`insert into sch_live_papers(grade,stream_key,title,questions,seconds_per_question,opens,closes)
      values('9','biology','Test',array['private question one','private question two'],90,now()-interval '1 minute',now()+interval '1 hour');`);
    const query=async<T>(sql:string,args:unknown[]=[]) => (await db.query<{value:T}>(sql,args)).rows[0].value;
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from sch_public_applications'),/permission denied/);
    await assert.rejects(db.query('select sch_intake_verify(gen_random_uuid())'),/permission denied/);
    await db.exec('reset role; set role service_role');
    assert.equal(await query("select sch_intake_limit('test-ip',1) value"),true);
    assert.equal(await query("select sch_intake_limit('test-ip',1) value"),false);
    const submit=(email:string)=>query<string|null>("select sch_intake_submit($1,'Example Student',$2,'biology','I would like to sit the scholarship exam.') value",[email,id(100)]);
    assert.equal(await submit('member3@example.org'),null);
    const a=await submit('entrant@example.org');
    assert.ok(a);
    assert.equal(await submit('entrant@example.org'),a);
    await assert.rejects(query("select sch_intake_review($1,$2,'approved') value",[a,id(1)]),/verified application/);
    assert.equal(await query('select sch_intake_verify($1) value',[a]),a);
    await assert.rejects(query("select sch_intake_review($1,$2,'approved') value",[a,id(2)]),/Administrator access/);
    await assert.rejects(query("select sch_intake_review($1,$2,'approved') value",[a,id(1)]),/existing student account/);
    await db.exec('reset role');
    await db.query("insert into auth.users(id,email,raw_app_meta_data) values($1,'entrant@example.org',jsonb_build_object('scholarship_intake',$2::text))",[id(900),a]);
    await db.exec('set role service_role');
    assert.equal(await query("select sch_intake_review($1,$2,'approved') value",[a,id(1)]),id(900));
    assert.equal(await query("select sch_intake_review($1,$2,'approved') value",[a,id(1)]),id(900));
    await assert.rejects(query("select sch_intake_review($1,$2,'declined') value",[a,id(1)]),/already has a decision/);
    await db.exec('reset role');
    assert.equal(await query('select status value from fee_statuses where student_id=$1',[id(900)]),'unpaid');
    assert.equal(await query('select count(*)::int value from enrollments where student_id=$1',[id(900)]),0);
    assert.equal(await query('select count(*)::int value from student_section_grants where student_id=$1',[id(900)]),0);
    await db.exec(`set test.uid='${id(900)}';set role authenticated`);
    assert.equal(await query("select sch_exam_application()->>'status' value"),'approved');
    assert.equal(await query("select sch_live_exam('start',$1)->>'question' value",[id(901)]),'private question one');
  }finally{await db.close();}
});
