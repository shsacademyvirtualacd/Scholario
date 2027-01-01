import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  handleStudentClassMeeting,
  normalizeMeetingUrl,
  type StudentClassMeetingEnv,
} from '../functions/api/student-class-meeting';
import { adminOverrideClassLink, upsertSessionLink } from '../src/lib/db';

const SUPABASE_URL = 'https://fixture.supabase.co';
const STUDENT_ID = '11111111-1111-4111-8111-111111111111';
const TEACHER_ID = '22222222-2222-4222-8222-222222222222';
const CLASS_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_CLASS_ID = '44444444-4444-4444-8444-444444444444';
const STREAM_ID = '55555555-5555-4555-8555-555555555555';
const OFFERING_ID = '66666666-6666-4666-8666-666666666666';
const SLOT_ID = '77777777-7777-4777-8777-777777777777';

const env: StudentClassMeetingEnv = {
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-fixture',
};

interface MockMeetingState {
  emailConfirmed?: boolean;
  rosterEmail?: string;
  rosterSuspended?: boolean;
  tuitionStatus?: string;
  planType?: 'all' | 'custom';
  subjects?: string[] | null;
  studentClassId?: string | null;
  studentStreamId?: string | null;
  studentStreamName?: string | null;
  enrolled?: boolean;
  slot?: Record<string, any> | null;
  offering?: Record<string, any> | null;
  sessionLinks: Map<string, Record<string, any>>;
  liveSessions: Map<string, Record<string, any>>;
  missingAuditColumns?: boolean;
  rejectSlotWrite?: boolean;
}

