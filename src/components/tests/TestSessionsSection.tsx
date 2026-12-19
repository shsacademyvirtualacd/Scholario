import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Calendar,
  Clock,
  Plus,
  Search,
  Edit2,
  Trash2,
  ExternalLink,
  FileText,
  Users,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
  BookOpen,
  Link as LinkIcon,
  Award,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  getAllTestSessions,
  getTestSessionsForTeacher,
  getTestSessionsForStudent,
  createTestSession,
  updateTestSession,
  deleteTestSession,
  getStudentsForTestSession,
  getSubmissionsForTestSession,
  formatPKTDateLabel,
  formatTime12hPKT,
  getPKTTodayString,
  getSessionTimingState,
  isMissingTestSessionsTableError,
  type TestSession,
  type TestSessionInput,
  type TestSessionStatus,
  type TestSessionStudent,
} from '../../lib/testSessionService';
import { getAllTeachers, getAllTests, getTaxonomy } from '../../lib/db';
import { BOARDS, getGradesForBoard } from '../../lib/taxonomy';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';
import type { ClassOffering, Teacher, TestPaper, TestSubmission } from '../../types';

interface TestSessionsSectionProps {
  role: 'admin' | 'teacher' | 'student';
  currentUserId?: string | null;
  // Teacher context
  teacherEmail?: string | null;
  teacherOfferings?: ClassOffering[];
  // Student context
  studentClassId?: string | null;
  studentGrade?: string;
  studentBoardId?: string;
  studentStreamId?: string | null;
  studentStream?: string | null;
  onOpenLinkedTest?: (testId: string) => void;
}

const STATUS_BADGE: Record<TestSessionStatus, string> = {
  draft: 'bg-slate-100 text-slate-700 border-slate-200',
  published: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  closed: 'bg-rose-50 text-rose-700 border-rose-200',
};

const EMPTY_FORM: TestSessionInput = {
  title: '',
  board_id: 'fbise',
  class_id: null,
  grade: '9',
  stream_id: null,
  stream: '',
  subject: '',
  session_date: getPKTTodayString(),
  start_time: '16:00',
  end_time: '17:00',
  teacher_id: null,
  teacher_name: '',
  test_id: null,
  test_link: '',
  material_link: '',
  instructions: '',
  status: 'draft',
};

