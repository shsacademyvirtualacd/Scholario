import { AnimatedSurface } from "../../components/common/PortalMotion";
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  MessageSquareQuote,
  Plus,
  Search,
  CheckCircle2,
  EyeOff,
  Clock,
  Star,
  Pencil,
  Trash2,
  RefreshCw,
  AlertCircle,
  Loader2,
  X,
  ExternalLink,
} from 'lucide-react';
import { toast } from 'sonner';
import AdminShell from '../../components/admin/AdminShell';
import ConfirmModal from '../../components/common/ConfirmModal';
import { useAuth } from '../../features/auth/AuthContext';
import {
  AUTHOR_CLASS_MAX_LEN,
  AUTHOR_NAME_MAX_LEN,
  COMMENT_MAX_LEN,
  COMMENT_MIN_LEN,
  COMMENT_ROLE_LABELS,
  COMMENT_STATUS_LABELS,
  adminCreateComment,
  adminDeleteComment,
  adminUpdateComment,
  fetchAllCommentsForAdmin,
  formatCommentDatePKT,
  getCommentInitials,
  validateAuthorName,
  validateCommentText,
  type ShsComment,
  type ShsCommentRole,
  type ShsCommentStatus,
} from '../../lib/commentsService';

const STATUS_BADGE: Record<ShsCommentStatus, string> = {
  approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  pending: 'bg-teal-50 text-teal-700 border-teal-200',
  hidden: 'bg-slate-100 text-slate-600 border-slate-200',
};

const ROLE_BADGE: Record<ShsCommentRole, string> = {
  student: 'bg-[#e1f5f2] text-[#134e4a] border-[#bce2dc]',
  teacher: 'bg-sky-50 text-sky-700 border-sky-200',
  admin: 'bg-teal-700 text-white border-teal-700',
  parent: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  alumni: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200',
};

interface CommentFormState {
  authorName: string;
  authorRole: ShsCommentRole;
  authorClass: string;
  commentText: string;
  status: ShsCommentStatus;
  isFeatured: boolean;
}

const EMPTY_FORM: CommentFormState = {
  authorName: '',
  authorRole: 'student',
  authorClass: '',
  commentText: '',
  status: 'approved',
  isFeatured: false,
};

