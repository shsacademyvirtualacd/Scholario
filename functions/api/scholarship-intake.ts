import { createClient } from '@supabase/supabase-js';
import {
  buildScholarioEmailLayout,
  escapeHtml,
  normalizeEmailAddress,
  resolveResendConfig,
  sendTransactionalEmail,
} from '../_lib/email';
import { formatServerPktTimestamp, generateTemporaryPassword } from '../_lib/scholarshipHandlers';

export interface IntakeEnv {
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  VITE_DATABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SCHOLARIO_PROVISIONING_SUPABASE_URL?: string;
  SCHOLARIO_PROVISIONING_SERVICE_KEY?: string;
  SCHOLARIO_PROVISIONING_OWNER_IDS?: string;
  SCHOLARIO_PROVISIONING_PASSWORD_KEY?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
  FROM_EMAIL?: string;
  SCHOLARSHIP_ADMIN_EMAIL?: string;
}

const DEFAULT_ADMIN_EMAIL = 'shsvirtualadmin@gmail.com';
const PRODUCTION_SITE = 'https://scholario.me';
const ALLOWED_ORIGIN = (url: URL) =>
  url.origin === 'https://scholario.me' ||
  url.origin === 'https://www.scholario.me' ||
  url.hostname === 'localhost' ||
  url.hostname === '127.0.0.1';

const opt = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const reply = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const ownerIds = (env: IntakeEnv) => {
  const p = typeof process !== 'undefined' && process.env ? process.env : {};
  return [
    ...new Set(
      (env.SCHOLARIO_PROVISIONING_OWNER_IDS || p.SCHOLARIO_PROVISIONING_OWNER_IDS || '')
        .split(',')
        .map((v) => v.trim().toLowerCase())
        .filter((v) => idPattern.test(v))
    ),
  ];
};
const textEncoder = new TextEncoder();

type Db = ReturnType<typeof createClient<any>>;
type Intake = {
  id: string;
  email: string;
  full_name: string;
  class_id: string;
  grade: string;
  stream_key: string;
  status: string;
  student_id?: string | null;
  provisioned_student_id?: string | null;
};

function resolveDbConfig(env: IntakeEnv) {
  const p = typeof process !== 'undefined' && process.env ? process.env : {};
  const url = (
    env.SCHOLARIO_PROVISIONING_SUPABASE_URL ||
    env.SUPABASE_URL ||
    env.VITE_SUPABASE_URL ||
    env.VITE_DATABASE_URL ||
    p.SCHOLARIO_PROVISIONING_SUPABASE_URL ||
    p.SUPABASE_URL ||
    p.VITE_SUPABASE_URL ||
    p.VITE_DATABASE_URL ||
    ''
  ).trim();
  const serviceKey = (
    env.SCHOLARIO_PROVISIONING_SERVICE_KEY ||
    env.SUPABASE_SERVICE_ROLE_KEY ||
    p.SCHOLARIO_PROVISIONING_SERVICE_KEY ||
    p.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  return { url, serviceKey };
}

function getDb(env: IntakeEnv): Db | null {
  const { url, serviceKey } = resolveDbConfig(env);
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, opt);
}

function resolvePasswordKeyBase64(env: IntakeEnv): string {
  const p = typeof process !== 'undefined' && process.env ? process.env : {};
  return (env.SCHOLARIO_PROVISIONING_PASSWORD_KEY || p.SCHOLARIO_PROVISIONING_PASSWORD_KEY || '').trim();
}

function resolveEmailEnv(env: IntakeEnv) {
  const p = typeof process !== 'undefined' && process.env ? process.env : {};
  return {
    RESEND_API_KEY: (env.RESEND_API_KEY || p.RESEND_API_KEY || '').trim(),
    RESEND_FROM: (env.RESEND_FROM || p.RESEND_FROM || '').trim(),
    FROM_EMAIL: (env.FROM_EMAIL || p.FROM_EMAIL || '').trim(),
  };
}

function resolveAdminEmail(env: IntakeEnv): string {
  const p = typeof process !== 'undefined' && process.env ? process.env : {};
  return normalizeEmailAddress(env.SCHOLARSHIP_ADMIN_EMAIL || p.SCHOLARSHIP_ADMIN_EMAIL) || DEFAULT_ADMIN_EMAIL;
}

function resolveSiteBase(url: URL): string {
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return url.origin;
  return PRODUCTION_SITE;
}

