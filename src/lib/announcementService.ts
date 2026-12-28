import { supabase } from './supabase';
import type { Announcement } from '../types';
import { noticeInboxService } from './noticeInbox';
import type { Role } from '../types';

// ─── Default Fallback Announcements ─────────────────────────────────────────
// Used when database table is freshly provisioned or in offline/demo modes.
export const DEFAULT_PUBLIC_ANNOUNCEMENT: Announcement = {
  id: '00000000-0000-4000-a000-000000000001',
  title: 'Admissions Open for Academic Session 2026–2027',
  body: `### Welcome to SHS Virtual Academy

Admissions are officially open for **FBISE Grades 9, 10, 11 (FSc Pre-Medical, Pre-Engineering, ICS) and Grade 12**.

- **Daily Live HD Classes**: Interactive lectures with subject-specialist faculty.
- **Subject Note Vault**: Solved numericals, chapter notes, and past paper mark schemes.
- **Assessment Centre**: Bi-weekly scheduled class tests, written assessments, and detailed teacher grading.

Seats are limited per subject stream to guarantee small-batch teacher interaction.`,
  announcement_type: 'public',
  target_roles: ['all'],
  is_active: true,
  starts_at: new Date(Date.now() - 86400000).toISOString(),
  ends_at: new Date(Date.now() + 90 * 86400000).toISOString(),
  action_label: 'Start Application',
  action_url: '/register',
  badge_label: 'Admissions Open',
  severity: 'crucial',
  scope: 'system',
  created_at: new Date(Date.now() - 86400000).toISOString(),
};

export const DEFAULT_STUDENT_ONBOARDING_ANNOUNCEMENT: Announcement = {
  id: '00000000-0000-4000-a000-000000000002',
  title: 'Welcome to Scholario: Student Quick Start Guide',
  body: `### Getting the Most Out of Your Student Portal

Welcome to your learning dashboard! Here is how to navigate your daily academic workflow:

1. **Live Timetable & Join Button**: Check your active schedule on the dashboard. When a class is scheduled, click the **Join Now** button to enter the live session with your teacher.
2. **Subject Note Vault**: Visit the Notes section to download curated chapter slides, formula cheat sheets, and board revision notes.
3. **Assessment Centre**: Complete scheduled class tests, upload handwritten answer sheets, and review detailed teacher feedback.
4. **Sage AI Academic Companion**: Have a question about a tricky numerical or syllabus concept? Chat with Sage 24/7 for instant explanations grounded in your curriculum.
5. **Attendance & Streaks**: Your attendance is automatically verified when you join live lectures. Keep your streak alive to stay on top of your studies!

If you ever need assistance, reach out to your instructor or academy administration via the Chat tab.`,
  announcement_type: 'dashboard',
  target_roles: ['student'],
  is_active: true,
  starts_at: new Date(Date.now() - 86400000).toISOString(),
  action_label: 'Explore My Schedule',
  action_url: '/student/schedule',
  badge_label: 'Student Manual',
  severity: 'normal',
  scope: 'system',
  created_at: new Date(Date.now() - 86400000).toISOString(),
};

export const DEFAULT_TEACHER_ONBOARDING_ANNOUNCEMENT: Announcement = {
  id: '00000000-0000-4000-a000-000000000003',
  title: 'Welcome to Scholario: Faculty Portal Guide',
  body: `### Welcome, Faculty Member!

Your teacher portal is engineered to streamline class management, attendance, and student interaction:

1. **Live Session Dispatch**: Paste your Google Meet or Zoom link directly on the dashboard before class time so students can join smoothly.
2. **Attendance Verification**: Easily record and verify student attendance during or immediately after live lecture periods.
3. **Curriculum Vault**: Upload lecture slides, PDF assignments, and chapter notes to your assigned subject streams.
4. **Assessment Centre**: Create assessments, review student submissions, and release grades with detailed feedback.
5. **Sage AI for Educators**: Leverage Sage to outline lesson plans, draft revision worksheets, and summarize complex syllabus topics.

Review your assigned classes on the schedule page to get started with your teaching term.`,
  announcement_type: 'dashboard',
  target_roles: ['teacher'],
  is_active: true,
  starts_at: new Date(Date.now() - 86400000).toISOString(),
  action_label: 'View Teaching Schedule',
  action_url: '/teacher/schedule',
  badge_label: 'Teacher Guide',
  severity: 'normal',
  scope: 'system',
  created_at: new Date(Date.now() - 86400000).toISOString(),
};

// ─── Public Announcements (Part 1 — Pre-Login) ──────────────────────────────

/**
 * Fetch the latest active public announcement within its active time window.
 */
