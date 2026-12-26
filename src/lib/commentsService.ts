import { supabase, isSupabaseConfigured } from './supabase';

export type ShsCommentRole = 'student' | 'teacher' | 'admin' | 'parent' | 'alumni';
export type ShsCommentStatus = 'pending' | 'approved' | 'hidden';

export interface ShsComment {
  id: string;
  user_id: string | null;
  author_name: string;
  author_role: ShsCommentRole;
  author_class: string | null;
  comment_text: string;
  status: ShsCommentStatus;
  is_featured: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface SubmitMemberCommentInput {
  userId: string;
  authorName: string;
  authorRole: 'student' | 'teacher';
  authorClass?: string | null;
  commentText: string;
}

export interface AdminCreateCommentInput {
  authorName: string;
  authorRole: ShsCommentRole;
  authorClass?: string | null;
  commentText: string;
  status?: ShsCommentStatus;
  isFeatured?: boolean;
  createdBy?: string | null;
}

export interface AdminUpdateCommentInput {
  authorName?: string;
  authorRole?: ShsCommentRole;
  authorClass?: string | null;
  commentText?: string;
  status?: ShsCommentStatus;
  isFeatured?: boolean;
}

export const AUTHOR_NAME_MIN_LEN = 2;
export const AUTHOR_NAME_MAX_LEN = 80;
export const AUTHOR_CLASS_MAX_LEN = 80;
export const COMMENT_MIN_LEN = 5;
export const COMMENT_MAX_LEN = 1000;

export const COMMENT_ROLE_LABELS: Record<ShsCommentRole, string> = {
  student: 'Student',
  teacher: 'Teacher',
  admin: 'Admin',
  parent: 'Parent',
  alumni: 'Alumni',
};

export const COMMENT_STATUS_LABELS: Record<ShsCommentStatus, string> = {
  approved: 'Approved',
  pending: 'Pending Review',
  hidden: 'Hidden',
};

function requireSupabase() {
  if (!isSupabaseConfigured) {
    throw new Error('Database connection is not configured. Please try again later.');
  }
}

export function formatCommentError(err: any, fallback: string): string {
  const raw = String(err?.message || err?.error_description || '');
  const code = String(err?.code || '');
  if (
    code === '42P01' ||
    code === 'PGRST205' ||
    /relation .*shs_comments.* does not exist/i.test(raw) ||
    /could not find the table .*shs_comments/i.test(raw)
  ) {
    return 'The comments table (public.shs_comments) is not set up in Supabase yet. Please run the latest SQL migration in Supabase SQL Editor.';
  }
  if (code === '42501' || /row-level security|permission denied/i.test(raw)) {
    return `Permission denied by database security policy (RLS): ${raw || fallback}`;
  }
  if (code === '23514' || /check constraint/i.test(raw)) {
    return 'Comment details failed database validation. Please check the name and message length.';
  }
  return raw || fallback;
}

export function validateCommentText(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return 'Please write your comment before submitting.';
  if (trimmed.length < COMMENT_MIN_LEN) {
    return `Comment must be at least ${COMMENT_MIN_LEN} characters long.`;
  }
  if (trimmed.length > COMMENT_MAX_LEN) {
    return `Comment must be ${COMMENT_MAX_LEN} characters or fewer.`;
  }
  return null;
}

export function validateAuthorName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Display name is required.';
  if (trimmed.length < AUTHOR_NAME_MIN_LEN) {
    return `Display name must be at least ${AUTHOR_NAME_MIN_LEN} characters long.`;
  }
  if (trimmed.length > AUTHOR_NAME_MAX_LEN) {
    return `Display name must be ${AUTHOR_NAME_MAX_LEN} characters or fewer.`;
  }
  return null;
}

export function getCommentInitials(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'S';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatCommentDatePKT(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return `${new Intl.DateTimeFormat('en-PK', {
      timeZone: 'Asia/Karachi',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(d)} PKT`;
  } catch {
    return d.toLocaleDateString();
  }
}