function setupMockFetch(t: TestContext, state: MockMeetingState) {
  const upsertPayloads: Array<Record<string, any>> = [];

  t.mock.method(globalThis, 'fetch', async (arg: string | URL | Request, init?: RequestInit) => {
    const rawUrl = arg instanceof Request ? arg.url : String(arg);
    const url = new URL(rawUrl);
    const method = (init?.method || (arg instanceof Request ? arg.method : 'GET')).toUpperCase();
    const rawBody = init?.body ? String(init.body) : '';
    const body = rawBody ? JSON.parse(rawBody) : undefined;
    const accept = new Headers(init?.headers).get('Accept') || '';
    const isSingle = accept.includes('vnd.pgrst.object+json');

    const respondRest = (rowOrRows: any) => {
      if (isSingle) {
        if (!rowOrRows) {
          return Response.json(null, { status: 200 });
        }
        return Response.json(rowOrRows, { status: 200 });
      }
      return Response.json(Array.isArray(rowOrRows) ? rowOrRows : rowOrRows ? [rowOrRows] : [], {
        status: 200,
      });
    };

    if (url.pathname === '/auth/v1/user') {
      return Response.json(
        {
          id: STUDENT_ID,
          email: 'Student@Scholario.me',
          email_confirmed_at: state.emailConfirmed === false ? null : new Date().toISOString(),
        },
        { status: 200 }
      );
    }

    if (url.pathname === '/rest/v1/profiles') {
      return respondRest({
        role: 'student',
        plan_type: state.planType || 'all',
        subjects: state.subjects ?? null,
        class_id: state.studentClassId !== undefined ? state.studentClassId : CLASS_ID,
        stream_id: state.studentStreamId !== undefined ? state.studentStreamId : STREAM_ID,
        stream: state.studentStreamName ?? 'Pre-Medical',
      });
    }

    if (url.pathname === '/rest/v1/roster') {
      return respondRest({
        role: 'student',
        profile_id: STUDENT_ID,
        email: state.rosterEmail || 'student@scholario.me',
        suspended: Boolean(state.rosterSuspended),
        fee_suspended: false,
      });
    }

    if (url.pathname === '/rest/v1/fee_statuses') {
      return respondRest({
        status: state.tuitionStatus || 'paid',
      });
    }

    if (url.pathname === '/rest/v1/class_slots') {
      if (method === 'PATCH' && state.rejectSlotWrite) return Response.json({code:'42501',message:'fixture denied write'},{status:403});
      return respondRest(state.slot ?? null);
    }

    if (url.pathname === '/rest/v1/class_offerings') {
      return respondRest(state.offering ?? null);
    }

    if (url.pathname === '/rest/v1/enrollments') {
      return respondRest(state.enrolled ? { offering_id: OFFERING_ID } : null);
    }

    if (url.pathname === '/rest/v1/streams') {
      return respondRest({ name: state.slot?.stream_name || 'Pre-Medical' });
    }

    if (url.pathname === '/rest/v1/class_session_links') {
      if (method === 'POST' || method === 'PATCH') {
        const rows = Array.isArray(body) ? body : [body];
        const first = rows[0] || {};
        upsertPayloads.push(first);
        if (state.missingAuditColumns && ('link_updated_at' in first || 'link_updated_by' in first)) {
          return Response.json(
            {
              code: 'PGRST204',
              message: "Could not find the 'link_updated_at' column of 'class_session_links' in the schema cache",
            },
            { status: 400 }
          );
        }
        const saved = {
          id: '88888888-8888-4888-8888-888888888888',
          slot_id: first.slot_id,
          session_date: first.session_date,
          link_url: first.link_url,
          offering_id: first.offering_id ?? null,
          substitute_teacher_name: first.substitute_teacher_name ?? null,
          created_at: new Date().toISOString(),
          updated_at: first.updated_at || new Date().toISOString(),
        };
        state.sessionLinks.set(`${saved.slot_id}:${saved.session_date}`, saved);
        return respondRest(Array.isArray(body) ? [saved] : saved);
      }

      const selectParam = url.searchParams.get('select') || '';
      if (state.missingAuditColumns && selectParam.includes('substitute_teacher_name')) {
        return Response.json(
          {
            code: '42703',
            message: 'column class_session_links.substitute_teacher_name does not exist',
          },
          { status: 400 }
        );
      }

      const slotFilter = url.searchParams.get('slot_id')?.replace(/^eq\./, '') || '';
      const dateFilter = url.searchParams.get('session_date')?.replace(/^eq\./, '') || '';
      const offeringFilter = url.searchParams.get('offering_id')?.replace(/^eq\./, '') || '';
      const row = slotFilter ? state.sessionLinks.get(`${slotFilter}:${dateFilter}`) || null :
        Array.from(state.sessionLinks.values()).find(item => item.session_date === dateFilter && item.offering_id === offeringFilter) || null;
      return respondRest(row);
    }

    if (url.pathname === '/rest/v1/live_sessions') {
      if (method === 'POST' || method === 'PATCH') {
        const first = Array.isArray(body) ? body[0] : body;
        state.liveSessions.set(`${first.slot_id}:${first.session_date}`, first);
        return respondRest(first);
      }
      const dateFilter = url.searchParams.get('session_date')?.replace(/^eq\./, '') || '';
      const or = url.searchParams.get('or') || '';
      const matching = Array.from(state.liveSessions.values()).find(
        item => item.session_date === dateFilter && item.status !== 'ended' &&
          (or.includes(`slot_id.eq.${item.slot_id}`) || (item.session_key && or.includes(`session_key.eq.${item.session_key}`)) || (item.offering_id && or.includes(`offering_id.eq.${item.offering_id}`)))
      );
      return respondRest(matching || null);
    }

    if (url.pathname === '/api/live-sessions/start') {
      return Response.json({ success: true }, { status: 200 });
    }

    return Response.json({ error: `Unhandled mock request: ${method} ${url.pathname}` }, { status: 500 });
  });

  return { upsertPayloads };
}