export async function getPublicAnnouncement(): Promise<Announcement | null> {
  try {
    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from('announcements')
      .select('*')
      .eq('announcement_type', 'public')
      .eq('is_active', true)
      .lte('starts_at', nowIso)
      .order('starts_at', { ascending: false });

    if (error) {
      console.warn('[announcementService] Error fetching public announcements, notice unavailable:', error.message);
      return null;
    }

    if (data && data.length > 0) {
      // Filter ends_at if set
      const active = data.find((a: any) => !a.ends_at || new Date(a.ends_at).getTime() >= Date.now());
      if (active) return active as Announcement;
    }

    // No active announcement
    return null;
  } catch (err) {
    console.warn('[announcementService] Fetch error:', err);
    return null;
  }
}

/**
 * Session storage key for public dismissals (per-browser-session).
 */
export function isPublicAnnouncementDismissed(id: string): boolean {
  try {
    const sessionVal = sessionStorage.getItem(`scholario_public_dismissed_${id}`);
    if (sessionVal === 'true') return true;
    const localVal = localStorage.getItem(`scholario_public_dismissed_${id}`);
    if (localVal === 'true') return true;
    return false;
  } catch {
    return false;
  }
}

export function dismissPublicAnnouncement(id: string): void {
  try {
    sessionStorage.setItem(`scholario_public_dismissed_${id}`, 'true');
    localStorage.setItem(`scholario_public_dismissed_${id}`, 'true');
  } catch {
    // Ignore storage quota errors
  }
}

// ─── Dashboard Announcements (Part 2 — Post-Login) ──────────────────────────

/**
 * Fetch all active dashboard notices targeted at the given user role
 * that have not yet been dismissed by this user account.
 * Sorted newest first.
 */
export async function getActiveDashboardAnnouncements(
  userRole: string,
  userId?: string
): Promise<Announcement[]> {
  if(!userId||!['student','teacher','admin'].includes(userRole))return [];
  try{return await noticeInboxService.active(userId,userRole as Role);}
  catch{return [];} // Unknown acknowledgement state must never replay notices.
}

/** Own-account, scope-checked acknowledgement; duplicate device writes are idempotent. */
export async function dismissDashboardAnnouncement(
  announcementId: string,
  userId: string,
  role: Role
): Promise<void> {
  await noticeInboxService.acknowledge(userId,role,[announcementId]);
}

// ─── Admin Management Methods ───────────────────────────────────────────────

async function requireNoticeAdmin(){
  const auth=await supabase.auth.getUser();
  const owner=auth.data?.user?.id;
  if(auth.error||!owner)throw Error('Sign in to an admin account first.');
  const result=await (supabase as any).from('profiles').select('id,role').eq('id',owner).single();
  if(result.error||result.data?.id!==owner||result.data.role!=='admin')throw Error('Notice administration could not be verified.');
}

/**
 * Fetch all announcements for admin panel with dismissal count statistics.
 */
export async function getAdminAnnouncements(): Promise<Announcement[]> {
  try {
    await requireNoticeAdmin();
    // 1. Fetch announcements
    const { data: announcements, error } = await supabase
      .from('announcements')
      .select('*, creator:profiles(full_name), class:classes(grade), stream:streams(name)')
      .order('created_at', { ascending: false });

    if (error) throw error;
    if (!announcements) return [];

    // Count each dashboard notice exactly without downloading account IDs
    // or treating a capped/failed query as zero acknowledgements.
    const counts = new Map<string,number>();
    const dashboardRows = (announcements as any[]).filter(a=>a.announcement_type==='dashboard');
    for(let offset=0;offset<dashboardRows.length;offset+=8){
      await Promise.all(dashboardRows.slice(offset,offset+8).map(async (ann)=>{
        try{
          const {count,error}=await (supabase as any).from('announcement_dismissals')
            .select('id',{count:'exact',head:true}).eq('announcement_id',ann.id);
          if(!error&&Number.isSafeInteger(count)&&count>=0)counts.set(ann.id,count);
        }catch{/* unverified, not zero */}
      }));
    }
    return (announcements as any[]).map(ann=>({
      ...ann,dismissal_count:counts.get(ann.id),
      target_roles:Array.isArray(ann.target_roles)?ann.target_roles:['all'],
      announcement_type:ann.announcement_type||'dashboard',
      is_active:ann.is_active!==undefined?ann.is_active:true,
    })) as Announcement[];
  } catch (err) {
    console.error('[announcementService] getAdminAnnouncements error:', err);
    throw err;
  }
}

/**
 * Create or update an announcement in the admin panel.
 */