function normalizeRow(row: any): ShsComment {
  const authorName = row.author_name || row.display_name || 'Student';
  const commentText = row.comment_text || row.body || '';
  return {
    id: String(row.id),
    user_id: row.user_id ?? null,
    author_name: String(authorName),
    author_role: (row.author_role || 'student') as ShsCommentRole,
    author_class: row.author_class ?? null,
    comment_text: String(commentText),
    status: (row.status || 'approved') as ShsCommentStatus,
    is_featured: Boolean(row.is_featured),
    created_by: row.created_by ?? row.user_id ?? null,
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || row.created_at || ''),
  };
}

/** Public & authenticated read of approved comments (featured first, then newest). */
export async function fetchApprovedComments(): Promise<ShsComment[]> {
  requireSupabase();
  let { data, error } = await (supabase as any)
    .from('shs_comments')
    .select('*')
    .eq('status', 'approved')
    .order('is_featured', { ascending: false })
    .order('created_at', { ascending: false });

  if (error && /is_featured|42703|PGRST204/i.test(String(error.message || error.code || ''))) {
    const fallback = await (supabase as any)
      .from('shs_comments')
      .select('*')
      .eq('status', 'approved')
      .order('created_at', { ascending: false });
    data = fallback.data;
    error = fallback.error;
  }

  if (error) {
    throw new Error(formatCommentError(error, 'Failed to load comments.'));
  }
  return Array.isArray(data) ? data.map(normalizeRow) : [];
}

/** Signed-in member's own submitted comments, preserving rows beyond the database cap. */
export async function fetchMyComments(userId: string): Promise<ShsComment[]> {
  requireSupabase();
  if (!userId) return [];
  const seen = new Map<string, ShsComment>();
  let cursor: string | undefined;
  let hasCreatedBy = true;
  for (;;) {
    let query = (supabase as any).from('shs_comments').select('*');
    query = hasCreatedBy ? query.or(`user_id.eq.${userId},created_by.eq.${userId}`) : query.eq('user_id', userId);
    query = query.order('id', { ascending: true }).limit(200);
    if (cursor) query = query.gt('id', cursor);
    const { data, error } = await query;
    if (error && hasCreatedBy && !cursor && /created_by|42703|PGRST204/i.test(String(error.message || error.code || ''))) {
      hasCreatedBy = false;
      continue;
    }
    if (error) throw new Error(formatCommentError(error, 'Failed to load your submitted comments.'));
    const rows = Array.isArray(data) ? data : [];
    if (!rows.length) break;
    const next = String(rows[rows.length - 1].id || '');
    if (!next || next === cursor) throw new Error('Comment history pagination did not advance.');
    rows.forEach((row: any) => { const normalized = normalizeRow(row); seen.set(normalized.id, normalized); });
    cursor = next;
  }
  return Array.from(seen.values()).sort((a,b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
}

/** Admin fetch of all comments across all moderation statuses. */
export async function fetchAllCommentsForAdmin(): Promise<ShsComment[]> {
  requireSupabase();
  const { data, error } = await (supabase as any)
    .from('shs_comments')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    throw new Error(formatCommentError(error, 'Failed to load comments for moderation.'));
  }
  return Array.isArray(data) ? data.map(normalizeRow) : [];
}

/**
 * Signed-in student or teacher submits a comment.
 * Enforces moderation: status is ALWAYS 'pending' and is_featured is false
 * (also enforced by PostgreSQL RLS policy on public.shs_comments).
 */
export async function submitStudentOrTeacherComment(
  input: SubmitMemberCommentInput
): Promise<ShsComment> {
  requireSupabase();

  if (!input.userId) {
    throw new Error('Please sign in to post a comment.');
  }
  if (input.authorRole !== 'student' && input.authorRole !== 'teacher') {
    throw new Error('Only signed-in students or teachers can submit comments from this form.');
  }

  const nameError = validateAuthorName(input.authorName);
  if (nameError) throw new Error(nameError);

  const textError = validateCommentText(input.commentText);
  if (textError) throw new Error(textError);

  const cleanName = input.authorName.trim();
  const cleanText = input.commentText.trim();
  const cleanClass = input.authorClass?.trim().slice(0, AUTHOR_CLASS_MAX_LEN) || null;

  const { data, error } = await (supabase as any)
    .from('shs_comments')
    .insert({
      user_id: input.userId,
      created_by: input.userId,
      display_name: cleanName,
      author_name: cleanName,
      author_role: input.authorRole,
      author_class: cleanClass,
      body: cleanText,
      comment_text: cleanText,
      status: 'pending',
      is_featured: false,
    })
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(formatCommentError(error, 'Failed to submit comment.'));
  }
  return normalizeRow(data);
}