async function boundedBody(req: Request): Promise<Record<string, unknown> | null> {
  if (!req.headers.get('content-type')?.toLowerCase().includes('application/json')) return null;
  const reader = req.body?.getReader();
  if (!reader) return null;
  let n = 0;
  let s = '';
  const dec = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > 8192) {
      void reader.cancel().catch(() => {});
      return null;
    }
    s += dec.decode(value, { stream: true });
  }
  try {
    const obj: unknown = JSON.parse(s + dec.decode());
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? (obj as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function importHmacKey(env: IntakeEnv): Promise<CryptoKey | null> {
  try {
    const raw = resolvePasswordKeyBase64(env);
    if (!raw) return null;
    const input = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
    if (input.length !== 32) return null;
    return await crypto.subtle.importKey('raw', input, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  } catch {
    return null;
  }
}

async function signed(env: IntakeEnv, context: string, value: string): Promise<string> {
  const key = await importHmacKey(env);
  if (!key) throw new Error('missing intake key');
  const out = await crypto.subtle.sign('HMAC', key, textEncoder.encode(`scholarship-intake/${context}:${value}`));
  return Array.from(new Uint8Array(out), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function signTemporaryPasswordTag(env: IntakeEnv, email: string, password: string): Promise<string | null> {
  const key = await importHmacKey(env);
  if (!key) return null;
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(JSON.stringify([email.toLowerCase(), password])));
  return btoa(String.fromCharCode(...new Uint8Array(sig)));
}

function validSignature(expected: string, provided: string) {
  if (!/^[a-f0-9]{64}$/.test(provided)) return false;
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
  return diff === 0;
}

export async function sendIntakeMail(
  env: IntakeEnv,
  to: string | string[],
  id: string,
  subject: string,
  message: string,
  options?: { heading?: string; greetingName?: string; ctaLabel?: string; ctaUrl?: string }
): Promise<{ ok: boolean; error?: string }> {
  const emailEnv = resolveEmailEnv(env);
  const recipients = (Array.isArray(to) ? to : [to]).map((e) => normalizeEmailAddress(e)).filter(Boolean);
  if (!emailEnv.RESEND_API_KEY || recipients.length === 0) {
    return { ok: false, error: 'Email delivery is not configured on the server.' };
  }
  const paragraphs = message
    .split('\n\n')
    .filter(Boolean)
    .map((p) => `<p style="margin:0 0 12px 0;">${escapeHtml(p).replace(/\n/g, '<br />')}</p>`)
    .join('');

  const html = buildScholarioEmailLayout({
    heading: options?.heading || subject,
    greetingName: options?.greetingName,
    bodyHtml: paragraphs || `<p>${escapeHtml(message)}</p>`,
    ctaLabel: options?.ctaLabel,
    ctaUrl: options?.ctaUrl,
  });

  const res = await sendTransactionalEmail(emailEnv, {
    to: recipients,
    subject,
    html,
    text: message,
    idempotencyKey: id,
  });
  return res.ok ? { ok: true } : { ok: false, error: res.message };
}

export async function notifyIntakeOwners(
  env: IntakeEnv,
  db: Db,
  key: string,
  subject: string,
  message: string,
  ctaUrl?: string
): Promise<boolean> {
  const adminRecipients = new Set<string>([resolveAdminEmail(env)]);
  const ids = ownerIds(env);
  await Promise.all(
    ids.map(async (id) => {
      try {
        const { data, error } = await db.auth.admin.getUserById(id);
        if (!error && data.user?.email && data.user.email_confirmed_at) {
          const clean = normalizeEmailAddress(data.user.email);
          if (clean) adminRecipients.add(clean);
        }
      } catch {
        // Ignore single owner lookup failure
      }
    })
  );

  const outcomes = await Promise.all(
    [...adminRecipients].map(async (recipient, idx) => {
      const res = await sendIntakeMail(env, recipient, `${key}/${idx}`, subject, message, {
        heading: subject,
        greetingName: 'Scholario Admissions Admin',
        ctaLabel: ctaUrl ? 'Open Admin Queue' : undefined,
        ctaUrl,
      });
      return res.ok;
    })
  );
  return outcomes.some(Boolean);
}

async function checkEmailHasExistingAccount(db: Db, email: string): Promise<boolean> {
  const clean = email.trim().toLowerCase();
  if (!clean) return false;

  const { data: rpcExists, error: rpcErr } = await db.rpc('scholario_email_has_account', { p_email: clean });
  if (!rpcErr && typeof rpcExists === 'boolean') {
    return rpcExists;
  }

  // Fallback if 20261215120000 migration has not been run yet: check auth lookup + roster directly
  const { data: userId } = await db.rpc('scholario_find_user_id_by_email', { p_email: clean });
  if (userId) return true;

  const { data: rosterRow } = await db
    .from('roster')
    .select('id')
    .ilike('email', clean.replace(/([%_\\])/g, '\\$1'))
    .maybeSingle();
  return Boolean(rosterRow);
}

export async function verifyAdminActor(
  db: Db,
  env: IntakeEnv,
  token: string
): Promise<{ user: any } | { response: Response }> {
  const { data: { user }, error } = await db.auth.getUser(token);
  if (error || !user || !idPattern.test(user.id)) {
    return { response: reply({ error: 'Sign in first.' }, 401) };
  }

  const actor = await db.from('profiles').select('role').eq('id', user.id).maybeSingle();
  if (actor.error) throw actor.error;
  if (actor.data?.role !== 'admin') {
    return { response: reply({ error: 'Administrator access is required.' }, 403) };
  }

  const owners = ownerIds(env);
  const isOwner = owners.includes(user.id.toLowerCase()) || user.app_metadata?.scholario_access_admin === true;
  if (!isOwner && user.email) {
    const { data: rosterRow, error: rosterErr } = await db
      .from('roster')
      .select('role,suspended,profile_id')
      .ilike('email', user.email.trim().toLowerCase().replace(/([%_\\])/g, '\\$1'))
      .maybeSingle();
    if (rosterErr) throw rosterErr;
    const validAdminRoster =
      rosterRow?.role === 'admin' &&
      !rosterRow?.suspended &&
      (!rosterRow?.profile_id || rosterRow.profile_id === user.id);
    if (!validAdminRoster && owners.length > 0) {
      return { response: reply({ error: 'Scholarship-management permission is required.' }, 403) };
    }
  }

  return { user };
}

export async function handleDashboardScholarshipApplication(req: Request, env: IntakeEnv): Promise<Response> {
  const url = new URL(req.url);
  if (!ALLOWED_ORIGIN(url) || (req.headers.get('origin') && req.headers.get('origin') !== url.origin)) {
    return reply({ error: 'Use the application on scholario.me.' }, 403);
  }
  if (req.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405);
  const token = req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply({ error: 'Sign in first.' }, 401);

  const db = getDb(env);
  const { url: dbUrl, serviceKey } = resolveDbConfig(env);
  if (!db || !dbUrl || !serviceKey) {
    return reply({ error: 'Scholarship applications are temporarily unavailable.' }, 503);
  }

  const base = resolveSiteBase(url);
  const studentUrl = `${base}/student/scholarship-test`;
  const dashboardQueueUrl = `${base}/admin/scholarship-test?view=applications`;

  try {
    const { data: { user }, error } = await db.auth.getUser(token);
    if (error || !user || !user.email || !user.email_confirmed_at) {
      return reply({ error: 'Sign in with a verified email address.' }, 401);
    }

    const form = await boundedBody(req);
    const motivation = str(form?.motivation);
    if (motivation.length < 20 || motivation.length > 600 || form?.accept !== true) {
      return reply({ error: 'Enter 20 to 600 characters and accept the exam rules.' }, 400);
    }

    const studentDb = createClient(dbUrl, serviceKey, {
      ...opt,
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const result = await studentDb.rpc('sch_exam_application', { statement: motivation, accept_rules: true });
    if (result.error?.code === 'P0001') return reply({ error: result.error.message }, 409);
    if (result.error) throw result.error;
    if (result.data?.status !== 'pending') return reply({ error: 'This application is not available.' }, 409);

    const { data: studentProfile } = await db
      .from('profiles')
      .select('full_name')
      .eq('id', user.id)
      .maybeSingle();

    const id = `dashboard-intake/${user.id}/${result.data.submittedAt}`;
    const trackText = `${result.data.grade === 'IELTS' ? 'IELTS' : `Grade ${result.data.grade || ''}`}${result.data.stream ? ` · ${result.data.stream}` : ''}`;

    const [studentMail, adminEmailAccepted] = await Promise.all([
      sendIntakeMail(
        env,
        user.email,
        `${id}/received`,
        'Application received — Scholario Scholarship Test',
        `We received your scholarship test application for ${trackText}.\n\nThe academy will review your application and email you once approved. You can check your application status anytime from your dashboard.`,
        {
          heading: 'Application Received',
          greetingName: studentProfile?.full_name || 'Student',
          ctaLabel: 'Open Scholarship Portal',
          ctaUrl: studentUrl,
        }
      ),
      notifyIntakeOwners(
        env,
        db,
        `${id}/staff/received`,
        'New Scholario scholarship test application',
        `Student: ${studentProfile?.full_name || 'Student'} (${user.email})\nTrack: ${trackText}\nMotivation: ${motivation}\n\nReview and approve from the admin queue.`,
        dashboardQueueUrl
      ),
    ]);

    return reply({
      ok: true,
      emailAccepted: studentMail.ok,
      emailError: studentMail.error,
      adminEmailAccepted,
    });
  } catch {
    return reply({ error: 'Could not submit the scholarship application. Try again.' }, 503);
  }
}

export async function notifyDashboardDecision(env: IntakeEnv, db: Db, id: string, decidedAt: string, decision: string) {
  const key = `dashboard-intake/${id}/${decidedAt}/${decision}`;
  const studentUrl = `${PRODUCTION_SITE}/student/scholarship-test`;
  const dashboardQueueUrl = `${PRODUCTION_SITE}/admin/scholarship-test?view=applications`;

  const [{ data, error }, { data: profile }, { data: appRow }] = await Promise.all([
    db.auth.admin.getUserById(id),
    db.from('profiles').select('full_name').eq('id', id).maybeSingle(),
    db.from('sch_exam_applications').select('grade,stream_key,review_note').eq('student_id', id).maybeSingle(),
  ]);

  let scheduleSummary = '';
  if (decision === 'approved' && appRow?.grade && appRow?.stream_key) {
    const { data: paper } = await db
      .from('sch_live_papers')
      .select('title,opens,closes')
      .eq('grade', appRow.grade)
      .eq('stream_key', appRow.stream_key)
      .maybeSingle();
    if (paper?.opens && paper?.closes) {
      scheduleSummary = `\n\nScheduled Test Window (Pakistan Time):\nOpens: ${formatServerPktTimestamp(paper.opens)}\nCloses: ${formatServerPktTimestamp(paper.closes)}`;
    }
  }

  const ownerPromise = notifyIntakeOwners(
    env,
    db,
    `${key}/staff`,
    `Scholario scholarship application ${decision}`,
    `A dashboard scholarship application (${data.user?.email || id}) was ${decision}.`,
    dashboardQueueUrl
  );

  const approved = decision === 'approved';
  const mailResult =
    !error && data.user?.email && data.user.email_confirmed_at
      ? await sendIntakeMail(
          env,
          data.user.email,
          key,
          approved ? 'Your Scholario scholarship test application is approved' : 'Update on your Scholario scholarship application',
          approved
            ? `Your application to sit the Scholario scholarship test has been approved!${scheduleSummary}\n\nOpen your Scholarship Test portal during the scheduled Pakistan Time window to take your exam. Your test remains locked until the scheduled start time.\n\nTop 10 performers earn a free Testing Center pass after admin result approval.`
            : `Your application to sit the Scholario scholarship test was not approved.${appRow?.review_note ? `\n\nNote from admissions: ${appRow.review_note}` : ''}\n\nContact the academy if you have questions.`,
          {
            heading: approved ? 'Scholarship Test Application Approved' : 'Scholarship Application Update',
            greetingName: profile?.full_name || 'Student',
            ctaLabel: approved ? 'Open Scholarship Test' : 'View Status',
            ctaUrl: studentUrl,
          }
        )
      : { ok: false, error: 'Student email could not be verified.' };

  return {
    emailAccepted: mailResult.ok,
    emailError: mailResult.error,
    adminEmailAccepted: await ownerPromise,
  };
}

export async function handleScholarshipIntake(req: Request, env: IntakeEnv, admin = false): Promise<Response> {
  const url = new URL(req.url);
  if (!ALLOWED_ORIGIN(url) || (req.headers.get('origin') && req.headers.get('origin') !== url.origin)) {
    return reply({ error: 'Use the application on scholario.me.' }, 403);
  }
  const db = getDb(env);
  if (!db) {
    const { url: dbUrl, serviceKey } = resolveDbConfig(env);
    console.error('scholarship_intake.configuration_error', {
      setting: !dbUrl ? 'SUPABASE_URL' : !serviceKey ? 'SUPABASE_SERVICE_ROLE_KEY' : 'DATABASE',
    });
    return reply({ error: 'Scholarship applications are temporarily unavailable.' }, 503);
  }

  const base = resolveSiteBase(url);
  const queueUrl = `${base}/admin/scholarship-test?view=public-applications`;
  const studentTestUrl = `${base}/student/scholarship-test`;
  const loginUrl = `${base}/login`;

  try {
    if (admin) {
      const token = req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
      if (!token) return reply({ error: 'Sign in first.' }, 401);
      const actorCheck = await verifyAdminActor(db, env, token);
      if ('response' in actorCheck) return actorCheck.response;
      const { user } = actorCheck;

      if (req.method === 'GET') {
        const status = url.searchParams.get('status') || 'pending';
        const offset = Number(url.searchParams.get('offset') || 0);
        if (
          !['pending', 'approved', 'declined'].includes(status) ||
          !Number.isSafeInteger(offset) ||
          offset < 0 ||
          offset > 100000
        ) {
          return reply({ error: 'Invalid list.' }, 400);
        }
        const { data, count, error } = await db
          .from('sch_public_applications')
          .select('id,full_name,email,grade,stream_key,motivation,verified_at,status,student_id,approval_email_sent_at', {
            count: 'exact',
          })
          .eq('status', status)
          .order('verified_at')
          .order('id')
          .range(offset, offset + 24);
        if (error) throw error;
        return reply({ applications: data, count });
      }

      if (req.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405);
      const body = await boundedBody(req);
      const id = str(body?.id);
      const decision = str(body?.decision);
      if (!idPattern.test(id) || !['approved', 'declined'].includes(decision)) {
        return reply({ error: 'Choose a valid decision.' }, 400);
      }

      const item = await db
        .from('sch_public_applications')
        .select('id,email,full_name,class_id,grade,stream_key,status,student_id')
        .eq('id', id)
        .maybeSingle();
      const a = item.data as Intake | null;
      if (item.error) throw item.error;
      if (!a || (a.status !== 'pending' && a.status !== decision)) {
        return reply({ error: 'This application is not awaiting that decision.' }, 409);
      }

      let temporaryPassword = '';
      if (decision === 'approved') {
        const keyCheck = await importHmacKey(env);
        if (!keyCheck) {
          return reply(
            { error: 'Temporary password provisioning key is not configured on the server.' },
            503
          );
        }

        const existingUserId =
          a.student_id ||
          (await db.rpc('sch_intake_account', { application_id: id }).then((r) => (typeof r.data === 'string' ? r.data : null)));

        temporaryPassword = generateTemporaryPassword(14);
        const passwordTag = await signTemporaryPasswordTag(env, a.email, temporaryPassword);
        if (!passwordTag) {
          return reply({ error: 'Temporary password key is invalid on the server.' }, 503);
        }

        if (a.status === 'pending' && !existingUserId) {
          const track = await db
            .from('sch_intake_tracks')
            .select('class_id,stream_id')
            .eq('class_id', a.class_id)
            .eq('stream_key', a.stream_key)
            .maybeSingle();
          const roster = await db
            .from('roster')
            .select('id')
            .ilike('email', a.email.replace(/([%_\\])/g, '\\$1'))
            .maybeSingle();
          if (track.error || roster.error) throw track.error || roster.error;
          if (!track.data) return reply({ error: 'This exam is no longer accepting applications.' }, 409);
          if (roster.data) {
            return reply(
              { error: 'This email already has a roster entry. Ask the student to apply from their existing dashboard.' },
              409
            );
          }

          const created = await db.auth.admin.createUser({
            email: a.email,
            email_confirm: true,
            password: temporaryPassword,
            user_metadata: { full_name: a.full_name },
            app_metadata: {
              scholarship_intake: a.id,
              scholario_must_change_password: true,
              scholario_temporary_password_tag: passwordTag,
            },
          });

          if (created.error || !created.data.user) {
            const { data: existingIntakeUid, error: intakeLookupErr } = await db.rpc('sch_intake_account', {
              application_id: id,
            });
            if (intakeLookupErr) throw intakeLookupErr;
            if (!existingIntakeUid) {
              return reply(
                {
                  error:
                    'A login could not be created. If this email already has an account, ask the student to log in and apply from their dashboard.',
                },
                409
              );
            }
            // User was already created for this intake ID in an earlier attempt; update password safely without creating a 2nd account
            const { error: updateErr } = await db.auth.admin.updateUserById(existingIntakeUid, {
              password: temporaryPassword,
              email_confirm: true,
              app_metadata: {
                scholarship_intake: a.id,
                scholario_must_change_password: true,
                scholario_temporary_password_tag: passwordTag,
              },
            });
            if (updateErr) throw updateErr;
          }
        } else if (existingUserId) {
          // Retry / resend flow: never create a second account! Rotate to a fresh temp password & tag.
          const { error: rotateErr } = await db.auth.admin.updateUserById(existingUserId, {
            password: temporaryPassword,
            email_confirm: true,
            app_metadata: {
              scholarship_intake: a.id,
              scholario_must_change_password: true,
              scholario_temporary_password_tag: passwordTag,
            },
          });
          if (rotateErr) throw rotateErr;
        }
      }

      const result = await db.rpc('sch_intake_review', {
        application_id: id,
        reviewer: user.id,
        decision,
      });
      if (result.error?.code === 'P0001') return reply({ error: result.error.message }, 409);
      if (result.error) throw result.error;

      const approvedUid = typeof result.data === 'string' ? result.data : a.student_id || null;

      // Sync board_id and human-readable stream text on profiles so admin student directory displays it cleanly
      if (decision === 'approved' && approvedUid) {
        try {
          const [{ data: cls }, { data: strm }] = await Promise.all([
            db.from('classes').select('board_id').eq('id', a.class_id).maybeSingle(),
            db.from('sch_intake_tracks').select('label').eq('class_id', a.class_id).eq('stream_key', a.stream_key).maybeSingle(),
          ]);
          const patch: Record<string, unknown> = {};
          if (cls?.board_id) patch.board_id = cls.board_id;
          if (strm?.label) patch.stream = strm.label;
          if (Object.keys(patch).length > 0) {
            await db.from('profiles').update(patch).eq('id', approvedUid);
          }
        } catch {
          // Non-fatal profile cosmetic enrichment
        }
      }

      let scheduleLine = '';
      if (decision === 'approved') {
        const { data: paper } = await db
          .from('sch_live_papers')
          .select('title,opens,closes')
          .eq('grade', a.grade)
          .eq('stream_key', a.stream_key)
          .maybeSingle();
        if (paper?.opens && paper?.closes) {
          scheduleLine = `\n\nScheduled Exam Window (Pakistan Time):\nOpens: ${formatServerPktTimestamp(paper.opens)}\nCloses: ${formatServerPktTimestamp(paper.closes)}`;
        }
      }

      const approved = decision === 'approved';
      const resendNonce = a.status === decision ? `/${Date.now()}` : '';
      const mailRes = await sendIntakeMail(
        env,
        a.email,
        `public-intake/${id}/${decision}${resendNonce}`,
        approved
          ? 'Your Scholario scholarship application is approved'
          : 'Update on your Scholario scholarship application',
        approved
          ? `Congratulations! Your Scholario scholarship test application has been approved.\n\nLogin Email: ${a.email}\nTemporary Password: ${temporaryPassword}\nLogin Link: ${loginUrl}${scheduleLine}\n\nWhen you sign in for the first time, you will be asked to choose your own permanent password before opening your Scholarship Test at ${studentTestUrl}.\n\nThe exam opens strictly at the scheduled Pakistan Time. Approval allows sitting the scholarship test and does not unlock paid classes or booklets (top 10 performers earn a free Testing Center pass).`
          : 'Your application to sit the Scholario scholarship test was not approved. Contact the academy if you have questions.',
        {
          heading: approved ? 'Scholarship Application Approved' : 'Scholarship Application Update',
          greetingName: a.full_name,
          ctaLabel: approved ? 'Sign In to Scholario' : undefined,
          ctaUrl: approved ? loginUrl : undefined,
        }
      );

      if (approved && mailRes.ok) {
        await db
          .from('sch_public_applications')
          .update({
            provisioned_student_id: approvedUid,
            approval_email_sent_at: new Date().toISOString(),
          })
          .eq('id', id)
          .then(
            () => {},
            () => {}
          );
      }

      const adminEmailAccepted = await notifyIntakeOwners(
        env,
        db,
        `public-intake/${id}/staff/${decision}${resendNonce}`,
        `Scholario scholarship application ${decision}`,
        `Applicant: ${a.full_name} (${a.email})\nGrade: ${a.grade} · Stream: ${a.stream_key}\nDecision: ${decision}\nEmail delivery: ${mailRes.ok ? 'Accepted' : mailRes.error || 'Failed'}`,
        queueUrl
      );

      return reply({
        ok: true,
        emailAccepted: mailRes.ok,
        emailError: mailRes.error,
        adminEmailAccepted,
      });
    }

    // ── Public (Logged-Out) Endpoints ──
    if (req.method === 'GET') {
      const { data, error } = await db
        .from('sch_intake_tracks')
        .select('class_id,board,grade,stream_key,label,closes')
        .order('board')
        .order('grade')
        .order('label')
        .limit(200);
      if (error) throw error;
      return reply({ tracks: data });
    }

    if (req.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405);
    const body = await boundedBody(req);
    if (!body) return reply({ error: 'Invalid application.' }, 400);
    const emailEnv = resolveEmailEnv(env);
    if (!emailEnv.RESEND_API_KEY) {
      console.error('scholarship_intake.configuration_error', { setting: 'RESEND_API_KEY' });
      return reply({ error: 'Application email is temporarily unavailable.' }, 503);
    }
    if (!resolveResendConfig(emailEnv)) {
      console.error('scholarship_intake.configuration_error', { setting: 'RESEND_FROM' });
      return reply({ error: 'Application email is temporarily unavailable.' }, 503);
    }

    if (body.action === 'verify') {
      const id = str(body.id);
      const token = str(body.token);
      let expectedSig = '';
      try {
        expectedSig = await signed(env, 'verify', id);
      } catch {
        console.error('scholarship_intake.configuration_error', { setting: 'SCHOLARIO_PROVISIONING_PASSWORD_KEY' });
        return reply({ error: 'Application verification is not configured on the server.' }, 503);
      }
      if (!idPattern.test(id) || !validSignature(expectedSig, token)) {
        return reply({ error: 'Invalid email confirmation link.' }, 400);
      }

      const { data, error } = await db.rpc('sch_intake_verify', { application_id: id });
      if (error) throw error;
      if (!data) {
        return reply({ error: 'This link is expired or the application has already been reviewed.' }, 409);
      }

      const item = await db
        .from('sch_public_applications')
        .select('email,full_name,grade,stream_key,motivation')
        .eq('id', id)
        .single();
      if (item.error) throw item.error;

      const [applicantMail, adminEmailAccepted] = await Promise.all([
        sendIntakeMail(
          env,
          item.data.email,
          `public-intake/${id}/received`,
          'Application received — Scholario Scholarship Test',
          `We received and confirmed your scholarship test application for Grade ${item.data.grade} (${item.data.stream_key}).\n\nOur admissions team will review your application and email your login details if approved. Please wait for our decision email before attempting the scholarship test.`,
          {
            heading: 'Application Received',
            greetingName: item.data.full_name,
            ctaLabel: 'Back to Scholario',
            ctaUrl: base,
          }
        ),
        notifyIntakeOwners(
          env,
          db,
          `public-intake/${id}/staff/received`,
          'New verified Scholario scholarship application',
          `Applicant: ${item.data.full_name}\nEmail: ${item.data.email}\nGrade: ${item.data.grade} · Stream: ${item.data.stream_key}\nMotivation: ${item.data.motivation}\n\nReview and approve here: ${queueUrl}`,
          queueUrl
        ),
      ]);

      if (applicantMail.ok) {
        await db
          .from('sch_public_applications')
          .update({ receipt_email_sent_at: new Date().toISOString() })
          .eq('id', id)
          .then(
            () => {},
            () => {}
          );
      }

      return reply({
        ok: true,
        emailAccepted: applicantMail.ok,
        emailError: applicantMail.error,
        adminEmailAccepted,
      });
    }

    if (body.action !== 'apply') return reply({ error: 'Invalid application.' }, 400);

    const email = str(body.email).toLowerCase();
    const name = str(body.name);
    const motivation = str(body.motivation);
    const classId = str(body.classId);
    const stream = str(body.stream);
    if (
      !emailPattern.test(email) ||
      email.length > 254 ||
      name.length < 2 ||
      name.length > 100 ||
      motivation.length < 20 ||
      motivation.length > 600 ||
      !idPattern.test(classId) ||
      !/^[a-z-]{2,32}$/.test(stream) ||
      body.accept !== true
    ) {
      return reply({ error: 'Complete all fields (20–600 character motivation) and accept the exam rules.' }, 400);
    }

    // 1. Reject if email already belongs to a registered account or roster entry
    const hasAccount = await checkEmailHasExistingAccount(db, email);
    if (hasAccount) {
      return reply(
        { error: 'This email is already registered. Please log in and apply from your dashboard.' },
        409
      );
    }

    // 2. Reject duplicate pending/approved/declined public applications for same email
    const { data: existingApp, error: existingErr } = await db
      .from('sch_public_applications')
      .select('id,status')
      .eq('email', email)
      .maybeSingle();
    if (existingErr) throw existingErr;
    if (existingApp?.status === 'pending') {
      return reply(
        { error: 'A pending scholarship application already exists for this email. Please wait for our decision email.' },
        409
      );
    }
    if (existingApp?.status === 'approved') {
      return reply(
        { error: 'This application has already been approved. Please log in with the credentials sent to your email.' },
        409
      );
    }
    if (existingApp?.status === 'declined') {
      return reply(
        { error: 'A decision has already been recorded for this email. Contact the academy for assistance.' },
        409
      );
    }

    // 3. Rate limit public requests by client IP + global + recipient
    const clientIp =
      req.headers.get('cf-connecting-ip') ||
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      (url.hostname === 'localhost' || url.hostname === '127.0.0.1' ? '127.0.0.1' : '');
    if (!clientIp) {
      return reply({ error: 'Application verification is temporarily unavailable.' }, 503);
    }

    const ipSig = await signed(env, 'ip', clientIp);
    const recipientSig = await signed(env, 'recipient', email);

    const [ipLimit, globalLimit, recipientLimit] = await Promise.all([
      db.rpc('sch_intake_limit', { bucket_key: ipSig, max_hits: 12 }),
      db.rpc('sch_intake_limit', { bucket_key: 'global-public-intake', max_hits: 120 }),
      db.rpc('sch_intake_limit', { bucket_key: recipientSig, max_hits: 5 }),
    ]);

    if (ipLimit.error || globalLimit.error || recipientLimit.error) {
      throw ipLimit.error || globalLimit.error || recipientLimit.error;
    }
    if (!ipLimit.data || !globalLimit.data || !recipientLimit.data) {
      return reply({ error: 'Too many requests. Please try again later.' }, 429);
    }

    const result = await db.rpc('sch_intake_submit', {
      address: email,
      name,
      chosen_class: classId,
      chosen_stream: stream,
      reason: motivation,
    });
    if (result.error?.code === 'P0001') return reply({ error: result.error.message }, 409);
    if (result.error) throw result.error;

    const id = result.data;
    if (!id) {
      return reply(
        { error: 'This email is already registered or has an active application. Try signing in.' },
        409
      );
    }

    const token = await signed(env, 'verify', id);
    const link = `${base}/scholarship/apply#${new URLSearchParams({ id, token })}`;
    const mailRes = await sendIntakeMail(
      env,
      email,
      `public-intake/${id}/verify/${Date.now()}`,
      'Confirm your Scholario scholarship application',
      `Please confirm your email address to submit your scholarship test application for review.\n\nConfirmation link: ${link}\n\nThis link expires in 24 hours or when applications close, whichever comes first. If you did not request this, you can safely ignore this email.`,
      {
        heading: 'Confirm Your Email Address',
        greetingName: name,
        ctaLabel: 'Confirm Scholarship Application',
        ctaUrl: link,
      }
    );

    if (!mailRes.ok) {
      return reply(
        { error: mailRes.error || 'We could not send the confirmation email. Retry with the same details shortly.' },
        502
      );
    }

    return reply({ ok: true });
  } catch (err: any) {
    if (String(err?.message || '').includes('missing intake key')) {
      console.error('scholarship_intake.configuration_error', { setting: 'SCHOLARIO_PROVISIONING_PASSWORD_KEY' });
      return reply({ error: 'Application verification is not configured on the server.' }, 503);
    }
    return reply({ error: 'Could not complete the scholarship request. Please try again.' }, 503);
  }
}

export async function onRequest({ request, env }: { request: Request; env: IntakeEnv }) {
  return handleScholarshipIntake(request, env, false);
}