export async function saveAnnouncement(
  payload: Partial<Announcement>
): Promise<Announcement> {
  await requireNoticeAdmin();
  if(!payload.title?.trim()||!payload.body?.trim())throw Error('Notice title and message are required.');
  const insertData: any = {
    title: payload.title?.trim(),
    body: payload.body?.trim(),
    announcement_type: payload.announcement_type || 'dashboard',
    target_roles: payload.target_roles || ['all'],
    is_active: payload.is_active ?? true,
    starts_at: payload.starts_at || new Date().toISOString(),
    ends_at: payload.ends_at || null,
    action_label: payload.action_label?.trim() || null,
    action_url: payload.action_url?.trim() || null,
    badge_label: payload.badge_label?.trim() || null,
    severity: payload.severity || 'normal',
    scope: payload.scope || 'system',
    class_id: payload.class_id || null,
    stream_id: payload.stream_id || null,
    updated_at: new Date().toISOString(),
  };

  if (payload.created_by) {
    insertData.created_by = payload.created_by;
  }

  if (payload.id) {
    // This composer does not edit class/stream scope. Never widen it to a
    // system-wide notice on a text-only edit or publish a class notice publicly.
    const prior=await (supabase as any).from('announcements')
      .select('id,announcement_type,scope,class_id,stream_id,created_by,updated_at')
      .eq('id',payload.id).single();
    if(prior.error||prior.data?.id!==payload.id)throw Error('Original notice could not be verified. Refresh before editing.');
    if(prior.data.scope==='class'&&insertData.announcement_type==='public')throw Error('Class notices cannot become public notices.');
    if(!['system','class'].includes(prior.data.scope)||!['dashboard','public'].includes(prior.data.announcement_type))throw Error('Notice scope could not be verified.');
    delete insertData.scope;
    delete insertData.class_id;
    delete insertData.stream_id;
    delete insertData.created_by;
    if(prior.data.announcement_type==='dashboard'&&insertData.announcement_type==='dashboard')delete insertData.updated_at;
    const { data, error } = await (supabase as any)
      .from('announcements')
      .update(insertData)
      .eq('id', payload.id)
      .eq('scope',prior.data.scope)
      .eq('announcement_type',prior.data.announcement_type)
      .select('*, creator:profiles(full_name), class:classes(grade), stream:streams(name)')
      .single();

    if(error||data?.id!==payload.id)throw error||Error('Notice update was not confirmed.');
    return data as Announcement;
  } else {
    // Insert
    const { data, error } = await (supabase as any)
      .from('announcements')
      .insert([insertData])
      .select('*, creator:profiles(full_name), class:classes(grade), stream:streams(name)')
      .single();

    if(error||!data?.id)throw error||Error('Notice creation was not confirmed.');
    return data as Announcement;
  }
}

/**
 * Toggle active state of an announcement.
 */
export async function toggleAnnouncementActive(
  id: string,
  isActive: boolean,
  type: 'public'|'dashboard'='dashboard'
): Promise<void> {
  await requireNoticeAdmin();
  const patch=type==='public'?{is_active:isActive,updated_at:new Date().toISOString()}:{is_active:isActive};
  const {data,error}=await (supabase as any).from('announcements').update(patch).eq('id',id).select('id,is_active').single();
  if(error||data?.id!==id||data.is_active!==isActive)throw error||Error('Notice status was not confirmed.');
}

/**
 * Delete an announcement permanently.
 */
export async function deleteAnnouncementById(id: string): Promise<void> {
  await requireNoticeAdmin();
  const {data,error}=await (supabase as any).from('announcements').delete().eq('id',id).select('id').single();
  if(error||data?.id!==id)throw error||Error('Notice removal was not confirmed.');
}

/**
 * Reset dismissals for an announcement so it reappears for all accounts.
 */
export async function resetAnnouncementDismissals(id: string): Promise<void> {
  await requireNoticeAdmin();
  const version = new Date().toISOString();
  const result=await (supabase as any).from('announcements').update({updated_at:version}).eq('id',id).eq('announcement_type','dashboard').select('id,updated_at').single();
  if(result.error || result.data?.id!==id || !Number.isFinite(Date.parse(result.data.updated_at)) || Date.parse(result.data.updated_at)<Date.parse(version)) throw Error('Notice reset unconfirmed');
  const { error } = await supabase
    .from('announcement_dismissals')
    .delete()
    .eq('announcement_id', id);

  if(error)throw error;
  const remaining=await (supabase as any).from('announcement_dismissals').select('id',{count:'exact',head:true}).eq('announcement_id',id);
  if(remaining.error||remaining.count!==0)throw Error('Reset could not be fully confirmed. Refresh the notice before retrying.');
}