/** Admin manually writes/adds a comment (including on behalf with a custom display name). */
export async function adminCreateComment(input: AdminCreateCommentInput): Promise<ShsComment> {
  requireSupabase();

  const nameError = validateAuthorName(input.authorName);
  if (nameError) throw new Error(nameError);

  const textError = validateCommentText(input.commentText);
  if (textError) throw new Error(textError);

  const cleanName = input.authorName.trim();
  const cleanText = input.commentText.trim();
  const cleanClass = input.authorClass?.trim().slice(0, AUTHOR_CLASS_MAX_LEN) || null;

  const { data, error } = await (supabase as any)
    .from('shs_comments')
    .insert({
      user_id: null,
      created_by: input.createdBy ?? null,
      display_name: cleanName,
      author_name: cleanName,
      author_role: input.authorRole,
      author_class: cleanClass,
      body: cleanText,
      comment_text: cleanText,
      status: input.status ?? 'approved',
      is_featured: Boolean(input.isFeatured),
    })
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(formatCommentError(error, 'Failed to add comment.'));
  }
  return normalizeRow(data);
}

/** Admin updates comment content, display name, role/class, moderation status, or featured flag. */
export async function adminUpdateComment(
  id: string,
  patch: AdminUpdateCommentInput
): Promise<ShsComment> {
  requireSupabase();
  if (!id) throw new Error('Missing comment ID.');

  const payload: Record<string, any> = {};

  if (patch.authorName !== undefined) {
    const err = validateAuthorName(patch.authorName);
    if (err) throw new Error(err);
    const cleanName = patch.authorName.trim();
    payload.display_name = cleanName;
    payload.author_name = cleanName;
  }
  if (patch.authorRole !== undefined) {
    payload.author_role = patch.authorRole;
  }
  if (patch.authorClass !== undefined) {
    payload.author_class = patch.authorClass?.trim().slice(0, AUTHOR_CLASS_MAX_LEN) || null;
  }
  if (patch.commentText !== undefined) {
    const err = validateCommentText(patch.commentText);
    if (err) throw new Error(err);
    const cleanText = patch.commentText.trim();
    payload.body = cleanText;
    payload.comment_text = cleanText;
  }
  if (patch.status !== undefined) {
    payload.status = patch.status;
  }
  if (patch.isFeatured !== undefined) {
    payload.is_featured = Boolean(patch.isFeatured);
  }

  const { data, error } = await (supabase as any)
    .from('shs_comments')
    .update(payload)
    .eq('id', id)
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(formatCommentError(error, 'Failed to update comment. Your admin session may lack permission.'));
  }
  return normalizeRow(data);
}

/** Admin permanently deletes a comment, checking returned ID to catch silent RLS rejection. */
export async function adminDeleteComment(id: string): Promise<void> {
  requireSupabase();
  if (!id) throw new Error('Missing comment ID.');

  const { data, error } = await (supabase as any)
    .from('shs_comments')
    .delete()
    .eq('id', id)
    .select('id');

  if (error) {
    throw new Error(formatCommentError(error, 'Failed to delete comment.'));
  }
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('Delete was blocked by database permissions (RLS) or the comment no longer exists.');
  }
}
