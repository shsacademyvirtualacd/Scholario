import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { handleReviews } from '../functions/api/reviews';

const migration = 'supabase/migrations/20261214000100_public_reviews.sql';
const student = '11111111-1111-4111-8111-111111111111';
const teacher = '22222222-2222-4222-8222-222222222222';
const admin = '33333333-3333-4333-8333-333333333333';
const otherAdmin = '44444444-4444-4444-8444-444444444444';
const reviewId = '55555555-5555-4555-8555-555555555555';

test('review migration validates consent, roles, and ratings; raw table is server-only', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key);
      insert into auth.users(id) values ('${student}');`);
    await db.exec(await readFile(migration, 'utf8'));
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      await assert.rejects(db.query('select * from public.scholario_reviews'), /permission denied/);
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    const insert = `insert into public.scholario_reviews
      (reviewer_role,display_name,rating,body,source,recorded_by,consent_confirmed)
      values ($1,'Student A',$2,'The explanations helped me prepare.',$3,'${student}',$4)`;
    await db.query(insert, ['student', 5, 'self', true]);
    await assert.rejects(db.query(insert, ['teacher', 5, 'whatsapp', true]), /check constraint/);
    await assert.rejects(db.query(insert, ['student', 0, 'self', true]), /check constraint/);
    await assert.rejects(db.query(insert, ['student', null, 'self', true]), /check constraint/);
    await db.query(insert, ['student', null, 'whatsapp', true]);
    await assert.rejects(db.query(insert, ['student', 4, 'self', false]), /check constraint/);
    await db.query('delete from public.scholario_reviews');
  } finally {
    await db.close();
  }
});

test('review API publishes consented student and teacher reviews and moderates privately', async (t) => {
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = oldFetch; });
  const actors = new Map([
    [student, 'student'], [teacher, 'teacher'], [admin, 'admin'], [otherAdmin, 'admin'],
  ]);
  let entries: Record<string, unknown>[] = [];
  globalThis.fetch = async (resource, init) => {
    const request = new Request(resource, init);
    const url = new URL(request.url);
    assert.equal(url.origin, 'https://db.invalid');
    if (url.pathname === '/auth/v1/user') {
      const id = (request.headers.get('Authorization') || '').replace('Bearer ', '');
      return actors.has(id)
        ? Response.json({ id, app_metadata: {}, user_metadata: { role: 'admin' } })
        : Response.json({ message: 'Not authenticated' }, { status: 401 });
    }
    if (url.pathname.endsWith('/profiles')) {
      return Response.json([{ role: actors.get(url.searchParams.get('id')!.slice(3)) }]);
    }
    if (url.pathname.endsWith('/roster')) {
      const actorId = url.searchParams.get('profile_id')!.slice(3);
      assert.equal(url.searchParams.get('role'), 'eq.' + actors.get(actorId));
      return Response.json([{ suspended: false, fee_suspended: false }]);
    }
    assert.equal(url.pathname, '/rest/v1/scholario_reviews');
    if (request.method === 'GET') {
      assert.equal(url.searchParams.get('order'), 'created_at.desc,id.desc');
      return Response.json(entries);
    }
    if (request.method === 'DELETE') {
      const removed = entries.find(item => item.id === url.searchParams.get('id')!.slice(3));
      entries = entries.filter(entry => entry !== removed);
      return Response.json(removed ? [removed] : []);
    }
    assert.equal(request.method, 'POST');
    const row = {
      ...(await request.json() as Record<string, unknown>),
      id: entries.length === 0 ? reviewId : crypto.randomUUID(),
      created_at: '2026-12-14T12:00:00Z',
    };
    entries.push(row);
    assert.equal(request.headers.get('Accept'), 'application/vnd.pgrst.object+json');
    return Response.json(row, { status: 201 });
  };
  const env = {
    SUPABASE_URL: 'https://db.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test',
    SCHOLARIO_REVIEW_ADMIN_IDS: admin,
  };
  const form = { displayName: 'Student A', body: 'I found the classes easy to follow.', rating: 5, consent: true, source: 'self' };
  const req = (method: string, path: string, actor?: string, payload?: unknown) => handleReviews(
    new Request('https://scholario.invalid/api/reviews' + path, {
      method,
      headers: {
        ...(actor ? { Authorization: 'Bearer ' + actor } : {}),
        ...(payload ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    }),
    env,
  );
  assert.equal((await req('POST', '', undefined, form)).status, 401);
  assert.equal((await req('POST', '', student, { ...form, consent: false })).status, 400);
  assert.equal((await req('POST', '', student, { ...form, body: 'My number is 0300 123 4567.' })).status, 400);
  assert.equal((await req('POST', '', student, { ...form, displayName: 'my.email@example.org' })).status, 400);
  assert.equal((await req('POST', '', student, { ...form, source: 'whatsapp' })).status, 403);
  assert.equal((await req('POST', '', student, { ...form, role: 'teacher', recorded_by: admin })).status, 201);
  assert.equal(entries[0].reviewer_role, 'student');
  assert.equal(entries[0].recorded_by, student);
  const asTeacher = await req('POST', '', teacher, { ...form, displayName: 'Teacher A' });
  assert.equal(asTeacher.status, 201);
  assert.equal((await asTeacher.json() as {review: {role: string}}).review.role, 'teacher');
  assert.equal(entries[1].reviewer_role, 'teacher');
  assert.equal((await req('POST', '', otherAdmin, { ...form, source: 'whatsapp' })).status, 403);
  const imported = await req('POST', '', admin, { ...form, rating: null, source: 'whatsapp' });
  assert.equal(imported.status, 201);
  assert.equal((await imported.json() as {review: {rating: number|null}}).review.rating, null);
  assert.equal(entries[2].reviewer_role, 'student');
  assert.equal(entries[2].recorded_by, admin);
  const publicResponse = await req('GET', '');
  assert.equal(publicResponse.headers.get('Cache-Control'), 'no-store');
  const feed = await publicResponse.json() as { reviews: object[] };
  assert.deepEqual(Object.keys(feed.reviews[2]).sort(), ['body','createdAt','displayName','id','rating','role']);
  assert.equal((await req('GET', '?admin=1', student)).status, 403);
  const adminList = await (await req('GET', '?admin=1', admin)).json() as { reviews: {source: string}[] };
  assert.equal(adminList.reviews[2].source, 'whatsapp');
  assert.equal((await req('GET', '?limit=200')).status, 400);
  assert.equal((await req('DELETE', '?id=' + reviewId, otherAdmin)).status, 403);
  assert.equal((await req('DELETE', '?id=' + reviewId, admin)).status, 200);
  assert.equal(entries.length, 2);
  assert.equal((await req('DELETE', '?id=' + reviewId, admin)).status, 404);
});