function makeBaseState(overrides: Partial<MockMeetingState> = {}): MockMeetingState {
  // 2026-12-16 is a Wednesday (PKT day_of_week = 2)
  return {
    enrolled: true,
    slot: {
      id: SLOT_ID,
      offering_id: OFFERING_ID,
      class_id: CLASS_ID,
      stream_id: STREAM_ID,
      custom_title: null,
      day_of_week: 2,
      start_time: '16:00:00',
      end_time: '17:00:00',
      is_cancelled: false,
      room_or_link: null,
      substitute_teacher_name: null,
    },
    offering: {
      id: OFFERING_ID,
      class_id: CLASS_ID,
      stream_id: STREAM_ID,
      subject: { name: 'Physics' },
    },
    sessionLinks: new Map(),
    liveSessions: new Map(),
    ...overrides,
  };
}

function callMeeting(date: string, nowIsoUtc: string) {
  return handleStudentClassMeeting(
    new Request(`${SUPABASE_URL}/api/student-class-meeting?slot=${SLOT_ID}&date=${date}`, {
      headers: { Authorization: 'Bearer student-jwt' },
    }),
    env,
    new Date(nowIsoUtc)
  );
}

test('teacher adds a link -> student in class sees link ready before T-10m and full URL during class', async (t) => {
  const state = makeBaseState();
  setupMockFetch(t, state);

  // Before teacher adds a link: student receives hasLink: false, link: null
  // 13:00 PKT = 08:00 UTC on 2026-12-16 (3 hours before 16:00 PKT class)
  const beforeAddRes = await callMeeting('2026-12-16', '2026-12-16T08:00:00.000Z');
  assert.equal(beforeAddRes.status, 200);
  assert.deepEqual(await beforeAddRes.json(), { hasLink: false, link: null, teacher: null });

  // Teacher saves the session link
  const saved = await upsertSessionLink(
    SLOT_ID,
    '2026-12-16',
    'https://zoom.us/j/9988776655',
    OFFERING_ID,
    TEACHER_ID,
    { updatedBy: TEACHER_ID, updatedByRole: 'teacher' }
  );
  assert.equal(saved.link_url, 'https://zoom.us/j/9988776655');

  // At 13:00 PKT (before T-10m): student knows link is added (hasLink: true), URL withheld until T-10m
  const earlyRes = await callMeeting('2026-12-16', '2026-12-16T08:00:00.000Z');
  assert.equal(earlyRes.status, 200);
  assert.deepEqual(await earlyRes.json(), {
    hasLink: true,
    link: null,
    teacher: null,
  });

  // At 15:55 PKT (10:55 UTC, inside T-10m join window): student receives the join link
  const joinWindowRes = await callMeeting('2026-12-16', '2026-12-16T10:55:00.000Z');
  assert.equal(joinWindowRes.status, 200);
  assert.deepEqual(await joinWindowRes.json(), {
    hasLink: true,
    link: 'https://zoom.us/j/9988776655',
    teacher: null,
  });
});

test('upsertSessionLink and handleStudentClassMeeting succeed even when optional audit columns are missing on live DB', async (t) => {
  const state = makeBaseState({ missingAuditColumns: true });
  const { upsertPayloads } = setupMockFetch(t, state);

  const saved = await upsertSessionLink(
    SLOT_ID,
    '2026-12-16',
    'https://meet.google.com/abc-defg-hij',
    OFFERING_ID,
    TEACHER_ID,
    { updatedBy: TEACHER_ID, updatedByRole: 'teacher' }
  );
  assert.equal(saved.link_url, 'https://meet.google.com/abc-defg-hij');
  assert.equal(upsertPayloads.length, 2, 'should retry with core columns after missing audit column error');

  const res = await callMeeting('2026-12-16', '2026-12-16T11:05:00.000Z');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    hasLink: true,
    link: 'https://meet.google.com/abc-defg-hij',
    teacher: null,
  });
});

