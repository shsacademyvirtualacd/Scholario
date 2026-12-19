import { createClient } from '@supabase/supabase-js';

export interface StudentClassMeetingEnv {
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  VITE_DATABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SCHOLARIO_PROVISIONING_SUPABASE_URL?: string;
  SCHOLARIO_PROVISIONING_SERVICE_KEY?: string;
}

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeMeetingUrl(value: unknown): string | null {
  const s = String(value || '').trim();
  if (!s || /[\s\\]/.test(s)) return null;
  try {
    const candidate = /^https?:\/\//i.test(s)
      ? s
      : /^[a-z0-9.-]+\.[a-z]{2,}(?:[/:?#]|$)/i.test(s)
        ? `https://${s}`
        : '';
    if (!candidate) return null;
    const href = new URL(candidate);
    return /^https?:$/.test(href.protocol) && href.hostname && !href.username && !href.password
      ? href.href
      : null;
  } catch {
    return null;
  }
}

function parseTimeSeconds(value: unknown): number {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(String(value || '').trim());
  if (!match) return NaN;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  const ss = Number(match[3] || 0);
  if (hh > 23 || mm > 59 || ss > 59) return NaN;
  return hh * 3600 + mm * 60 + ss;
}

function extractSubjectName(offering: any, slot: any): string {
  const subjObj = Array.isArray(offering?.subject) ? offering.subject[0] : offering?.subject;
  return String(
    subjObj?.name ||
      offering?.subject_name ||
      slot?.custom_title ||
      ''
  ).trim();
}

export async function handleStudentClassMeeting(
  request: Request,
  env: StudentClassMeetingEnv,
  now = new Date(),
  createSupabaseClient: typeof createClient = createClient
): Promise<Response> {
  const respond = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });

  if (request.method !== 'GET') return respond({}, 405);

  const token = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') || '')?.[1];
  if (!token) return respond({}, 401);

  const params = new URL(request.url).searchParams;
  const slotId = params.get('slot');
  const requestedDate = params.get('date');

  if (!slotId || !UUID_RE.test(slotId)) return respond({}, 400);
  if (!requestedDate || !DATE_RE.test(requestedDate)) return respond({}, 400);

  const serviceURL =
    env.SCHOLARIO_PROVISIONING_SUPABASE_URL ||
    env.SUPABASE_URL ||
    env.VITE_SUPABASE_URL ||
    env.VITE_DATABASE_URL;
  const serviceKey = env.SCHOLARIO_PROVISIONING_SERVICE_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceURL || !serviceKey) return respond({}, 503);

  try {
    const db = createSupabaseClient(serviceURL, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: authData, error: authError } = await db.auth.getUser(token);
    const user = authData?.user;
    if (authError || !user?.id || !user?.email) return respond({}, 401);

    const read = async (query: any) => {
      const result = await query;
      if (result.error) throw result.error;
      return result.data;
    };

    const [profile, roster, tuition, slot] = await Promise.all([
      read(
        db
          .from('profiles')
          .select('role,plan_type,subjects,class_id,stream_id,stream')
          .eq('id', user.id)
          .maybeSingle()
      ),
      read(
        db
          .from('roster')
          .select('role,profile_id,suspended,fee_suspended')
          .ilike('email', user.email.trim())
          .limit(1)
          .maybeSingle()
      ),
      read(
        db
          .from('fee_statuses')
          .select('status')
          .eq('student_id', user.id)
          .limit(1)
          .maybeSingle()
      ),
      (async () => {
        const fullSlot = await db
          .from('class_slots')
          .select('id,offering_id,day_of_week,start_time,end_time,is_cancelled,room_or_link,substitute_teacher_name,custom_title,stream_id')
          .eq('id', slotId)
          .maybeSingle();
        if (!fullSlot.error) return fullSlot.data;
        if (/42703|PGRST204|column .* does not exist/i.test(String(fullSlot.error.message || fullSlot.error.code || ''))) {
          return read(
            db
              .from('class_slots')
              .select('id,offering_id,day_of_week,start_time,end_time,is_cancelled,room_or_link')
              .eq('id', slotId)
              .maybeSingle()
          );
        }
        throw fullSlot.error;
      })(),
    ]);

    if (
      profile?.role !== 'student' ||
      roster?.role !== 'student' ||
      (roster.profile_id && roster.profile_id !== user.id) ||
      roster.suspended ||
      roster.fee_suspended ||
      tuition?.status !== 'paid' ||
      !slot
    ) {
      return respond({}, 403);
    }

    const offering = slot.offering_id
      ? await read(
          db
            .from('class_offerings')
            .select('id,class_id,stream_id,subject:subjects(name)')
            .eq('id', slot.offering_id)
            .maybeSingle()
        )
      : null;

    // Authorization: match both explicit enrollment and class_id/stream_id schedule rules (mirroring getSlotsForStudent)
    const enrollment = slot.offering_id
      ? await read(
          db
            .from('enrollments')
            .select('offering_id')
            .eq('student_id', user.id)
            .eq('offering_id', slot.offering_id)
            .limit(1)
            .maybeSingle()
        )
      : null;

    let isAuthorizedForSlot = Boolean(enrollment);

    if (!isAuthorizedForSlot) {
      const slotClassId = slot.class_id || offering?.class_id || null;
      const classMatches = Boolean(profile.class_id && slotClassId && profile.class_id === slotClassId);
      if (classMatches) {
        const slotStreamId = slot.stream_id || offering?.stream_id || null;
        if (!slotStreamId || slotStreamId === 'all') {
          isAuthorizedForSlot = true;
        } else if (profile.stream_id && slotStreamId === profile.stream_id) {
          isAuthorizedForSlot = true;
        } else if (typeof profile.stream === 'string' && profile.stream.trim()) {
          const streamRow = await read(
            db.from('streams').select('name').eq('id', slotStreamId).maybeSingle()
          );
          if (
            streamRow?.name &&
            String(streamRow.name).trim().toLowerCase() === profile.stream.trim().toLowerCase()
          ) {
            isAuthorizedForSlot = true;
          }
        }
      }
    }

    if (!isAuthorizedForSlot) return respond({}, 403);

    if (
      profile.plan_type === 'custom' &&
      Array.isArray(profile.subjects) &&
      profile.subjects.length > 0
    ) {
      const subName = extractSubjectName(offering, slot).toLowerCase();
      const allowed = profile.subjects.some((s: unknown) => {
        const clean = String(s || '').trim().toLowerCase();
        return Boolean(clean && subName && (subName.includes(clean) || clean.includes(subName)));
      });
      if (!allowed) return respond({}, 403);
    }

    // PKT clock check
    const pktNow = new Date(now.getTime() + 5 * 3600000);
    const todayDate = pktNow.toISOString().slice(0, 10);
    const todayDayIndex = (pktNow.getUTCDay() + 6) % 7;
    const currentSec =
      pktNow.getUTCHours() * 3600 + pktNow.getUTCMinutes() * 60 + pktNow.getUTCSeconds();

    const start = parseTimeSeconds(slot.start_time);
    const end = parseTimeSeconds(slot.end_time);

    if (
      slot.is_cancelled ||
      requestedDate < todayDate ||
      (requestedDate === todayDate && Number.isFinite(end) && currentSec >= end)
    ) {
      return respond({ hasLink: false, link: null, teacher: null });
    }

    // Lookup saved link across class_session_links (slot_id -> authorized offering_id) -> live_sessions -> class_slots.room_or_link
    const extractSessionUrl = (rec: any): string | null =>
      normalizeMeetingUrl(rec?.link_url) || normalizeMeetingUrl(rec?.meeting_url);

    let sessionRecord: { link_url?: string | null; meeting_url?: string | null; substitute_teacher_name?: string | null } | null = null;
    {
      const fullRes = await db
        .from('class_session_links')
        .select('link_url,meeting_url,substitute_teacher_name')
        .eq('slot_id', slotId)
        .eq('session_date', requestedDate)
        .limit(1)
        .maybeSingle();

      if (!fullRes.error) {
        sessionRecord = fullRes.data;
      } else if (/substitute_teacher_name|meeting_url|link_url|42703|PGRST204/i.test(String(fullRes.error.message || fullRes.error.code || ''))) {
        const baseRes = await db
          .from('class_session_links')
          .select('link_url')
          .eq('slot_id', slotId)
          .eq('session_date', requestedDate)
          .limit(1)
          .maybeSingle();
        if (!baseRes.error) {
          sessionRecord = baseRes.data;
        } else {
          const meetingOnlyRes = await db
            .from('class_session_links')
            .select('meeting_url')
            .eq('slot_id', slotId)
            .eq('session_date', requestedDate)
            .limit(1)
            .maybeSingle();
          if (meetingOnlyRes.error) throw meetingOnlyRes.error;
          sessionRecord = meetingOnlyRes.data;
        }
      } else {
        throw fullRes.error;
      }
    }

    // Safe fallback: if student is authorized for slot.offering_id and slot_id row is absent, check offering_id on same date
    if (!extractSessionUrl(sessionRecord) && slot.offering_id) {
      const offRes = await db
        .from('class_session_links')
        .select('link_url,meeting_url,substitute_teacher_name')
        .eq('offering_id', slot.offering_id)
        .eq('session_date', requestedDate)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!offRes.error && extractSessionUrl(offRes.data)) {
        sessionRecord = offRes.data;
      } else if (
        offRes.error &&
        /substitute_teacher_name|meeting_url|link_url|42703|PGRST204/i.test(String(offRes.error.message || offRes.error.code || ''))
      ) {
        const baseOffRes = await db
          .from('class_session_links')
          .select('link_url')
          .eq('offering_id', slot.offering_id)
          .eq('session_date', requestedDate)
          .limit(1)
          .maybeSingle();
        if (!baseOffRes.error && extractSessionUrl(baseOffRes.data)) {
          sessionRecord = baseOffRes.data;
        } else {
          const meetingOffRes = await db
            .from('class_session_links')
            .select('meeting_url')
            .eq('offering_id', slot.offering_id)
            .eq('session_date', requestedDate)
            .limit(1)
            .maybeSingle();
          if (!meetingOffRes.error && extractSessionUrl(meetingOffRes.data)) {
            sessionRecord = meetingOffRes.data;
          }
        }
      }
    }

    let liveSessionUrl: string | null = null;
    const sessionLinkUrl = extractSessionUrl(sessionRecord);
    if (!sessionLinkUrl) {
      const orFilter = slot.offering_id
        ? `slot_id.eq.${slotId},offering_id.eq.${slot.offering_id},session_key.eq.${slotId}_${requestedDate}`
        : `slot_id.eq.${slotId},session_key.eq.${slotId}_${requestedDate}`;
      const liveRes = await db
        .from('live_sessions')
        .select('class_link,status')
        .eq('session_date', requestedDate)
        .or(orFilter)
        .neq('status', 'ended')
        .limit(1)
        .maybeSingle();

      if (!liveRes.error && liveRes.data?.class_link) {
        liveSessionUrl = normalizeMeetingUrl(liveRes.data.class_link);
      }
    }

    const slotFallbackUrl = normalizeMeetingUrl(slot.room_or_link);
    const resolvedLink = sessionLinkUrl || liveSessionUrl || slotFallbackUrl;
    const hasLink = Boolean(resolvedLink);
    const teacher = hasLink
      ? (sessionLinkUrl
          ? sessionRecord?.substitute_teacher_name || slot.substitute_teacher_name || null
          : slot.substitute_teacher_name || null)
      : null;

    const inJoinWindow =
      requestedDate === todayDate &&
      Number(slot.day_of_week) === todayDayIndex &&
      !slot.is_cancelled &&
      Number.isFinite(start) &&
      Number.isFinite(end) &&
      end > start &&
      currentSec >= start - 600 &&
      currentSec < end;

    if (!inJoinWindow) {
      // Do not reveal the meeting URL before T-10m, but tell the card whether a link has been added
      return respond({ hasLink, link: null, teacher });
    }

    return respond({ hasLink, link: resolvedLink, teacher });
  } catch {
    return respond({}, 503);
  }
}

export const onRequestGet = async (context: { request: Request; env: StudentClassMeetingEnv }) => {
  return handleStudentClassMeeting(context.request, context.env);
};