const AdminCommentsPage: React.FC = () => {
  const { profile } = useAuth();

  const [comments, setComments] = useState<ShsComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ShsCommentStatus>('all');
  const [roleFilter, setRoleFilter] = useState<'all' | ShsCommentRole>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingComment, setEditingComment] = useState<ShsComment | null>(null);
  const [form, setForm] = useState<CommentFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ShsComment | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await fetchAllCommentsForAdmin();
      setComments(rows);
    } catch (err: any) {
      setError(err?.message || 'Failed to load comments.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const counts = useMemo(() => {
    return {
      total: comments.length,
      approved: comments.filter((c) => c.status === 'approved').length,
      pending: comments.filter((c) => c.status === 'pending').length,
      hidden: comments.filter((c) => c.status === 'hidden').length,
      featured: comments.filter((c) => c.is_featured).length,
    };
  }, [comments]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return comments.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (roleFilter !== 'all' && c.author_role !== roleFilter) return false;
      if (!q) return true;
      return (
        c.author_name.toLowerCase().includes(q) ||
        (c.author_class || '').toLowerCase().includes(q) ||
        c.comment_text.toLowerCase().includes(q) ||
        c.author_role.toLowerCase().includes(q)
      );
    });
  }, [comments, searchQuery, statusFilter, roleFilter]);

  const openAddModal = () => {
    setEditingComment(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (comment: ShsComment) => {
    setEditingComment(comment);
    setForm({
      authorName: comment.author_name,
      authorRole: comment.author_role,
      authorClass: comment.author_class || '',
      commentText: comment.comment_text,
      status: comment.status,
      isFeatured: comment.is_featured,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const nameErr = validateAuthorName(form.authorName);
    if (nameErr) {
      setFormError(nameErr);
      return;
    }
    const textErr = validateCommentText(form.commentText);
    if (textErr) {
      setFormError(textErr);
      return;
    }

    setSaving(true);
    try {
      if (editingComment) {
        const updated = await adminUpdateComment(editingComment.id, {
          authorName: form.authorName,
          authorRole: form.authorRole,
          authorClass: form.authorClass || null,
          commentText: form.commentText,
          status: form.status,
          isFeatured: form.isFeatured,
        });
        setComments((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
        toast.success('Comment updated.');
      } else {
        const created = await adminCreateComment({
          authorName: form.authorName,
          authorRole: form.authorRole,
          authorClass: form.authorClass || null,
          commentText: form.commentText,
          status: form.status,
          isFeatured: form.isFeatured,
          createdBy: profile?.id || null,
        });
        setComments((prev) => [created, ...prev]);
        toast.success('Comment added.');
      }
      setModalOpen(false);
    } catch (err: any) {
      const msg = err?.message || 'Failed to save comment.';
      setFormError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const quickStatusChange = async (comment: ShsComment, nextStatus: ShsCommentStatus) => {
    setBusyId(comment.id);
    try {
      const updated = await adminUpdateComment(comment.id, { status: nextStatus });
      setComments((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      toast.success(`Comment marked as ${COMMENT_STATUS_LABELS[nextStatus]}.`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update comment status.');
    } finally {
      setBusyId(null);
    }
  };

  const toggleFeatured = async (comment: ShsComment) => {
    setBusyId(comment.id);
    try {
      const updated = await adminUpdateComment(comment.id, { isFeatured: !comment.is_featured });
      setComments((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      toast.success(updated.is_featured ? 'Comment featured.' : 'Removed from featured.');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update featured flag.');
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    await adminDeleteComment(deleteTarget.id);
    setComments((prev) => prev.filter((c) => c.id !== deleteTarget.id));
    toast.success('Comment permanently deleted.');
    setDeleteTarget(null);
  };

  return (
    <AdminShell>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#115e59] uppercase tracking-wider">
              <MessageSquareQuote size={14} className="text-[#0f766e]" />
              Community Moderation
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[#132942] tracking-tight">
              SHS Comments Manager
            </h1>
            <p className="text-sm text-[#55657a]">
              Review student submissions, manually add comments with a display name, edit, feature, hide, or delete entries.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Link
              to="/comments"
              className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl border border-[#bce2dc] bg-white hover:bg-[#f0fdfa] text-[#134e4a] text-xs font-bold transition-colors"
            >
              <ExternalLink size={14} />
              <span>View Public Section</span>
            </Link>
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl border border-[#bce2dc] bg-white hover:bg-[#f0fdfa] text-[#134e4a] text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-[#0f766e] hover:bg-[#115e59] text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
            >
              <Plus size={15} />
              <span>Add Comment</span>
            </button>
          </div>
        </div>

        {/* KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
          {[
            { label: 'Total Comments', value: counts.total, accent: 'text-[#132942]' },
            { label: 'Approved', value: counts.approved, accent: 'text-emerald-700' },
            { label: 'Pending Review', value: counts.pending, accent: 'text-[#115e59]' },
            { label: 'Hidden', value: counts.hidden, accent: 'text-slate-600' },
            { label: 'Featured', value: counts.featured, accent: 'text-[#0f766e]' },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-2xl border border-[#dce5ed] bg-white p-4 shadow-xs"
            >
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#52647a]">
                {stat.label}
              </p>
              <p className={`text-2xl font-extrabold mt-1 ${stat.accent}`}>{stat.value}</p>
            </div>
          ))}
        </div>

        {/* Filters */}
        <div className="rounded-2xl border border-[#dce5ed] bg-white p-4 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'pending', 'approved', 'hidden'] as const).map((tab) => {
              const active = statusFilter === tab;
              const label =
                tab === 'all'
                  ? `All (${counts.total})`
                  : tab === 'pending'
                  ? `Pending (${counts.pending})`
                  : tab === 'approved'
                  ? `Approved (${counts.approved})`
                  : `Hidden (${counts.hidden})`;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#0f766e] text-white shadow-xs'
                      : 'bg-[#f0fdfa] text-[#134e4a] hover:bg-[#e1f5f2]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <select
              aria-label="Filter by role"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as 'all' | ShsCommentRole)}
              className="h-10 rounded-xl border border-[#bce2dc] bg-[#f8fafc] px-3 text-xs font-semibold text-[#132942] focus:outline-none focus:ring-2 focus:ring-[#0f766e]/30"
            >
              <option value="all">All Roles</option>
              <option value="student">Student</option>
              <option value="teacher">Teacher</option>
              <option value="parent">Parent</option>
              <option value="alumni">Alumni</option>
              <option value="admin">Admin</option>
            </select>

            <div className="relative flex-1 sm:w-64">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[#617289]"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, class, text…"
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-[#bce2dc] bg-[#f8fafc] text-xs text-[#132942] placeholder:text-[#617289] focus:outline-none focus:ring-2 focus:ring-[#0f766e]/30 focus:border-[#0f766e]"
              />
            </div>
          </div>
        </div>

        {/* Error Banner */}
        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 p-4 flex items-start gap-3 text-sm text-rose-800"
          >
            <AlertCircle size={18} className="shrink-0 mt-0.5 text-rose-600" />
            <div className="space-y-1">
              <p className="font-bold">Could not load comments</p>
              <p className="text-xs sm:text-sm break-words">{error}</p>
            </div>
          </div>
        )}

        {/* Loading */}
        {loading ? (
          <div className="flex items-center justify-center py-16 bg-white rounded-2xl border border-[#dce5ed]">
            <Loader2 size={24} className="animate-spin text-[#0f766e]" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#82cfc7] bg-white py-14 px-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-[#e1f5f2] text-[#0f766e] flex items-center justify-center mx-auto mb-3">
              <MessageSquareQuote size={22} />
            </div>
            <h3 className="text-base font-extrabold text-[#132942]">No matching comments</h3>
            <p className="text-xs sm:text-sm text-[#55657a] mt-1 max-w-md mx-auto">
              {comments.length === 0
                ? 'No comments exist yet. Click "Add Comment" to create the first entry, or approve submissions when students post.'
                : 'Try clearing your search or status filter.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((comment) => {
              const isBusy = busyId === comment.id;
              return (
                <div
                  key={comment.id}
                  className="rounded-2xl border border-[#dce5ed] bg-white p-5 shadow-xs space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-full bg-[#e1f5f2] border border-[#82cfc7] text-[#134e4a] font-extrabold text-xs flex items-center justify-center shrink-0">
                        {getCommentInitials(comment.author_name)}
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-extrabold text-[#132942]">
                            {comment.author_name}
                          </h3>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${ROLE_BADGE[comment.author_role]}`}
                          >
                            {COMMENT_ROLE_LABELS[comment.author_role]}
                          </span>
                          {comment.author_class && (
                            <span className="text-xs font-semibold text-[#55657a]">
                              {comment.author_class}
                            </span>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${STATUS_BADGE[comment.status]}`}
                          >
                            {COMMENT_STATUS_LABELS[comment.status]}
                          </span>
                          {comment.is_featured && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#f0fdfa] border border-[#bce2dc] text-[#115e59] text-[10px] font-bold">
                              <Star size={10} className="fill-[#0f766e] text-[#0f766e]" />
                              Featured
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#52647a]">
                          {formatCommentDatePKT(comment.created_at)}
                        </p>
                      </div>
                    </div>
                  </div>

                  <p className="text-sm text-[#213451] leading-relaxed whitespace-pre-wrap break-words bg-[#f8fafc] rounded-xl p-3.5 border border-[#eef3f7]">
                    {comment.comment_text}
                  </p>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {comment.status !== 'approved' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void quickStatusChange(comment, 'approved')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 size={13} />
                        <span>Approve</span>
                      </button>
                    )}

                    {comment.status !== 'pending' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void quickStatusChange(comment, 'pending')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#f0fdfa] hover:bg-[#e1f5f2] text-[#115e59] border border-[#bce2dc] text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Clock size={13} />
                        <span>Set Pending</span>
                      </button>
                    )}

                    {comment.status !== 'hidden' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void quickStatusChange(comment, 'hidden')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <EyeOff size={13} />
                        <span>Hide</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void toggleFeatured(comment)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                        comment.is_featured
                          ? 'bg-[#0f766e] text-white border-[#0f766e] hover:bg-[#115e59]'
                          : 'bg-white text-[#134e4a] border-[#bce2dc] hover:bg-[#f0fdfa]'
                      }`}
                    >
                      <Star size={13} className={comment.is_featured ? 'fill-white' : ''} />
                      <span>{comment.is_featured ? 'Featured' : 'Feature'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => openEditModal(comment)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-[#f0fdfa] text-[#132942] border border-[#bce2dc] text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Pencil size={13} />
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setDeleteTarget(comment)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ml-auto"
                    >
                      <Trash2 size={13} />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add / Edit Comment Modal */}
      <AnimatedSurface open={modalOpen} kind="overlay">{() => (
<div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="comment-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !saving) setModalOpen(false);
          }}
        >
          <div data-motion-panel="dialog" className="w-full max-w-lg rounded-3xl bg-white border border-[#bce2dc] shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#e1f5f2] bg-[#f8fafc]">
              <h2 id="comment-modal-title" className="text-base font-extrabold text-[#132942]">
                {editingComment ? 'Edit Comment' : 'Add Comment Manually'}
              </h2>
              <button
                type="button"
                disabled={saving}
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-[#55657a] hover:text-[#132942] hover:bg-[#e1f5f2] cursor-pointer"
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4 overflow-y-auto">
              <div>
                <label className="block text-xs font-bold text-[#213451] mb-1">
                  Display Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={AUTHOR_NAME_MAX_LEN}
                  value={form.authorName}
                  onChange={(e) => setForm((p) => ({ ...p, authorName: e.target.value }))}
                  placeholder="e.g. Ayesha Khan"
                  className="w-full h-11 rounded-xl border border-[#bce2dc] bg-[#f8fafc] px-3.5 text-sm text-[#132942] focus:outline-none focus:ring-2 focus:ring-[#0f766e]/30 focus:border-[#0f766e]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#213451] mb-1">Role</label>
                  <select
                    value={form.authorRole}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, authorRole: e.target.value as ShsCommentRole }))
                    }
                    className="w-full h-11 rounded-xl border border-[#bce2dc] bg-[#f8fafc] px-3 text-sm text-[#132942] focus:outline-none focus:ring-2 focus:ring-[#0f766e]/30"
                  >
                    <option value="student">Student</option>
                    <option value="teacher">Teacher</option>
                    <option value="parent">Parent</option>
                    <option value="alumni">Alumni</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#213451] mb-1">
                    Class / Board (optional)
                  </label>
                  <input
                    type="text"
                    maxLength={AUTHOR_CLASS_MAX_LEN}
                    value={form.authorClass}
                    onChange={(e) => setForm((p) => ({ ...p, authorClass: e.target.value }))}
                    placeholder="e.g. FSC Part 1 · FBISE"
                    className="w-full h-11 rounded-xl border border-[#bce2dc] bg-[#f8fafc] px-3.5 text-sm text-[#132942] focus:outline-none focus:ring-2 focus:ring-[#0f766e]/30"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <div>
                  <label className="block text-xs font-bold text-[#213451] mb-1">
                    Visibility Status
                  </label>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, status: e.target.value as ShsCommentStatus }))
                    }
                    className="w-full h-11 rounded-xl border border-[#bce2dc] bg-[#f8fafc] px-3 text-sm text-[#132942] focus:outline-none focus:ring-2 focus:ring-[#0f766e]/30"
                  >
                    <option value="approved">Approved (Public)</option>
                    <option value="pending">Pending Review</option>
                    <option value="hidden">Hidden</option>
                  </select>
                </div>

                <label className="flex items-center gap-2.5 pt-5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={form.isFeatured}
                    onChange={(e) => setForm((p) => ({ ...p, isFeatured: e.target.checked }))}
                    className="w-4 h-4 rounded accent-[#0f766e]"
                  />
                  <span className="text-xs font-bold text-[#213451]">
                    Feature at top of comments
                  </span>
                </label>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-[#213451]">
                    Comment Text <span className="text-rose-500">*</span>
                  </label>
                  <span className="text-[11px] font-semibold text-[#52647a]">
                    {form.commentText.length} / {COMMENT_MAX_LEN}
                  </span>
                </div>
                <textarea
                  rows={5}
                  required
                  minLength={COMMENT_MIN_LEN}
                  maxLength={COMMENT_MAX_LEN}
                  value={form.commentText}
                  onChange={(e) => setForm((p) => ({ ...p, commentText: e.target.value }))}
                  placeholder="Enter the comment message…"
                  className="w-full rounded-2xl border border-[#bce2dc] bg-[#f8fafc] p-3.5 text-sm text-[#132942] focus:outline-none focus:ring-2 focus:ring-[#0f766e]/30 focus:border-[#0f766e] resize-y"
                />
              </div>

              {formError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 flex items-start gap-2"
                >
                  <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-600" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#eef3f7]">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl border border-[#bce2dc] text-xs font-bold text-[#134e4a] hover:bg-[#f0fdfa] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#0f766e] hover:bg-[#115e59] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {saving && <Loader2 size={14} className="animate-spin" />}
                  <span>{editingComment ? 'Save Changes' : 'Add Comment'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
)}</AnimatedSurface>

      {/* Delete Confirm Modal */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
        title="Delete Comment"
        description={
          deleteTarget
            ? `Permanently delete the comment by "${deleteTarget.author_name}"? This cannot be undone.`
            : ''
        }
        confirmLabel="Delete Comment"
        danger
      />
    </AdminShell>
  );
};

export default AdminCommentsPage;
