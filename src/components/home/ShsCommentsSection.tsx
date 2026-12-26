import React, { useCallback, useEffect, useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  MessageSquareQuote,
  Send,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Clock,
  Star,
  RefreshCw,
  LogIn,
  ShieldCheck,
  EyeOff,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../features/auth/AuthContext';
import {
  COMMENT_MAX_LEN,
  COMMENT_MIN_LEN,
  COMMENT_ROLE_LABELS,
  COMMENT_STATUS_LABELS,
  fetchApprovedComments,
  fetchMyComments,
  formatCommentDatePKT,
  getCommentInitials,
  submitStudentOrTeacherComment,
  validateCommentText,
  type ShsComment,
  type ShsCommentRole,
  type ShsCommentStatus,
} from '../../lib/commentsService';
import { formatBoardLabel, formatProperName } from '../../utils/studentFormatting';

interface ShsCommentsSectionProps {
  /** Compact padding when rendered inside a dashboard shell / dedicated page */
  standalone?: boolean;
}

const ROLE_BADGE_STYLES: Record<ShsCommentRole, string> = {
  student: 'bg-[#EDE9FE] text-[#5B21B6] border-[#DDD6FE]',
  teacher: 'bg-sky-50 text-sky-700 border-sky-200',
  admin: 'bg-violet-600 text-white border-violet-600',
  parent: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  alumni: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200',
};

const STATUS_BADGE_STYLES: Record<ShsCommentStatus, string> = {
  approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  pending: 'bg-violet-50 text-violet-700 border-violet-200',
  hidden: 'bg-slate-100 text-slate-600 border-slate-200',
};

// Key the private history and drafts to the authenticated account. A switched account
// must not inherit the previous member's submitted/pending comments.
export const ShsCommentsSection: React.FC<ShsCommentsSectionProps> = props => {
  const { session, profile } = useAuth();
  const owner = session?.user?.id || profile?.id || '';
  return <ShsCommentsContent key={`${owner}:${profile?.role || ''}`} {...props} />;
};
const ShsCommentsContent: React.FC<ShsCommentsSectionProps> = ({ standalone = false }) => {
  const { session, profile } = useAuth();

  const [comments, setComments] = useState<ShsComment[]>([]);
  const [myComments, setMyComments] = useState<ShsComment[]>([]);
  const [ownError, setOwnError] = useState<string | null>(null);
  const [ownPage, setOwnPage] = useState(0);
  const loadGeneration = useRef(0);
  const pageSize = 5;
  const ownPageCount = Math.max(1, Math.ceil(myComments.length / pageSize));
  const visibleOwnPage = Math.min(ownPage, ownPageCount - 1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [draftText, setDraftText] = useState('');
  const [draftClass, setDraftClass] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  const userId = session?.user?.id || profile?.id || '';
  const userRole = profile?.role || '';
  const canMemberPost = Boolean(userId && (userRole === 'student' || userRole === 'teacher'));
  const isAdmin = Boolean(userId && userRole === 'admin');

  const defaultAuthorName = formatProperName(
    profile?.full_name || session?.user?.user_metadata?.full_name || 'SHS Student'
  );

  // Derive default class label for signed-in student
  useEffect(() => {
    if (!profile) return;
    if (userRole === 'student') {
      const gradeRaw = profile.class?.grade || (profile as any)?.grade || '';
      const cleanGrade = String(gradeRaw).replace(/^grade\s+/i, '').trim();
      const rawBoard =
        profile.board_id ||
        (typeof profile.board === 'string' ? profile.board : profile.board?.id) ||
        profile.class?.board_id ||
        '';
      const boardLabel = rawBoard ? formatBoardLabel(rawBoard) : '';
      const label = [cleanGrade ? `Grade ${cleanGrade}` : '', boardLabel]
        .filter(Boolean)
        .join(' · ');
      setDraftClass((prev) => prev || label);
    } else if (userRole === 'teacher') {
      setDraftClass((prev) => prev || 'Faculty');
    }
  }, [profile, userRole]);

  const loadComments = useCallback(async () => {
    const generation = ++loadGeneration.current;
    setLoading(true);
    setError(null);
    setOwnError(null);
    // Public and member history are independent; either may be unavailable.
    const approvedPromise = fetchApprovedComments().then(
      approved => { if (generation === loadGeneration.current) setComments(approved); },
      err => { if (generation === loadGeneration.current) setError(err?.message || 'Unable to load SHS comments right now.'); }
    );
    const ownPromise = canMemberPost && userId ? fetchMyComments(userId).then(
      own => { if (generation === loadGeneration.current) setMyComments(own); },
      () => { if (generation === loadGeneration.current) setOwnError('Your comment history could not be refreshed. Latest moderation status is unavailable.'); }
    ) : Promise.resolve();
    await Promise.all([approvedPromise, ownPromise]);
    if (generation === loadGeneration.current) setLoading(false);
  }, [canMemberPost, userId]);

  useEffect(() => {
    void loadComments();
    return () => { loadGeneration.current++; };
  }, [loadComments]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setSubmitSuccess(null);

    if (!canMemberPost || (userRole !== 'student' && userRole !== 'teacher')) {
      setSubmitError('Please sign in with a student or teacher account to submit a comment.');
      return;
    }

    const validationError = validateCommentText(draftText);
    if (validationError) {
      setSubmitError(validationError);
      return;
    }

    setSubmitting(true);
    try {
      const created = await submitStudentOrTeacherComment({
        userId,
        authorName: defaultAuthorName,
        authorRole: userRole,
        authorClass: draftClass || null,
        commentText: draftText,
      });

      setDraftText('');
      setSubmitSuccess(
        'Your comment was saved and submitted for admin review. It will appear publicly once approved.'
      );
      setMyComments((prev) => [created, ...prev.filter((c) => c.id !== created.id)]);
      setOwnPage(0);
      void loadComments();
      toast.success('Comment submitted for admin review.');
    } catch (err: any) {
      const msg = err?.message || 'Could not submit your comment. Please try again.';
      setSubmitError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const pendingOwnCount = myComments.filter((c) => c.status === 'pending').length;

  return (
    <section
      id="shs-comments"
      aria-labelledby="shs-comments-heading"
      className={
        standalone
          ? 'py-6 sm:py-10 bg-transparent'
          : 'py-20 sm:py-24 bg-gradient-to-b from-[#F7F5FF] via-white to-[#F7F5FF] border-t border-[#E4DDF8]'
      }
    >
      <div className={standalone ? 'max-w-6xl mx-auto' : 'max-w-7xl mx-auto px-4 sm:px-6 lg:px-8'}>
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10 sm:mb-12">
          <div className="space-y-3 max-w-2xl">
            <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#6D28D9] bg-[#EDE9FE] border border-[#DDD6FE] px-3 py-1 rounded-full">
              <MessageSquareQuote size={14} className="text-[#7C3AED]" />
              SHS Community Voices
            </span>
            <h2
              id="shs-comments-heading"
              className="text-3xl sm:text-4xl font-extrabold tracking-tight text-[#1E1B2E] leading-tight"
            >
              Student &amp; Community Comments
            </h2>
            <p className="text-sm sm:text-base text-[#524E6B] leading-relaxed">
              Verified feedback and reflections shared by SHS Virtual Academy students, teachers, and parents.
              All new comments are reviewed by an administrator before appearing publicly.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#5B21B6] bg-white border border-[#DDD6FE] rounded-full px-3.5 py-2 shadow-xs">
              <span className="w-2 h-2 rounded-full bg-[#7C3AED]" />
              {loading ? 'Loading…' : `${comments.length} Published`}
            </span>
            {isAdmin && (
              <Link
                to="/admin/comments"
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold shadow-xs transition-colors"
              >
                <ShieldCheck size={14} />
                <span>Manage Comments</span>
              </Link>
            )}
          </div>
        </div>

        {/* Error state */}
        {error && (
          <div
            role="alert"
            className="mb-8 rounded-2xl border border-rose-200 bg-rose-50 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="flex items-start gap-3">
              <AlertCircle size={20} className="text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-rose-900">Could not load comments</p>
                <p className="text-xs sm:text-sm text-rose-700 break-words">{error}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadComments()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-white border border-rose-200 text-rose-700 hover:bg-rose-100 text-xs font-bold transition-colors cursor-pointer shrink-0"
            >
              <RefreshCw size={14} />
              <span>Retry</span>
            </button>
          </div>
        )}

        {/* Loading skeleton */}
        {loading && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6 mb-10">
            {[1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="rounded-2xl border border-[#E4DDF8] bg-white p-6 space-y-4 animate-pulse"
              >
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-full bg-[#EDE9FE]" />
                  <div className="space-y-2 flex-1">
                    <div className="h-3.5 w-32 rounded bg-[#EDE9FE]" />
                    <div className="h-3 w-20 rounded bg-[#F5F3FF]" />
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="h-3 w-full rounded bg-[#F5F3FF]" />
                  <div className="h-3 w-5/6 rounded bg-[#F5F3FF]" />
                  <div className="h-3 w-2/3 rounded bg-[#F5F3FF]" />
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Empty state (when loaded and zero approved comments exist) */}
        {!loading && !error && comments.length === 0 && (
          <div className="mb-10 rounded-3xl border border-dashed border-[#C4B5FD] bg-white/90 px-6 py-12 text-center shadow-xs">
            <div className="w-12 h-12 rounded-2xl bg-[#EDE9FE] border border-[#DDD6FE] text-[#7C3AED] flex items-center justify-center mx-auto mb-4">
              <MessageSquareQuote size={24} />
            </div>
            <h3 className="text-lg font-extrabold text-[#1E1B2E]">No published comments yet</h3>
            <p className="text-sm text-[#64607D] max-w-md mx-auto mt-1.5 leading-relaxed">
              Be the first SHS Virtual Academy student to share your experience. Comments appear here right after admin approval.
            </p>
          </div>
        )}

        {/* Comments Grid */}
        {!loading && comments.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6 mb-10">
            {comments.map((comment) => {
              const roleBadge = ROLE_BADGE_STYLES[comment.author_role] || ROLE_BADGE_STYLES.student;
              return (
                <article
                  key={comment.id}
                  className={`flex flex-col justify-between rounded-2xl bg-white p-6 border transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_12px_30px_rgba(124,58,237,0.09)] ${
                    comment.is_featured
                      ? 'border-[#C4B5FD] ring-1 ring-[#EDE9FE] shadow-[0_6px_22px_rgba(124,58,237,0.08)]'
                      : 'border-[#E4DDF8] shadow-xs'
                  }`}
                >
                  <div className="space-y-4">
                    {/* Top row: Avatar + Author + Featured */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-full bg-gradient-to-br from-[#EDE9FE] to-[#DDD6FE] border border-[#C4B5FD] text-[#5B21B6] font-extrabold text-sm flex items-center justify-center shrink-0">
                          {getCommentInitials(comment.author_name)}
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-sm font-extrabold text-[#1E1B2E] truncate">
                            {comment.author_name}
                          </h3>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${roleBadge}`}
                            >
                              {COMMENT_ROLE_LABELS[comment.author_role] || 'Student'}
                            </span>
                            {comment.author_class && (
                              <span className="text-[11px] font-semibold text-[#64607D] truncate max-w-[160px]">
                                {comment.author_class}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {comment.is_featured && (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F5F3FF] border border-[#DDD6FE] text-[#6D28D9] text-[10px] font-bold shrink-0"
                          title="Featured comment"
                        >
                          <Star size={10} className="fill-[#7C3AED] text-[#7C3AED]" />
                          Featured
                        </span>
                      )}
                    </div>

                    {/* Comment Text */}
                    <p className="text-sm text-[#332F4A] leading-relaxed whitespace-pre-wrap break-words">
                      &ldquo;{comment.comment_text}&rdquo;
                    </p>
                  </div>

                  {/* Timestamp (PKT) */}
                  <div className="mt-5 pt-3.5 border-t border-[#F0ECFA] flex items-center justify-between gap-2 text-[11px] font-medium text-[#706B8A]">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock size={12} className="text-[#7C3AED]" />
                      <span>{formatCommentDatePKT(comment.created_at) || 'Recently posted'}</span>
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Composer / Action Card */}
        <div className="rounded-3xl border border-[#DDD6FE] bg-white p-6 sm:p-8 shadow-[0_10px_30px_rgba(124,58,237,0.06)]">
          {canMemberPost ? (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-lg sm:text-xl font-extrabold text-[#1E1B2E]">
                    Share Your Experience
                  </h3>
                  <p className="text-xs sm:text-sm text-[#64607D] mt-0.5">
                    Posting as <strong className="text-[#1E1B2E]">{defaultAuthorName}</strong> ({COMMENT_ROLE_LABELS[userRole as ShsCommentRole]}). New comments are published after admin approval.
                  </p>
                </div>
                {pendingOwnCount > 0 && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#6D28D9] bg-[#F5F3FF] border border-[#DDD6FE] px-3 py-1.5 rounded-full self-start sm:self-auto">
                    <Clock size={13} />
                    {pendingOwnCount} awaiting review
                  </span>
                )}
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="shs-comment-class"
                      className="block text-xs font-bold text-[#332F4A] mb-1.5"
                    >
                      Class / Board (optional)
                    </label>
                    <input
                      id="shs-comment-class"
                      type="text"
                      value={draftClass}
                      onChange={(e) => setDraftClass(e.target.value)}
                      maxLength={80}
                      placeholder="e.g. Grade 10 · FBISE"
                      className="w-full h-11 rounded-xl border border-[#DDD6FE] bg-[#FAF9FF] px-3.5 text-sm text-[#1E1B2E] placeholder:text-[#948FA8] focus:outline-none focus:ring-2 focus:ring-[#7C3AED]/30 focus:border-[#7C3AED]"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="shs-comment-text"
                      className="block text-xs font-bold text-[#332F4A]"
                    >
                      Your Comment <span className="text-rose-500">*</span>
                    </label>
                    <span className="text-[11px] font-semibold text-[#706B8A]">
                      {draftText.length} / {COMMENT_MAX_LEN}
                    </span>
                  </div>
                  <textarea
                    id="shs-comment-text"
                    rows={4}
                    value={draftText}
                    onChange={(e) => {
                      setDraftText(e.target.value);
                      if (submitError) setSubmitError(null);
                      if (submitSuccess) setSubmitSuccess(null);
                    }}
                    maxLength={COMMENT_MAX_LEN}
                    minLength={COMMENT_MIN_LEN}
                    placeholder="Write what you appreciate about SHS Virtual Academy, your classes, teachers, or test preparation…"
                    className="w-full rounded-2xl border border-[#DDD6FE] bg-[#FAF9FF] p-3.5 text-sm text-[#1E1B2E] placeholder:text-[#948FA8] focus:outline-none focus:ring-2 focus:ring-[#7C3AED]/30 focus:border-[#7C3AED] resize-y"
                  />
                </div>

                {submitError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs sm:text-sm text-rose-800"
                  >
                    <AlertCircle size={16} className="shrink-0 mt-0.5 text-rose-600" />
                    <span className="break-words">{submitError}</span>
                  </div>
                )}

                {submitSuccess && (
                  <div
                    role="status"
                    className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs sm:text-sm text-emerald-800"
                  >
                    <CheckCircle2 size={16} className="shrink-0 mt-0.5 text-emerald-600" />
                    <span>{submitSuccess}</span>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                  <p className="text-xs text-[#706B8A]">
                    Minimum {COMMENT_MIN_LEN} characters. Respectful, constructive feedback only.
                  </p>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center justify-center gap-2 h-11 px-6 rounded-full bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-60 text-white text-sm font-bold shadow-xs transition-colors cursor-pointer"
                  >
                    {submitting ? <Loader2 size={16} className="animate-spin" /> : <Send size={15} />}
                    <span>{submitting ? 'Submitting…' : 'Submit Comment'}</span>
                  </button>
                </div>
              </form>

              {/* Own Submitted Comments Status List */}
              {ownError && (
                <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <p>{ownError}</p>
                  <button type="button" onClick={() => void loadComments()} disabled={loading} className="mt-2 font-bold underline">Retry history</button>
                </div>
              )}
              {myComments.length > 0 && (
                <div className="pt-5 border-t border-[#F0ECFA] space-y-3">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#6D28D9]">
                    Your Submitted Comments ({myComments.length})
                  </h4>
                  <div className="space-y-2.5">
                    {myComments.slice(visibleOwnPage * pageSize, (visibleOwnPage + 1) * pageSize).map((item) => (
                      <div
                        key={item.id}
                        className="rounded-xl border border-[#EDE9FE] bg-[#FAF9FF] p-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2.5"
                      >
                        <div className="space-y-1 min-w-0">
                          <p className="text-xs sm:text-sm text-[#1E1B2E] break-words">
                            {item.comment_text}
                          </p>
                          <p className="text-[11px] text-[#706B8A]">
                            {formatCommentDatePKT(item.created_at)}
                          </p>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border shrink-0 self-start ${STATUS_BADGE_STYLES[item.status]}`}
                        >
                          {item.status === 'approved' && <CheckCircle2 size={12} />}
                          {item.status === 'pending' && <Clock size={12} />}
                          {item.status === 'hidden' && <EyeOff size={12} />}
                          <span>{COMMENT_STATUS_LABELS[item.status]}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                  {ownPageCount > 1 && (
                    <nav aria-label="Submitted comments pages" className="flex items-center justify-between gap-2 text-xs">
                      <button type="button" disabled={visibleOwnPage === 0} onClick={() => setOwnPage(p => Math.max(0, p - 1))} className="rounded-lg border border-violet-200 px-3 py-2 font-bold disabled:opacity-50">Previous</button>
                      <span>Page {visibleOwnPage + 1} of {ownPageCount}</span>
                      <button type="button" disabled={visibleOwnPage + 1 >= ownPageCount} onClick={() => setOwnPage(p => Math.min(ownPageCount - 1, p + 1))} className="rounded-lg border border-violet-200 px-3 py-2 font-bold disabled:opacity-50">Next</button>
                    </nav>
                  )}
                </div>
              )}
            </div>
          ) : isAdmin ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-lg font-extrabold text-[#1E1B2E]">Admin Moderation Controls</h3>
                <p className="text-sm text-[#64607D]">
                  Approve student submissions, add comments manually (including custom display names), edit, hide, or delete entries.
                </p>
              </div>
              <Link
                to="/admin/comments"
                className="inline-flex items-center justify-center gap-2 h-11 px-6 rounded-full bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-sm font-bold shadow-xs transition-colors shrink-0"
              >
                <ShieldCheck size={16} />
                <span>Open Admin Comments Manager</span>
              </Link>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-lg font-extrabold text-[#1E1B2E]">
                  Are you an SHS Virtual Academy student?
                </h3>
                <p className="text-sm text-[#64607D]">
                  Sign in with your student or teacher account to share your feedback with the community.
                </p>
              </div>
              <Link
                to="/login"
                className="inline-flex items-center justify-center gap-2 h-11 px-6 rounded-full bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-sm font-bold shadow-xs transition-colors shrink-0"
              >
                <LogIn size={16} />
                <span>Sign In to Comment</span>
              </Link>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};

export default ShsCommentsSection;