test('student assigned via class_id + stream (without explicit enrollments row), mixed-case email, or custom subject plan receives class link; wrong class is blocked', async (t) => {
  const state = makeBaseState({
    enrolled: false,
    emailConfirmed: false,
    rosterEmail: 'STUDENT@SCHOLARIO.ME',
    planType: 'custom',
    subjects: ['Physics (9th/10th)'],
    offering: {
      id: OFFERING_ID,
      class_id: CLASS_ID,
      stream_id: STREAM_ID,
      subject: [{ name: 'Physics' }],
    },
  });
  state.sessionLinks.set(`${SLOT_ID}:2026-12-16`, {
    slot_id: SLOT_ID,
    session_date: '2026-12-16',
    link_url: 'zoom.us/j/11223344',
    offering_id: OFFERING_ID,
  });
  setupMockFetch(t, state);

  const allowedRes = await callMeeting('2026-12-16', '2026-12-16T11:15:00.000Z');
  assert.equal(allowedRes.status, 200);
  assert.deepEqual(await allowedRes.json(), {
    hasLink: true,
    link: 'https://zoom.us/j/11223344',
    teacher: null,
  });

  // Wrong class student must receive 403
  state.studentClassId = OTHER_CLASS_ID;
  const wrongClassRes = await callMeeting('2026-12-16', '2026-12-16T11:15:00.000Z');
  assert.equal(wrongClassRes.status, 403);

  // Excluded custom subject must receive 403
  state.studentClassId = CLASS_ID;
  state.subjects = ['Chemistry'];
  const wrongSubjRes = await callMeeting('2026-12-16', '2026-12-16T11:15:00.000Z');
  assert.equal(wrongSubjRes.status, 403);
});

test('live_sessions fallback and recurring slot.room_or_link work for ongoing classes', async (t) => {
  const state = makeBaseState();
  state.liveSessions.set(`${SLOT_ID}:2026-12-16`, {
    slot_id: SLOT_ID,
    session_date: '2026-12-16',
    session_key: `${SLOT_ID}_2026-12-16`,
    status: 'live',
    class_link: 'https://meet.google.com/live-room-1',
  });
  setupMockFetch(t, state);

  const liveFallbackRes = await callMeeting('2026-12-16', '2026-12-16T11:20:00.000Z');
  assert.equal(liveFallbackRes.status, 200);
  assert.deepEqual(await liveFallbackRes.json(), {
    hasLink: true,
    link: 'https://meet.google.com/live-room-1',
    teacher: null,
  });
});

test('normalizeMeetingUrl rejects non-http protocols, whitespace, and embedded credentials', () => {
  assert.equal(normalizeMeetingUrl('javascript:alert(1)'), null);
  assert.equal(normalizeMeetingUrl('https://user:pass@zoom.us/j/123'), null);
  assert.equal(normalizeMeetingUrl('https://zoom.us/j/123?pwd=abc'), 'https://zoom.us/j/123?pwd=abc');
  assert.equal(normalizeMeetingUrl('meet.google.com/xyz-abcd-efg'), 'https://meet.google.com/xyz-abcd-efg');
});