export const TestSessionsSection: React.FC<TestSessionsSectionProps> = ({
  role,
  currentUserId,
  teacherEmail,
  teacherOfferings,
  studentClassId,
  studentGrade = '10',
  studentBoardId = 'fbise',
  studentStreamId,
  studentStream,
  onOpenLinkedTest,
}) => {
  const [sessions, setSessions] = useState<TestSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [missingTable, setMissingTable] = useState(false);

  // Admin reference data
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [tests, setTests] = useState<TestPaper[]>([]);
  const [classes, setClasses] = useState<Array<{ id: string; grade: string; board_id?: string; board?: any }>>([]);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | TestSessionStatus>('all');
  const [boardFilter, setBoardFilter] = useState<string>('all');

  // Create / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<TestSession | null>(null);
  const [form, setForm] = useState<TestSessionInput>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<TestSession | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Roster / Submissions inspection modal
  const [inspectSession, setInspectSession] = useState<TestSession | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectStudents, setInspectStudents] = useState<TestSessionStudent[]>([]);
  const [inspectSubs, setInspectSubs] = useState<TestSubmission[]>([]);
  const [inspectTab, setInspectTab] = useState<'students' | 'submissions'>('students');
  const [inspectError, setInspectError] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setMissingTable(false);
    try {
      let data: TestSession[] = [];
      if (role === 'admin') {
        data = await getAllTestSessions();
      } else if (role === 'teacher') {
        data = await getTestSessionsForTeacher({
          teacherProfileId: currentUserId,
          teacherEmail,
          offerings: teacherOfferings,
        });
      } else {
        data = await getTestSessionsForStudent({
          classId: studentClassId,
          grade: studentGrade,
          boardId: studentBoardId,
          streamId: studentStreamId,
          stream: studentStream,
        });
      }
      setSessions(data);
    } catch (err: any) {
      console.error('[TestSessionsSection] load error:', err);
      if (isMissingTestSessionsTableError(err)) {
        setMissingTable(true);
        setErrorMsg(
          'The test_sessions table has not been created in Supabase yet. Run supabase/migrations/20261219120000_fix_schedule_links_test_sessions.sql in the Supabase SQL Editor.'
        );
      } else {
        setErrorMsg(err?.message || 'Could not load test sessions.');
      }
    } finally {
      setLoading(false);
    }
  }, [
    role,
    currentUserId,
    teacherEmail,
    teacherOfferings,
    studentClassId,
    studentGrade,
    studentBoardId,
    studentStreamId,
    studentStream,
  ]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  // Load admin metadata (teachers, tests, classes)
  useEffect(() => {
    if (role !== 'admin') return;
    Promise.all([
      getAllTeachers().catch(() => []),
      getAllTests().catch(() => []),
      getTaxonomy().catch(() => ({ classes: [] })),
    ]).then(([t, ts, tax]: any) => {
      setTeachers(t || []);
      setTests(ts || []);
      setClasses(tax?.classes || []);
    });
  }, [role]);

  useRealtimeTable({
    table: 'test_sessions',
    debounceMs: 800,
    onAny: () => {
      if (!missingTable) void loadSessions();
    },
  });

  const filteredSessions = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return sessions.filter((s) => {
      if (role !== 'student' && statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (role === 'admin' && boardFilter !== 'all' && s.board_id !== boardFilter) return false;
      if (q) {
        const hay = `${s.title} ${s.subject} ${s.grade} ${s.teacher_name || ''} ${s.instructions || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sessions, role, statusFilter, boardFilter, searchTerm]);

  const openCreateModal = () => {
    setEditingSession(null);
    setForm({ ...EMPTY_FORM, session_date: getPKTTodayString(), created_by: currentUserId || null });
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (session: TestSession) => {
    setEditingSession(session);
    setForm({
      title: session.title,
      board_id: session.board_id,
      class_id: session.class_id,
      grade: session.grade,
      stream_id: session.stream_id,
      stream: session.stream || '',
      subject: session.subject,
      session_date: session.session_date,
      start_time: session.start_time.slice(0, 5),
      end_time: session.end_time.slice(0, 5),
      teacher_id: session.teacher_id,
      teacher_name: session.teacher_name || '',
      test_id: session.test_id,
      test_link: session.test_link || '',
      material_link: session.material_link || '',
      instructions: session.instructions || '',
      status: session.status,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      if (editingSession) {
        await updateTestSession(editingSession.id, form, role === 'admin' ? 'admin' : 'teacher');
        toast.success('Test session updated.');
      } else {
        // Resolve matching class_id from taxonomy if not set
        let resolvedClassId = form.class_id || null;
        if (!resolvedClassId) {
          const matchedClass = classes.find((c: any) => {
            const gMatch = String(c.grade || '').replace(/\D+/g, '') === String(form.grade || '').replace(/\D+/g, '');
            const bName = String(c.board?.slug || c.board?.name || c.board_id || '').toLowerCase();
            return gMatch && bName.includes(form.board_id.toLowerCase());
          });
          if (matchedClass?.id) resolvedClassId = matchedClass.id;
        }
        await createTestSession({
          ...form,
          class_id: resolvedClassId,
          created_by: currentUserId || null,
        });
        toast.success('Test session created.');
      }
      setModalOpen(false);
      await loadSessions();
    } catch (err: any) {
      setFormError(err?.message || 'Failed to save test session.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteTestSession(deleteTarget.id);
      toast.success('Test session deleted.');
      setDeleteTarget(null);
      await loadSessions();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delete test session.');
    } finally {
      setDeleting(false);
    }
  };

  const handleInspect = async (session: TestSession) => {
    setInspectSession(session);
    setInspectTab('students');
    setInspectLoading(true);
    setInspectError(null);
    try {
      const [students, subs] = await Promise.all([
        getStudentsForTestSession(session),
        getSubmissionsForTestSession(session),
      ]);
      setInspectStudents(students);
      setInspectSubs(subs);
    } catch (err: any) {
      setInspectError(err?.message || 'Could not load session details.');
    } finally {
      setInspectLoading(false);
    }
  };

  const availableGrades = getGradesForBoard(form.board_id);

  return (
    <div className="space-y-5">
      {/* Header Banner — Light Violet Boardly Style */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-[#F7F5FF] border border-violet-200/90">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-violet-600 text-white shadow-xs">
              <Calendar className="w-4 h-4" />
            </span>
            <h2 className="text-base sm:text-lg font-extrabold text-[#1E1B2E] tracking-tight">
              Test Sessions
            </h2>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-violet-100 text-violet-700 border border-violet-200">
              Asia/Karachi (PKT)
            </span>
          </div>
          <p className="text-xs text-slate-600">
            {role === 'admin'
              ? 'Schedule, assign teachers, publish links & materials, and review class submissions.'
              : role === 'teacher'
              ? 'Manage your assigned test sessions, share links/materials, and review student submissions.'
              : 'Your published class test schedule, meeting/test links, and preparation materials.'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadSessions()}
            className="min-h-[42px] px-3 py-2 rounded-xl border border-violet-200 bg-white hover:bg-violet-50 text-violet-700 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          {role === 'admin' && (
            <button
              type="button"
              id="create-test-session-btn"
              onClick={openCreateModal}
              disabled={missingTable}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              <span>New Test Session</span>
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="p-3.5 rounded-2xl bg-white border border-violet-200/80 shadow-2xs flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search by title, subject, grade, or teacher..."
            className="w-full min-h-[42px] pl-9 pr-3 py-2 rounded-xl border border-violet-200 bg-[#F7F5FF]/50 text-xs sm:text-sm text-[#1E1B2E] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-500/25 focus:border-violet-500"
          />
        </div>

        {role !== 'student' && (
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {role === 'admin' && (
              <select
                value={boardFilter}
                onChange={(e) => setBoardFilter(e.target.value)}
                className="min-h-[42px] px-3 rounded-xl border border-violet-200 bg-white text-xs font-semibold text-[#1E1B2E] focus:outline-none focus:border-violet-500 cursor-pointer"
              >
                <option value="all">All Boards</option>
                {BOARDS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.shortName}
                  </option>
                ))}
              </select>
            )}

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="min-h-[42px] px-3 rounded-xl border border-violet-200 bg-white text-xs font-semibold text-[#1E1B2E] focus:outline-none focus:border-violet-500 cursor-pointer"
            >
              <option value="all">All Statuses</option>
              <option value="draft">Draft</option>
              <option value="published">Published</option>
              <option value="closed">Closed</option>
            </select>
          </div>
        )}
      </div>

      {/* Error State */}
      {errorMsg && (
        <div className="p-4 rounded-2xl border border-amber-300 bg-amber-50 text-amber-900 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs">
            <p className="font-bold">Unable to load test sessions</p>
            <p className="leading-relaxed">{errorMsg}</p>
          </div>
        </div>
      )}

      {/* Loading State */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-44 rounded-2xl bg-violet-50/70 border border-violet-100 animate-pulse" />
          ))}
        </div>
      ) : filteredSessions.length === 0 ? (
        <div className="p-10 rounded-2xl bg-white border border-dashed border-violet-200 text-center space-y-2.5">
          <BookOpen className="w-9 h-9 text-violet-400 mx-auto" />
          <h3 className="text-sm font-bold text-[#1E1B2E]">No test sessions found</h3>
          <p className="text-xs text-slate-600 max-w-md mx-auto">
            {role === 'admin'
              ? 'Create a new test session to schedule exams, assign teachers, and share test links with students.'
              : role === 'teacher'
              ? 'No test sessions are currently assigned to your classes.'
              : 'Your teachers have not published any test sessions for your class yet.'}
          </p>
          {role === 'admin' && !missingTable && (
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-2 min-h-[40px] px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Create First Session</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredSessions.map((session) => {
            const timing = getSessionTimingState(session);
            const boardLabel = BOARDS.find((b) => b.id === session.board_id)?.shortName || session.board_id.toUpperCase();

            return (
              <div
                key={session.id}
                className="bg-white rounded-2xl border border-violet-200/90 hover:border-violet-400 transition-all p-5 shadow-2xs flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  {/* Title & Status */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap mb-1">
                        <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-md bg-violet-50 text-violet-700 border border-violet-200">
                          {boardLabel} • Grade {session.grade}
                        </span>
                        {session.stream && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                            {session.stream}
                          </span>
                        )}
                        <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${STATUS_BADGE[session.status]}`}>
                          {session.status}
                        </span>
                      </div>
                      <h3 className="text-sm sm:text-base font-extrabold text-[#1E1B2E] leading-snug">
                        {session.title}
                      </h3>
                      <p className="text-xs font-semibold text-violet-700 mt-0.5">
                        {session.subject}
                        {session.teacher_name ? ` • ${session.teacher_name}` : ''}
                      </p>
                    </div>

                    {timing === 'live' && session.status === 'published' && (
                      <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                        Live Now
                      </span>
                    )}
                  </div>

                  {/* Date / Time in PKT */}
                  <div className="grid grid-cols-2 gap-2.5 p-3 rounded-xl bg-[#F7F5FF] border border-violet-100 text-xs">
                    <div className="flex items-center gap-2 text-[#1E1B2E] font-semibold">
                      <Calendar className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                      <span className="truncate">{formatPKTDateLabel(session.session_date)}</span>
                    </div>
                    <div className="flex items-center gap-2 text-[#1E1B2E] font-semibold">
                      <Clock className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                      <span className="truncate tabular-nums">
                        {formatTime12hPKT(session.start_time)} – {formatTime12hPKT(session.end_time)}
                      </span>
                    </div>
                  </div>

                  {/* Instructions */}
                  {session.instructions && (
                    <p className="text-xs text-slate-600 leading-relaxed line-clamp-3">
                      {session.instructions}
                    </p>
                  )}

                  {/* Links & Linked Test */}
                  <div className="flex flex-wrap gap-2">
                    {session.test_link && (
                      <a
                        href={session.test_link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Open Test Link</span>
                      </a>
                    )}
                    {session.material_link && (
                      <a
                        href={session.material_link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-50 hover:bg-violet-100 text-violet-800 border border-violet-200 text-xs font-bold transition-colors"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Materials</span>
                      </a>
                    )}
                    {session.test_id && role === 'student' && onOpenLinkedTest && (
                      <button
                        type="button"
                        onClick={() => onOpenLinkedTest(session.test_id!)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Open & Submit Test</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Role Actions */}
                {role !== 'student' && (
                  <div className="pt-3 border-t border-violet-100 flex items-center justify-between gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => void handleInspect(session)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F7F5FF] hover:bg-violet-100 text-violet-800 text-xs font-bold border border-violet-200 transition-colors cursor-pointer"
                    >
                      <Users className="w-3.5 h-3.5" />
                      <span>Students & Submissions</span>
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditModal(session)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-violet-50 text-[#1E1B2E] border border-violet-200 text-xs font-bold transition-colors cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5 text-violet-600" />
                        <span>{role === 'admin' ? 'Edit' : 'Update Links'}</span>
                      </button>
                      {role === 'admin' && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(session)}
                          className="inline-flex items-center justify-center p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 border border-rose-200 transition-colors cursor-pointer"
                          title="Delete session"
                          aria-label="Delete session"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-violet-200 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto">
            <div className="sticky top-0 bg-[#F7F5FF] border-b border-violet-200 px-5 py-4 flex items-center justify-between rounded-t-2xl">
              <div>
                <h3 className="text-base font-extrabold text-[#1E1B2E]">
                  {editingSession
                    ? role === 'admin'
                      ? 'Edit Test Session'
                      : 'Update Session Links & Instructions'
                    : 'Create Test Session'}
                </h3>
                <p className="text-xs text-slate-600">All dates and times use Asia/Karachi (PKT).</p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-violet-100 text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4 text-xs">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {role === 'admin' && (
                <>
                  <div>
                    <label className="block font-bold text-[#1E1B2E] mb-1">Session Title *</label>
                    <input
                      type="text"
                      required
                      value={form.title}
                      onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                      placeholder="e.g. Physics Chapter 4 Assessment Session"
                      className="w-full px-3 py-2.5 rounded-xl border border-violet-200 text-[#1E1B2E] focus:outline-none focus:ring-2 focus:ring-violet-500/25"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-bold text-[#1E1B2E] mb-1">Board *</label>
                      <select
                        value={form.board_id}
                        onChange={(e) => {
                          const bId = e.target.value;
                          const gList = getGradesForBoard(bId);
                          setForm((f) => ({
                            ...f,
                            board_id: bId,
                            grade: gList[0]?.grade || f.grade,
                            class_id: null,
                          }));
                        }}
                        className="w-full px-3 py-2.5 rounded-xl border border-violet-200 bg-white text-[#1E1B2E] focus:outline-none focus:ring-2 focus:ring-violet-500/25"
                      >
                        {BOARDS.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.shortName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-[#1E1B2E] mb-1">Grade / Class *</label>
                      <select
                        value={form.grade}
                        onChange={(e) => setForm((f) => ({ ...f, grade: e.target.value, class_id: null }))}
                        className="w-full px-3 py-2.5 rounded-xl border border-violet-200 bg-white text-[#1E1B2E] focus:outline-none focus:ring-2 focus:ring-violet-500/25"
                      >
                        {availableGrades.length > 0 ? (
                          availableGrades.map((g) => (
                            <option key={g.grade} value={g.grade}>
                              {g.grade}
                            </option>
                          ))
                        ) : (
                          ['9', '10', '11', '12'].map((g) => (
                            <option key={g} value={g}>
                              Grade {g}
                            </option>
                          ))
                        )}
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-[#1E1B2E] mb-1">Stream (Optional)</label>
                      <input
                        type="text"
                        value={form.stream || ''}
                        onChange={(e) => setForm((f) => ({ ...f, stream: e.target.value }))}
                        placeholder="e.g. Pre-Medical"
                        className="w-full px-3 py-2.5 rounded-xl border border-violet-200 text-[#1E1B2E] focus:outline-none focus:ring-2 focus:ring-violet-500/25"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-[#1E1B2E] mb-1">Subject *</label>
                      <input
                        type="text"
                        required
                        value={form.subject}
                        onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))}
                        placeholder="e.g. Physics"
                        className="w-full px-3 py-2.5 rounded-xl border border-violet-200 text-[#1E1B2E] focus:outline-none focus:ring-2 focus:ring-violet-500/25"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-[#1E1B2E] mb-1">Assigned Teacher</label>
                      <select
                        value={form.teacher_id || ''}
                        onChange={(e) => {
                          const tId = e.target.value || null;
                          const matched = teachers.find((t) => t.id === tId);
                          setForm((f) => ({
                            ...f,
                            teacher_id: tId,
                            teacher_name: matched?.full_name || '',
                          }));
                        }}
                        className="w-full px-3 py-2.5 rounded-xl border border-violet-200 bg-white text-[#1E1B2E] focus:outline-none focus:ring-2 focus:ring-violet-500/25"
                      >
                        <option value="">Unassigned</option>
                        {teachers.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.full_name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-bold text-[#1E1B2E] mb-1">Date (PKT) *</label>
                      <input
                        type="date"
                        required
                        value={form.session_date}
                        onChange={(e) => setForm((f) => ({ ...f, session_date: e.target.value }))}
                        className="w-full px-3 py-2.5 rounded-xl border border-violet-200 text-[#1E1B2E] focus:outline-none focus:ring-2 focus:ring-violet-500/25"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-[#1E1B2E] mb-1">Start Time (PKT) *</label>
                      <input
                        type="time"
                        required
                        value={form.start_time}
                        onChange={(e) => setForm((f) => ({ ...f, start_time: e.target.value }))}
                        className="w-full px-3 py-2.5 rounded-xl border border-violet-200 text-[#1E1B2E] focus:outline-none focus:ring-2 focus:ring-violet-500/25"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-[#1E1B2E] mb-1">End Time (PKT) *</label>
                      <input
                        type="time"
                        required
                        value={form.end_time}
                        onChange={(e) => setForm((f) => ({ ...f, end_time: e.target.value }))}
                        className="w-full px-3 py-2.5 rounded-xl border border-violet-200 text-[#1E1B2E] focus:outline-none focus:ring-2 focus:ring-violet-500/25"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-bold text-[#1E1B2E] mb-1">Link Existing Test Paper (Optional)</label>
                    <select
                      value={form.test_id || ''}
                      onChange={(e) => setForm((f) => ({ ...f, test_id: e.target.value || null }))}
                      className="w-full px-3 py-2.5 rounded-xl border border-violet-200 bg-white text-[#1E1B2E] focus:outline-none focus:ring-2 focus:ring-violet-500/25"
                    >
                      <option value="">None (external link or announcement only)</option>
                      {tests.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title} — {t.subject} (Gr. {t.grade})
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#1E1B2E] mb-1 flex items-center gap-1">
                    <LinkIcon className="w-3.5 h-3.5 text-violet-600" />
                    <span>Test / Meeting Link</span>
                  </label>
                  <input
                    type="url"
                    value={form.test_link || ''}
                    onChange={(e) => setForm((f) => ({ ...f, test_link: e.target.value }))}
                    placeholder="https://..."
                    className="w-full px-3 py-2.5 rounded-xl border border-violet-200 text-[#1E1B2E] focus:outline-none focus:ring-2 focus:ring-violet-500/25"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#1E1B2E] mb-1 flex items-center gap-1">
                    <FileText className="w-3.5 h-3.5 text-violet-600" />
                    <span>Material / Syllabus Link</span>
                  </label>
                  <input
                    type="url"
                    value={form.material_link || ''}
                    onChange={(e) => setForm((f) => ({ ...f, material_link: e.target.value }))}
                    placeholder="https://..."
                    className="w-full px-3 py-2.5 rounded-xl border border-violet-200 text-[#1E1B2E] focus:outline-none focus:ring-2 focus:ring-violet-500/25"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-[#1E1B2E] mb-1">Instructions for Students</label>
                <textarea
                  rows={3}
                  value={form.instructions || ''}
                  onChange={(e) => setForm((f) => ({ ...f, instructions: e.target.value }))}
                  placeholder="Include syllabus, submission rules, and camera/joining instructions..."
                  className="w-full px-3 py-2.5 rounded-xl border border-violet-200 text-[#1E1B2E] focus:outline-none focus:ring-2 focus:ring-violet-500/25"
                />
              </div>

              <div>
                <label className="block font-bold text-[#1E1B2E] mb-1">Session Status</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as TestSessionStatus }))}
                  className="w-full px-3 py-2.5 rounded-xl border border-violet-200 bg-white text-[#1E1B2E] focus:outline-none focus:ring-2 focus:ring-violet-500/25"
                >
                  <option value="draft">Draft (Hidden from students)</option>
                  <option value="published">Published (Visible to assigned class)</option>
                  <option value="closed">Closed (Session completed)</option>
                </select>
              </div>

              <div className="pt-3 border-t border-violet-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-60"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{editingSession ? 'Save Changes' : 'Create Session'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirm Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-violet-200 rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-base font-extrabold text-[#1E1B2E]">Delete Test Session?</h3>
            <p className="text-xs text-slate-600">
              This removes <strong className="text-[#1E1B2E]">{deleteTarget.title}</strong> from the schedule. Existing student test submissions are never deleted.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleting}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Delete Session</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Class Students & Submissions Inspector Modal */}
      {inspectSession && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-violet-200 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[88vh] flex flex-col">
            <div className="px-5 py-4 bg-[#F7F5FF] border-b border-violet-200 rounded-t-2xl flex items-center justify-between">
              <div>
                <h3 className="text-base font-extrabold text-[#1E1B2E]">{inspectSession.title}</h3>
                <p className="text-xs text-slate-600">
                  Grade {inspectSession.grade} • {inspectSession.subject} • {formatPKTDateLabel(inspectSession.session_date)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectSession(null)}
                className="p-1.5 rounded-lg hover:bg-violet-100 text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pt-3 flex items-center gap-2 border-b border-violet-100">
              <button
                type="button"
                onClick={() => setInspectTab('students')}
                className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                  inspectTab === 'students'
                    ? 'border-violet-600 text-violet-700'
                    : 'border-transparent text-slate-500 hover:text-[#1E1B2E]'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>Students ({inspectStudents.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setInspectTab('submissions')}
                className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                  inspectTab === 'submissions'
                    ? 'border-violet-600 text-violet-700'
                    : 'border-transparent text-slate-500 hover:text-[#1E1B2E]'
                }`}
              >
                <Award className="w-3.5 h-3.5" />
                <span>Submissions ({inspectSubs.length})</span>
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 text-xs">
              {inspectLoading ? (
                <div className="py-12 flex items-center justify-center gap-2 text-violet-700 font-semibold">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading class data...</span>
                </div>
              ) : inspectError ? (
                <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">{inspectError}</div>
              ) : inspectTab === 'students' ? (
                inspectStudents.length === 0 ? (
                  <p className="text-center text-slate-500 py-8">No students found for this class.</p>
                ) : (
                  <div className="divide-y divide-violet-100">
                    {inspectStudents.map((st) => (
                      <div key={st.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <p className="font-bold text-[#1E1B2E]">{st.full_name}</p>
                          <p className="text-[11px] text-slate-500">{st.email}</p>
                        </div>
                        {st.stream && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-violet-50 text-violet-700 border border-violet-200">
                            {st.stream}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )
              ) : !inspectSession.test_id ? (
                <p className="text-center text-slate-500 py-8">
                  No test paper is linked to this session yet. Edit the session to link a test paper and track submissions here.
                </p>
              ) : inspectSubs.length === 0 ? (
                <p className="text-center text-slate-500 py-8">No submissions recorded yet for the linked test.</p>
              ) : (
                <div className="divide-y divide-violet-100">
                  {inspectSubs.map((sub: any) => (
                    <div key={sub.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div>
                        <p className="font-bold text-[#1E1B2E]">{sub.student?.full_name || 'Student'}</p>
                        <p className="text-[11px] text-slate-500">
                          {sub.submitted_at ? new Date(sub.submitted_at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' }) : ''}
                        </p>
                      </div>
                      <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-violet-50 text-violet-700 border border-violet-200">
                        {sub.status === 'graded' && sub.marks_obtained !== null
                          ? `${sub.marks_obtained}/${sub.max_marks}`
                          : sub.status || 'Submitted'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default TestSessionsSection;