test('server.ts registers GET /api/student-class-meeting and StudentClassCard fetches link readiness before T-10m', () => {
  const serverSource = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
  assert.match(serverSource, /app\.get\(['"]\/api\/student-class-meeting['"]/);

  const cardSource = fs.readFileSync(
    path.join(process.cwd(), 'src/components/student/shared/StudentClassCard.tsx'),
    'utf8'
  );
  assert.ok(!cardSource.includes('if (!joinWindow || !studentId'), 'fetchLink must not abort before joinWindow');
  assert.match(cardSource, /body\.hasLink/);
  assert.match(cardSource, /else if|\) : hasLink \?/);
});

test('a stale teacher timetable cannot save a link against a different current offering', async t => {
  const state = makeBaseState();
  const { upsertPayloads } = setupMockFetch(t, state);
  const wrongOffering = '99999999-9999-4999-8999-999999999999';
  await assert.rejects(upsertSessionLink(SLOT_ID, '2026-12-16',
    'https://meet.google.com/fixture-incorrect', wrongOffering, TEACHER_ID),
    /schedule.*changed|offering/i);
  assert.equal(upsertPayloads.length, 0);
});

test('a mismatched saved offering is a visible link conflict, never a join URL', async t => {
  const state = makeBaseState();
  state.sessionLinks.set(`${SLOT_ID}:2026-12-16`, {
    slot_id: SLOT_ID, session_date: '2026-12-16',
    offering_id: '99999999-9999-4999-8999-999999999999',
    link_url: 'https://meet.google.com/fixture-incorrect',
  });
  setupMockFetch(t, state);
  const response = await callMeeting('2026-12-16','2026-12-16T11:10:00.000Z');
  assert.equal(response.status,409);
  assert.equal((await response.json()).link,null);
});

test('malformed teacher input cannot be persisted as a supposedly ready link', async t=>{
  const {upsertPayloads}=setupMockFetch(t,makeBaseState());
  await assert.rejects(upsertSessionLink(SLOT_ID,'2026-12-16','https://not a URL',OFFERING_ID,TEACHER_ID),/valid.*link|URL/i);
  assert.equal(upsertPayloads.length,0);
});

test('a distinct same-offering session does not replace an unpublished slot link', async t=>{
  const state=makeBaseState();
  const otherSlot='99999999-9999-4999-8999-999999999999';
  state.sessionLinks.set(`${otherSlot}:2026-12-16`,{slot_id:otherSlot,offering_id:OFFERING_ID,session_date:'2026-12-16',link_url:'https://meet.google.com/fixture-other'});
  state.liveSessions.set(`${otherSlot}:2026-12-16`,{slot_id:otherSlot,offering_id:OFFERING_ID,session_date:'2026-12-16',status:'live',session_key:`${otherSlot}_2026-12-16`,class_link:'https://meet.google.com/fixture-other'});
  setupMockFetch(t,state);
  const response=await callMeeting('2026-12-16','2026-12-16T11:10:00.000Z');
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{hasLink:false,link:null,teacher:null});
});
test('wrong date cannot be published and the correct occurrence still respects the join window',async t=>{
  const state=makeBaseState();
  const {upsertPayloads}=setupMockFetch(t,state);
  await assert.rejects(upsertSessionLink(SLOT_ID,'2026-12-17','https://meet.google.com/fixture-next',OFFERING_ID,TEACHER_ID),/correct session date/i);
  assert.equal(upsertPayloads.length,0);
  await upsertSessionLink(SLOT_ID,'2026-12-16','https://meet.google.com/fixture-right',OFFERING_ID,TEACHER_ID);
  const before=await callMeeting('2026-12-16','2026-12-16T10:49:59.000Z');
  assert.deepEqual(await before.json(),{hasLink:true,link:null,teacher:null});
  const live=await callMeeting('2026-12-16','2026-12-16T10:50:00.000Z');
  assert.equal((await live.json()).link,'https://meet.google.com/fixture-right');
  const end=await callMeeting('2026-12-16','2026-12-16T12:00:00.000Z');
  assert.equal((await end.json()).link,null);
});

test('admin recurring link write failure is not reported as successful',async t=>{
  const state=makeBaseState({rejectSlotWrite:true});
  setupMockFetch(t,state);
  await assert.rejects(adminOverrideClassLink({slotId:SLOT_ID,sessionDate:'2026-12-16',linkUrl:'https://meet.google.com/fixture-admin',applyToRecurringSlot:true,offeringId:OFFERING_ID}),/could not be verified/i);
});

import { getMeetingLinkScope, reconcileMeetingLinkDrafts } from '../src/lib/meetingLinkValidation';

const ADMIN_EDITOR = 'src/components/admin/schedule/AdminClassLinkModal.tsx';
const TEACHER_EDITOR = 'src/components/teacher/ConcurrentLiveLinkEditor.tsx';

for (const scope of ['session_only', 'slot_default', 'both'] as const) {
  test(`admin Clear Link honors ${scope} and reports only the remaining saved link`, async () => {
    // Run the exact component handler with synthetic records and stubbed writes.
    const source = fs.readFileSync(ADMIN_EDITOR, 'utf8');
    const start = source.indexOf('const handleClearLink = async () => {');
    const end = source.indexOf('\n  return (', start);
    assert.ok(start >= 0 && end > start);
    const handler = source.slice(start, end).replace('catch (err: any)', 'catch (err)');
    const dated = { link_url: 'https://meet.google.com/fixture-dated' };
    const recurring = 'https://meet.google.com/fixture-recurring';
    let datedRecord: typeof dated | null = dated;
    let defaultRecord: string | null = recurring;
    let dateDeletes = 0;
    let recurringClears = 0;
    let result: any;
    let errors = 0;
    const deleteSessionLink = async () => { dateDeletes++; datedRecord = null; };
    const adminOverrideClassLink = async (params: any) => {
      assert.equal(params.notifyStudents, false);
      if (params.applyToSessionDate) await deleteSessionLink();
      if (params.applyToRecurringSlot) {
        recurringClears++;
        defaultRecord = null;
        return { slot: { id: SLOT_ID, room_or_link: defaultRecord } };
      }
      return {};
    };
    const fixture = {
      slot: { id: SLOT_ID, offering_id: OFFERING_ID, room_or_link: recurring },
      sessionDate: '2026-12-16', applyScope: scope, user: { id: TEACHER_ID },
      isLoadingSessionLink: false, isSaving: false, isRemoving: false, linkReadError: '',
      existingSessionLink: dated, getMeetingLinkScope, normalizeMeetingUrl,
      setIsRemoving: () => {}, setLinkUrl: () => {}, setExistingSessionLink: () => {},
      adminOverrideClassLink, deleteSessionLink,
      onLinkUpdated: (value: any) => { result = value; }, onClose: () => {},
      toast: { success: () => {}, error: () => { errors++; } },
    };
    const run = new Function(...Object.keys(fixture), handler + '\nreturn handleClearLink();');
    await run(...Object.values(fixture));
    assert.equal(errors, 0);
    assert.equal(dateDeletes, scope === 'slot_default' ? 0 : 1);
    assert.equal(recurringClears, scope === 'session_only' ? 0 : 1);
    assert.equal(result.linkUrl, datedRecord ? datedRecord.link_url : defaultRecord);
    if (scope === 'slot_default') assert.equal(result.sessionLink, dated);
    if (scope !== 'session_only') assert.equal(result.slot.room_or_link, null);
    assert.match(source, /\.\.\.getMeetingLinkScope\(applyScope\)/, 'Save uses same scope');
  });
}

test('refresh preserves replacement, new, and intentionally empty drafts across classes', () => {
  const previous = { a: 'old', b: null, c: 'remove-me', d: 'saved-d' };
  const current = { ...previous, d: 'updated-d' };
  const original = { inputs: { a: 'replacement', b: 'new', c: '', d: 'saved-d' }, conflicts: {} };
  assert.deepEqual(reconcileMeetingLinkDrafts(original, previous, current), {
    inputs: { a: 'replacement', b: 'new', c: '', d: 'updated-d' }, conflicts: {},
  });
});

test('concurrent saved link changes keep dirty drafts and persist conflict until explicitly resolved', () => {
  const previous = { a: 'old', b: null, c: 'old-c' };
  const current = { a: 'other', b: 'new-server', c: null };
  const draft = { inputs: { a: 'mine', b: 'mine-new', c: '' }, conflicts: {} };
  const conflict = reconcileMeetingLinkDrafts(draft, previous, current);
  assert.deepEqual(conflict, { inputs: { a: 'mine', b: 'mine-new', c: '' }, conflicts: { a: true, b: true } });
  assert.deepEqual(reconcileMeetingLinkDrafts(conflict, current, current), conflict);
  const accepted = { inputs: { ...conflict.inputs, a: current.a }, conflicts: { ...conflict.conflicts, a: false } };
  assert.deepEqual(reconcileMeetingLinkDrafts(accepted, current, current).conflicts, { b: true });
  assert.deepEqual(reconcileMeetingLinkDrafts(conflict, current, { a: 'mine', b: 'mine-new' }), {
    inputs: { a: 'mine', b: 'mine-new' }, conflicts: {},
  });
});

test('teacher editor reconciles exact occurrence drafts, blocks conflicted writes and offers explicit resolution', () => {
  const src = fs.readFileSync(TEACHER_EDITOR, 'utf8');
  assert.match(src, /reconcileMeetingLinkDrafts\(previous, prevLinks, newMap\)/);
  assert.equal((src.match(/if \(saving\.current \|\| readError \|\| conflicts\[slot\.id\]\) return;/g) || []).length, 2);
  assert.match(src, /Use saved link/);
  assert.match(src, /Keep my draft/);
  assert.match(src, /disabled=\{isSlotSaving\}/);
});

test('same backend UTC join window for world time zones, late publication and updated link', async t => {
  const state = makeBaseState();
  state.slot!.start_time='17:00:00';state.slot!.end_time='17:30:00';
  setupMockFetch(t,state);
  const savedTZ=process.env.TZ;
  try {
    for (const zone of ['Asia/Karachi','Asia/Dubai','Asia/Riyadh','Europe/London','America/New_York','America/Los_Angeles','Australia/Sydney','Pacific/Auckland','Pacific/Honolulu','Asia/Kathmandu']) {
      process.env.TZ=zone;
      state.sessionLinks.clear();
      const missing=await callMeeting('2026-12-16','2026-12-16T12:00:00Z');
      assert.equal((await missing.json()).link,null,zone);
      state.sessionLinks.set(SLOT_ID+':2026-12-16',{offering_id:OFFERING_ID,link_url:'https://zoom.us/j/1234567890'});
      assert.equal((await (await callMeeting('2026-12-16','2026-12-16T11:49:59Z')).json()).link,null,zone);
      assert.equal((await (await callMeeting('2026-12-16','2026-12-16T11:50:00Z')).json()).link,'https://zoom.us/j/1234567890',zone);
      assert.equal((await (await callMeeting('2026-12-16','2026-12-16T12:00:00Z')).json()).link,'https://zoom.us/j/1234567890',zone);
      state.sessionLinks.set(SLOT_ID+':2026-12-16',{offering_id:OFFERING_ID,link_url:'https://zoom.us/j/1234567891'});
      assert.equal((await (await callMeeting('2026-12-16','2026-12-16T12:00:05Z')).json()).link,'https://zoom.us/j/1234567891',zone);
      assert.equal((await (await callMeeting('2026-12-16','2026-12-16T12:30:00Z')).json()).link,null,zone);
    }
  } finally { if(savedTZ===undefined)delete process.env.TZ;else process.env.TZ=savedTZ; }
});

test('10 minute early opening of a midnight Pakistan occurrence on the previous date', async t => {
  const state=makeBaseState();
  state.slot!.start_time='00:05:00';state.slot!.end_time='00:35:00';
  state.sessionLinks.set(SLOT_ID+':2026-12-16',{offering_id:OFFERING_ID,link_url:'https://zoom.us/j/1234567890'});
  setupMockFetch(t,state);
  assert.equal((await (await callMeeting('2026-12-16','2026-12-15T18:54:59Z')).json()).link,null);
  assert.equal((await (await callMeeting('2026-12-16','2026-12-15T18:55:00Z')).json()).link,'https://zoom.us/j/1234567890');
  state.slot!.is_deleted=true;
  assert.equal((await (await callMeeting('2026-12-16','2026-12-15T19:05:00Z')).json()).link,null);
});
