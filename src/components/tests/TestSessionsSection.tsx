import { isImportedExamOpen } from '../../lib/importedExamWindow';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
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
  Copy,
  Radio,
  Filter,
  LayoutGrid,
  Table2,
  Eye,
  Lock,
  Send,
  Globe,
  RotateCcw,
} from 'lucide-react';
import { toast } from 'sonner';
import PortalModal from '../common/PortalModal';
import {
  getAllTestSessions,
  getTestSessionsForTeacher,
  getTestSessionsForStudent,
  createTestSession,
  duplicateTestSession,
  updateTestSession,
  deleteTestSession,
  getStudentsForTestSession,
  getSubmissionsForTestSession,
  getStudentSubmissionStatusMap,
  formatPKTDateLabel,
  formatTime12hPKT,
  formatGradeDisplay,
  computeDurationMinutes,
  getPKTTodayString,
  getSessionLifecycleGroup,
  normalizeGradeKey,
  isValidOptionalUrl,
  isMissingTestSessionsTableError,
  type TestSession,
  type TestSessionInput,
  type TestSessionStatus,
  type TestSessionVisibility,
  type TestSessionStudent,
  type SessionLifecycleGroup,
} from '../../lib/testSessionService';
import { getAllTeachers, getAllTests, getTaxonomy, getTeacherAssignedScope } from '../../lib/db';
import {
  FBISE_PHASE_CHIP_STYLE,
  FBISE_PHASE_LABELS,
  formatRelativeCountdownPKT,
  formatScheduleDateChip,
  formatScheduleTimeRangePKT,
  getNormalizedEntryPhase,
  listFbiseEntriesForStudent,
  listFbiseEntriesForTeacher,
  listPublishedFbiseEntries,
  normalizeFbiseGrade,
  normalizeStream,
  resolveStudentNormalizedStream,
  type FbisePhase,
  type FbiseScheduleEntry,
} from '../../lib/fbiseScheduleImportService';
import { BOARDS, getGradesForBoard } from '../../lib/taxonomy';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';
import type { ClassOffering, Teacher, TestPaper, TestSubmission } from '../../types';

interface TestSessionsSectionProps {
  role: 'admin' | 'teacher' | 'student';
  currentUserId?: string | null;
  teacherEmail?: string | null;
  teacherOfferings?: ClassOffering[];
  studentClassId?: string | null;
  studentGrade?: string;
  studentBoardId?: string;
  studentStreamId?: string | null;
  studentStream?: string | null;
  studentSubjects?: string[] | null;
  onOpenLinkedTest?: (testId: string) => void;
}

const STATUS_BADGE: Record<TestSessionStatus, string> = {
  draft: 'bg-slate-100 text-slate-700 border-slate-200',
  published: 'bg-violet-50 text-violet-700 border-violet-200',
  live: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  closed: 'bg-rose-50 text-rose-700 border-rose-200',
};

const VISIBILITY_LABEL: Record<TestSessionVisibility, string> = {
  class_only: 'Assigned Class',
  board_grade: 'Board & Grade',
  all_students: 'All Students',
};

const GROUP_META: Record<SessionLifecycleGroup, { title: string; subtitle: string; badge: string }> = {
  live: {
    title: 'Live Now',
    subtitle: 'Sessions currently open or marked live (Asia/Karachi PKT)',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  upcoming: {
    title: 'Upcoming Sessions',
    subtitle: 'Scheduled test sessions coming up in PKT',
    badge: 'bg-violet-50 text-violet-700 border-violet-200',
  },
  draft: {
    title: 'Drafts',
    subtitle: 'Not yet visible to students',
    badge: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  completed: {
    title: 'Completed & Closed',
    subtitle: 'Past or closed test sessions and results',
    badge: 'bg-slate-100 text-slate-600 border-slate-200',
  },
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
  duration_minutes: 60,
  teacher_id: null,
  teacher_name: '',
  test_id: null,
  test_link: '',
  material_link: '',
  instructions: '',
  visibility: 'class_only',
  status: 'draft',
};

function boardLabel(boardId: string): string {
  const found = BOARDS.find((b) => b.id.toLowerCase() === (boardId || '').toLowerCase());
  return found ? found.shortName : (boardId || 'FBISE').toUpperCase();
}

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
  studentSubjects,
  onOpenLinkedTest,
}) => {
  const [sessions, setSessions] = useState<TestSession[]>([]);
  const [studentSubsMap, setStudentSubsMap] = useState<Map<string, TestSubmission>>(new Map());
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [missingTable, setMissingTable] = useState(false);

  // Admin reference data
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [tests, setTests] = useState<TestPaper[]>([]);
  const [classes, setClasses] = useState<Array<{ id: string; grade: string; board_id?: string; board?: any }>>([]);

  // Toolbar & Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [boardFilter, setBoardFilter] = useState<string>('all');
  const [gradeFilter, setGradeFilter] = useState<string>('all');
  const [streamFilter, setStreamFilter] = useState<string>('all');
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [teacherFilter, setTeacherFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | TestSessionStatus>('all');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');

  // Create / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<TestSession | null>(null);
  const [form, setForm] = useState<TestSessionInput>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Confirm Dialogs (Delete / Close)
  const [confirmAction, setConfirmAction] = useState<{
    type: 'delete' | 'close';
    session: TestSession;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Session Detail Drawer / Modal
  const [detailSession, setDetailSession] = useState<TestSession | null>(null);
  const [detailTab, setDetailTab] = useState<'overview' | 'students' | 'submissions'>('overview');
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailStudents, setDetailStudents] = useState<TestSessionStudent[]>([]);
  const [detailSubs, setDetailSubs] = useState<TestSubmission[]>([]);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [scheduleNeedsSetupIds, setScheduleNeedsSetupIds] = useState<Set<string>>(new Set());
  const [schedulePhaseMap, setSchedulePhaseMap] = useState<
    Map<string, { phase: FbisePhase; phaseLabel: string }>
  >(new Map());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const loadVersion=useRef(0);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), role==='student'?5000:60000);
    return () => window.clearInterval(id);
  }, [role]);

  const isScheduleRow = (session: TestSession) => session.id.startsWith('schedule:');

  const mapScheduleEntryToSession = (entry: FbiseScheduleEntry): TestSession => {
    const showResources = role !== 'student' || isImportedExamOpen(entry);
    const rawStatus = String(entry.status || 'published').trim().toLowerCase();
    const status: TestSessionStatus =
      rawStatus === 'live'
        ? 'live'
        : rawStatus === 'closed'
        ? 'closed'
        : rawStatus === 'draft'
        ? 'draft'
        : 'published';
    const startTime = (entry.start_time || '').slice(0, 5);
    const endTime = (entry.end_time || '').slice(0, 5);
    const normalizedPhase = getNormalizedEntryPhase(entry);
    const phaseLabel = entry.phase_label || FBISE_PHASE_LABELS[normalizedPhase] || 'Scheduled';
    return {
      id: `schedule:${entry.id}`,
      title: entry.subject || 'Scheduled Test',
      board_id: entry.board_id || 'fbise',
      class_id: null,
      grade: entry.grade || '9',
      stream_id: null,
      stream: entry.stream || null,
      subject: entry.subject || 'Subject',
      session_date: String(entry.test_date || getPKTTodayString()).slice(0, 10),
      start_time: startTime ? `${startTime}:00` : '',
      end_time: endTime ? `${endTime}:00` : '',
      duration_minutes: entry.duration_minutes ?? computeDurationMinutes(startTime, endTime),
      teacher_id: entry.teacher_id || null,
      teacher_name: entry.teacher_name || null,
      test_id: showResources ? entry.linked_test_id || null : null,
      test_link: showResources ? entry.test_url || null : null,
      material_link: showResources ? entry.material_url || null : null,
      instructions: [...new Set([entry.syllabus, showResources?entry.instructions:null].filter(Boolean))].join('\n') || null,
      visibility: 'board_grade',
      status,
      created_by: entry.created_by || null,
      created_at: entry.created_at,
      updated_at: entry.updated_at,
      imported_access: {status:entry.status,setup_status:entry.setup_status,test_date:entry.test_date,session_date:entry.session_date,start_time:entry.start_time,end_time:entry.end_time,starts_at:entry.starts_at,ends_at:entry.ends_at},
    };
  };

  const buildSchedulePhaseMap = (entries: FbiseScheduleEntry[]) => {
    const map = new Map<string, { phase: FbisePhase; phaseLabel: string }>();
    entries.forEach((entry) => {
      const phase = getNormalizedEntryPhase(entry);
      const phaseLabel = entry.phase_label || FBISE_PHASE_LABELS[phase] || 'Scheduled';
      map.set(`schedule:${entry.id}`, { phase, phaseLabel });
    });
    return map;
  };

  const loadSessions = useCallback(async (quiet=false) => {
    const version=++loadVersion.current;
    if(!quiet)setLoading(true);
    try {
      if (role === 'admin') {
        const [data, publishedSchedule] = await Promise.all([
          getAllTestSessions(),
          listPublishedFbiseEntries(),
        ]);
        if(version!==loadVersion.current)return;
        setErrorMsg(null);setMissingTable(false);
        const needsSetup = new Set<string>();
        const mappedSchedule = publishedSchedule.map((entry) => {
          const hasTeacher = Boolean(
            entry.teacher_id || entry.teacher_user_id || String(entry.teacher_name || '').trim()
          );
          const mapped = mapScheduleEntryToSession(entry);
          if (!hasTeacher && mapped.status !== 'closed') {
            needsSetup.add(mapped.id);
          }
          return mapped;
        });
        setScheduleNeedsSetupIds(needsSetup);
        setSchedulePhaseMap(buildSchedulePhaseMap(publishedSchedule));
        setSessions([...data, ...mappedSchedule]);
      } else if (role === 'teacher') {
        const [data, scope] = await Promise.all([
          getTestSessionsForTeacher({
            teacherProfileId: currentUserId,
            teacherEmail,
            offerings: teacherOfferings,
          }),
          getTeacherAssignedScope(currentUserId || undefined, teacherEmail || undefined).catch(() => null),
        ]);
        const gradeSet = new Set<string>();
        const streamSet = new Set<string>();
        const subjectSet = new Set<string>();
        (teacherOfferings || []).forEach((o: any) => {
          const g = normalizeFbiseGrade(o.grade || o.class?.grade || o.class_name || '');
          if (g) gradeSet.add(g);
          const st = String(
            o.stream_name || o.stream?.name || (typeof o.stream === 'string' ? o.stream : '')
          ).trim();
          if (st) streamSet.add(st);
          const s = String(
            o.subject_name || o.subject?.name || (typeof o.subject === 'string' ? o.subject : '')
          ).trim();
          if (s) subjectSet.add(s);
        });
        if (scope) {
          ((scope as any).grades || []).forEach((g: string) => {
            const ng = normalizeFbiseGrade(g);
            if (ng) gradeSet.add(ng);
          });
          ((scope as any).streams || []).forEach((st: string) => {
            if (String(st || '').trim()) streamSet.add(String(st).trim());
          });
          ((scope as any).subjects || []).forEach((s: string) => {
            if (String(s || '').trim()) subjectSet.add(String(s).trim());
          });
        }
        const scheduleRows = await listFbiseEntriesForTeacher(
          currentUserId || '',
          currentUserId || null,
          {
            grades: Array.from(gradeSet),
            streams: Array.from(streamSet),
            subjects: Array.from(subjectSet),
          }
        );
        if(version!==loadVersion.current)return;
        setErrorMsg(null);setMissingTable(false);
        setScheduleNeedsSetupIds(new Set());
        setSchedulePhaseMap(buildSchedulePhaseMap(scheduleRows));
        setSessions([...data, ...scheduleRows.map(mapScheduleEntryToSession)]);
      } else {
        const effectiveStudentStream = resolveStudentNormalizedStream(studentStream, studentSubjects);
        const [data, scheduleRows, subMap] = await Promise.all([
          getTestSessionsForStudent({
            classId: studentClassId,
            grade: studentGrade,
            boardId: studentBoardId,
            streamId: studentStreamId,
            stream: effectiveStudentStream,
            subjects: studentSubjects,
          }),
          listFbiseEntriesForStudent({
            boardId: studentBoardId,
            grade: studentGrade,
            stream: effectiveStudentStream,
            subjects: studentSubjects,
          }),
          currentUserId ? getStudentSubmissionStatusMap(currentUserId) : Promise.resolve(new Map()),
        ]);
        if(version!==loadVersion.current)return;
        setErrorMsg(null);setMissingTable(false);
        setScheduleNeedsSetupIds(new Set());
        setSchedulePhaseMap(buildSchedulePhaseMap(scheduleRows));
        setSessions([...data, ...scheduleRows.map(mapScheduleEntryToSession)]);
        setStudentSubsMap(subMap);
      }
    } catch (err: any) {
      if(version!==loadVersion.current)return;
      console.error('[TestSessionsSection] load error:', err);
      if (isMissingTestSessionsTableError(err)) {
        setMissingTable(true);
        setErrorMsg(
          'The test_sessions table has not been aligned in Supabase yet. Run supabase/migrations/20261219160000_align_live_schema_complete.sql in the Supabase SQL Editor.'
        );
      } else {
        setErrorMsg(err?.message || 'Could not load test sessions.');
      }
    } finally {
      if(version===loadVersion.current)setLoading(false);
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
    studentSubjects,
  ]);

  useEffect(()=>{setSessions([]);setStudentSubsMap(new Map());setDetailSession(null);},[role,currentUserId]);
  useEffect(() => {
    void loadSessions();
    const visible=()=>{if(role==='student'&&document.visibilityState==='visible')void loadSessions(true);};
    const timer=role==='student'?window.setInterval(visible,30000):null;
    document.addEventListener('visibilitychange',visible);
    return()=>{loadVersion.current++;if(timer!==null)clearInterval(timer);document.removeEventListener('visibilitychange',visible);};
  }, [loadSessions,role]);

  // Load reference data for Admin & Teacher (teacher uses tests dropdown to attach papers)
  useEffect(() => {
    if (role === 'student') return;
    if (role === 'admin') {
      Promise.all([
        getAllTeachers().catch(() => []),
        getAllTests().catch(() => []),
        getTaxonomy().catch(() => ({ classes: [] })),
      ]).then(([t, ts, tax]: any) => {
        setTeachers(t || []);
        setTests(ts || []);
        setClasses(tax?.classes || []);
      });
    } else if (role === 'teacher') {
      getAllTests()
        .then((ts) => setTests(ts || []))
        .catch(() => {});
    }
  }, [role]);

  useRealtimeTable({
    table: 'test_sessions',
    debounceMs: 800,
    onAny: () => {
      if (!missingTable) void loadSessions();
    },
  });

  // Dynamic filter option lists from loaded sessions
  const filterOptions = useMemo(() => {
    const grades = new Set<string>();
    const streams = new Set<string>();
    const subjects = new Set<string>();
    const teacherNames = new Set<string>();
    sessions.forEach((s) => {
      if (s.grade) grades.add(normalizeGradeKey(s.grade) || s.grade);
      if (s.stream) streams.add(s.stream);
      if (s.subject) subjects.add(s.subject);
      if (s.teacher_name) teacherNames.add(s.teacher_name);
    });
    return {
      grades: Array.from(grades).sort(),
      streams: Array.from(streams).sort(),
      subjects: Array.from(subjects).sort(),
      teachers: Array.from(teacherNames).sort(),
    };
  }, [sessions]);

  const filteredSessions = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return sessions.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (boardFilter !== 'all' && s.board_id.toLowerCase() !== boardFilter.toLowerCase()) return false;
      if (gradeFilter !== 'all' && normalizeGradeKey(s.grade) !== normalizeGradeKey(gradeFilter)) return false;
      if (streamFilter !== 'all' && normalizeStream(s.stream) !== normalizeStream(streamFilter)) return false;
      if (subjectFilter !== 'all' && s.subject.toLowerCase() !== subjectFilter.toLowerCase()) return false;
      if (teacherFilter !== 'all' && (s.teacher_name || '').toLowerCase() !== teacherFilter.toLowerCase()) return false;
      if (dateFilter && s.session_date !== dateFilter) return false;
      if (q) {
        const hay = `${s.title} ${s.subject} ${s.grade} ${s.board_id} ${s.stream || ''} ${s.teacher_name || ''} ${s.instructions || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    sessions,
    statusFilter,
    boardFilter,
    gradeFilter,
    streamFilter,
    subjectFilter,
    teacherFilter,
    dateFilter,
    searchTerm,
  ]);

  const groupedSessions = useMemo(() => {
    const groups: Record<SessionLifecycleGroup, TestSession[]> = {
      live: [],
      upcoming: [],
      draft: [],
      completed: [],
    };
    filteredSessions.forEach((s) => {
      groups[getSessionLifecycleGroup(s)].push(s);
    });
    return groups;
  }, [filteredSessions]);

  const stats = useMemo(() => {
    let live = 0;
    let upcoming = 0;
    let completed = 0;
    let draft = 0;
    let submitted = 0;
    void nowMs;
    sessions.forEach((s) => {
      const g = getSessionLifecycleGroup(s);
      if (g === 'live') live++;
      else if (g === 'upcoming') upcoming++;
      else if (g === 'draft') draft++;
      else completed++;
      if (role === 'student' && s.test_id && studentSubsMap.has(s.test_id)) submitted++;
    });
    return { live, upcoming, completed, draft, submitted };
  }, [sessions, role, studentSubsMap, nowMs]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (boardFilter !== 'all') count++;
    if (gradeFilter !== 'all') count++;
    if (streamFilter !== 'all') count++;
    if (subjectFilter !== 'all') count++;
    if (teacherFilter !== 'all') count++;
    if (statusFilter !== 'all') count++;
    if (dateFilter) count++;
    return count;
  }, [boardFilter, gradeFilter, streamFilter, subjectFilter, teacherFilter, statusFilter, dateFilter]);

  const resetFilters = () => {
    setSearchTerm('');
    setBoardFilter('all');
    setGradeFilter('all');
    setStreamFilter('all');
    setSubjectFilter('all');
    setTeacherFilter('all');
    setStatusFilter('all');
    setDateFilter('');
  };

  // Modal openers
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
      duration_minutes: session.duration_minutes || computeDurationMinutes(session.start_time, session.end_time),
      teacher_id: session.teacher_id,
      teacher_name: session.teacher_name || '',
      test_id: session.test_id,
      test_link: session.test_link || '',
      material_link: session.material_link || '',
      instructions: session.instructions || '',
      visibility: session.visibility || 'class_only',
      status: session.status,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (role === 'admin') {
      if (!form.title.trim()) return setFormError('Please enter a session title.');
      if (!form.subject.trim()) return setFormError('Please enter a subject.');
      if (!form.grade.trim()) return setFormError('Please select a class / grade.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(form.session_date)) return setFormError('Please select a valid date.');
      if (form.start_time.slice(0, 5) >= form.end_time.slice(0, 5)) {
        return setFormError('End time must be after start time (PKT).');
      }
    }
    if (!isValidOptionalUrl(form.test_link)) {
      return setFormError('Test link must be a valid http(s) URL (e.g. https://forms.gle/...).');
    }
    if (!isValidOptionalUrl(form.material_link)) {
      return setFormError('Material link must be a valid http(s) URL.');
    }

    setSaving(true);
    try {
      if (editingSession) {
        const updated = await updateTestSession(
          editingSession.id,
          role === 'teacher'
            ? {
                test_id: form.test_id || null,
                test_link: form.test_link,
                material_link: form.material_link,
                instructions: form.instructions,
                status: form.status,
              }
            : {
                ...form,
                duration_minutes: computeDurationMinutes(form.start_time, form.end_time),
              },
          role === 'admin' ? 'admin' : 'teacher'
        );
        setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        if (detailSession?.id === updated.id) setDetailSession(updated);
        toast.success('Test session updated.');
      } else {
        const matchedClass = classes.find((c) => {
          const cb = String(c.board_id || c.board?.slug || '').toLowerCase();
          return (
            normalizeGradeKey(c.grade) === normalizeGradeKey(form.grade) &&
            (!cb || cb.includes(form.board_id.toLowerCase()))
          );
        });
        const created = await createTestSession({
          ...form,
          class_id: form.class_id || matchedClass?.id || null,
          duration_minutes: computeDurationMinutes(form.start_time, form.end_time),
          created_by: currentUserId || null,
        });
        setSessions((prev) => [created, ...prev]);
        toast.success('Test session created.');
      }
      setModalOpen(false);
    } catch (err: any) {
      const msg = err?.message || 'Failed to save test session.';
      setFormError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async (session: TestSession) => {
    try {
      const copy = await duplicateTestSession(session, currentUserId);
      setSessions((prev) => [copy, ...prev]);
      toast.success(`Duplicated as "${copy.title}" (Draft).`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to duplicate session.');
    }
  };

  const handleQuickStatusChange = async (session: TestSession, status: TestSessionStatus) => {
    if (status === 'closed') {
      setConfirmAction({ type: 'close', session });
      return;
    }
    try {
      const updated = await updateTestSession(session.id, { status }, role === 'admin' ? 'admin' : 'teacher');
      setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      if (detailSession?.id === updated.id) setDetailSession(updated);
      toast.success(`Session marked ${status}.`);
    } catch (err: any) {
      toast.error(err?.message || 'Could not update session status.');
    }
  };

  const executeConfirmedAction = async () => {
    if (!confirmAction) return;
    setConfirmBusy(true);
    try {
      if (confirmAction.type === 'delete') {
        await deleteTestSession(confirmAction.session.id);
        setSessions((prev) => prev.filter((s) => s.id !== confirmAction.session.id));
        if (detailSession?.id === confirmAction.session.id) setDetailSession(null);
        toast.success(`Deleted "${confirmAction.session.title}".`);
      } else {
        const updated = await updateTestSession(
          confirmAction.session.id,
          { status: 'closed' },
          role === 'admin' ? 'admin' : 'teacher'
        );
        setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        if (detailSession?.id === updated.id) setDetailSession(updated);
        toast.success(`Closed "${updated.title}".`);
      }
      setConfirmAction(null);
    } catch (err: any) {
      toast.error(err?.message || 'Action failed.');
    } finally {
      setConfirmBusy(false);
    }
  };

  const openDetail = async (session: TestSession, initialTab: 'overview' | 'students' | 'submissions' = 'overview') => {
    setDetailSession(session);
    setDetailTab(initialTab);
    setDetailStudents([]);
    setDetailSubs([]);
    setDetailError(null);
    if (role === 'student' || isScheduleRow(session)) return;

    setDetailLoading(true);
    try {
      const [students, subs] = await Promise.all([
        getStudentsForTestSession(session),
        getSubmissionsForTestSession(session),
      ]);
      setDetailStudents(students);
      setDetailSubs(subs);
    } catch (err: any) {
      setDetailError(err?.message || 'Could not load roster or submissions.');
    } finally {
      setDetailLoading(false);
    }
  };

  const availableGrades = getGradesForBoard(form.board_id || 'fbise');
  const computedDuration = computeDurationMinutes(form.start_time, form.end_time);
  const groupOrder: SessionLifecycleGroup[] = role === 'student' ? ['live', 'upcoming', 'completed'] : ['live', 'upcoming', 'draft', 'completed'];

  const resourceAllowed = (session:TestSession,now=Date.now()) => role!=='student' || !isScheduleRow(session) || (!errorMsg&&isImportedExamOpen(session.imported_access,now));
  const renderSessionCard = (session: TestSession) => {
    const canOpenResources=resourceAllowed(session,nowMs);
    const group = getSessionLifecycleGroup(session);
    const sub = role === 'student' && session.test_id ? studentSubsMap.get(session.test_id) : undefined;
    const duration = session.duration_minutes || computeDurationMinutes(session.start_time, session.end_time);
    const phaseMeta = schedulePhaseMap.get(session.id);
    const phaseStyle = phaseMeta
      ? FBISE_PHASE_CHIP_STYLE[phaseMeta.phase] || FBISE_PHASE_CHIP_STYLE.custom
      : '';
    const countdown = formatRelativeCountdownPKT(
      {
        test_date: session.session_date,
        start_time: session.start_time,
        end_time: session.end_time,
        status: session.status,
      },
      nowMs
    );

    return (
      <article
        key={session.id}
        className="rounded-2xl bg-white border border-[#E4DDF8] hover:border-[#C4B5FD] p-4 shadow-[0_2px_10px_rgba(124,58,237,0.05)] hover:shadow-[0_8px_22px_rgba(124,58,237,0.09)] transition-all flex flex-col justify-between gap-3.5"
      >
        <div className="space-y-2.5">
          {/* Top Badges */}
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border inline-flex items-center gap-1 ${STATUS_BADGE[session.status]}`}>
                {group === 'live' && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />}
                {session.status}
              </span>
              {role === 'admin' && scheduleNeedsSetupIds.has(session.id) && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                  Needs setup
                </span>
              )}
              {phaseMeta && (
                <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${phaseStyle}`}>
                  {phaseMeta.phaseLabel}
                </span>
              )}
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#EDE9FE] text-[#6D28D9]">
                {boardLabel(session.board_id)} · {formatGradeDisplay(session.grade)}
              </span>
              {session.stream && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#F7F5FF] text-[#4C4766] border border-[#E4DDF8]">
                  {session.stream}
                </span>
              )}
              {role !== 'student' && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white text-[#6B6584] border border-[#E4DDF8] inline-flex items-center gap-1">
                  <Globe size={10} />
                  {isScheduleRow(session) ? 'Schedule' : VISIBILITY_LABEL[session.visibility || 'class_only']}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <span
                className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border ${
                  group === 'live'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : group === 'upcoming'
                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200'
                }`}
              >
                {countdown}
              </span>
              {role === 'student' && sub && (
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 border ${
                  sub.status === 'graded'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-violet-50 text-violet-700 border-violet-200'
                }`}>
                  {sub.status === 'graded'
                    ? `Graded${sub.marks_obtained !== null ? ` · ${sub.marks_obtained}/${sub.max_marks}` : ''}`
                    : 'Submitted'}
                </span>
              )}
            </div>
          </div>

          {/* Title & Subject */}
          <div>
            <button
              type="button"
              onClick={() => openDetail(session, 'overview')}
              className="text-left text-base font-extrabold text-[#1E1B2E] hover:text-[#6D28D9] transition-colors leading-snug cursor-pointer"
            >
              {session.subject || session.title}
            </button>
            {session.title && session.title !== session.subject && (
              <p className="text-xs font-semibold text-[#6D28D9] mt-0.5">{session.title}</p>
            )}
          </div>

          {/* Schedule & Teacher Meta */}
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-[#4C4766]">
            <span className="inline-flex items-center gap-1.5">
              <Calendar size={13} className="text-[#7C3AED] shrink-0" />
              {formatScheduleDateChip(session.session_date)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Clock size={13} className="text-[#7C3AED] shrink-0" />
              {formatScheduleTimeRangePKT(session.start_time, session.end_time)}
              {duration ? <span className="text-[#6B6584]">({duration}m)</span> : null}
            </span>
            {session.teacher_name ? (
              <span className="inline-flex items-center gap-1.5 text-[#4C4766]">
                <Award size={13} className="text-[#7C3AED] shrink-0" />
                {session.teacher_name}
              </span>
            ) : role === 'admin' && scheduleNeedsSetupIds.has(session.id) ? (
              <span className="inline-flex items-center gap-1.5 text-rose-700 font-semibold">
                No teacher assigned
              </span>
            ) : null}
          </div>

          {session.instructions && (
            <p className="text-xs text-[#4C4766] bg-[#F7F5FF] border border-[#EFEAFB] rounded-xl px-3 py-2 line-clamp-2">
              {session.instructions}
            </p>
          )}
        </div>

        {/* Actions Footer */}
        <div className="pt-3 border-t border-[#EFEAFB] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {canOpenResources && session.test_link && (
              <a
                href={session.test_link}
                onClick={e=>{if(!resourceAllowed(session)){e.preventDefault();toast.error('The scheduled test is not open.');}}}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold transition-colors"
              >
                <ExternalLink size={12} />
                <span>{role === 'student' ? 'Join / Open Test' : 'Test Link'}</span>
              </a>
            )}
            {canOpenResources && session.material_link && (
              <a
                href={session.material_link}
                onClick={e=>{if(!resourceAllowed(session)){e.preventDefault();toast.error('The scheduled test is not open.');}}}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#EDE9FE] hover:bg-[#DDD6FE] text-[#5B21B6] text-xs font-bold transition-colors"
              >
                <BookOpen size={12} />
                <span>Materials</span>
              </a>
            )}
            {role === 'student' && (canOpenResources || !!sub) && session.test_id && onOpenLinkedTest && (
              <button
                type="button"
                onClick={() => {if (sub || resourceAllowed(session)) onOpenLinkedTest(session.test_id!); else toast.error('The scheduled test is not open.');}}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-[#F7F5FF] text-[#6D28D9] border border-[#C4B5FD] text-xs font-bold transition-colors cursor-pointer"
              >
                <FileText size={12} />
                <span>{sub ? 'View Submission' : 'Open & Submit'}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => openDetail(session, 'overview')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F7F5FF] hover:bg-[#EDE9FE] text-[#4C1D95] text-[11px] font-bold transition-colors cursor-pointer"
              title="View details"
            >
              <Eye size={12} />
              <span>Details</span>
            </button>
            {role !== 'student' && !isScheduleRow(session) && (
              <>
                <button
                  type="button"
                  onClick={() => openDetail(session, 'students')}
                  className="p-1.5 rounded-lg bg-[#F7F5FF] hover:bg-[#EDE9FE] text-[#4C1D95] transition-colors cursor-pointer"
                  title="Students & Submissions"
                >
                  <Users size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => openEditModal(session)}
                  className="p-1.5 rounded-lg bg-[#F7F5FF] hover:bg-[#EDE9FE] text-[#6D28D9] transition-colors cursor-pointer"
                  title="Edit session"
                >
                  <Edit2 size={13} />
                </button>
              </>
            )}
            {role === 'admin' && !isScheduleRow(session) && (
              <>
                <button
                  type="button"
                  onClick={() => handleDuplicate(session)}
                  className="p-1.5 rounded-lg bg-[#F7F5FF] hover:bg-[#EDE9FE] text-[#4C4766] transition-colors cursor-pointer"
                  title="Duplicate as draft"
                >
                  <Copy size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmAction({ type: 'delete', session })}
                  className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 transition-colors cursor-pointer"
                  title="Delete session"
                >
                  <Trash2 size={13} />
                </button>
              </>
            )}
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-5">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white border border-[#E4DDF8] p-3.5 sm:p-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#6B6584]">Live Now</p>
            <p className="text-2xl font-black text-emerald-600 mt-0.5">{stats.live}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
            <Radio size={18} />
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-[#E4DDF8] p-3.5 sm:p-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#6B6584]">Upcoming</p>
            <p className="text-2xl font-black text-[#6D28D9] mt-0.5">{stats.upcoming}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#EDE9FE] border border-[#DDD6FE] flex items-center justify-center text-[#6D28D9]">
            <Calendar size={18} />
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-[#E4DDF8] p-3.5 sm:p-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#6B6584]">Completed</p>
            <p className="text-2xl font-black text-[#1E1B2E] mt-0.5">{stats.completed}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] flex items-center justify-center text-[#4C4766]">
            <CheckCircle2 size={18} />
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-[#E4DDF8] p-3.5 sm:p-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#6B6584]">
              {role === 'student' ? 'Submitted' : 'Drafts'}
            </p>
            <p className="text-2xl font-black text-[#1E1B2E] mt-0.5">
              {role === 'student' ? stats.submitted : stats.draft}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] flex items-center justify-center text-[#7C3AED]">
            {role === 'student' ? <Send size={18} /> : <FileText size={18} />}
          </div>
        </div>
      </div>

      {/* Search, Filter & Primary Action Toolbar */}
      <div className="rounded-2xl bg-white border border-[#E4DDF8] p-3.5 sm:p-4 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6B6584]" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search sessions by title, subject, grade, or teacher..."
              className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-xl text-xs sm:text-sm bg-[#F7F5FF] border border-[#E4DDF8] text-[#1E1B2E] placeholder:text-[#6B6584] focus:outline-none focus:border-[#7C3AED] focus:ring-2 focus:ring-[#7C3AED]/15"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap">
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className={`min-h-[42px] px-3.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                showFilters || activeFilterCount > 0
                  ? 'bg-[#EDE9FE] border-[#C4B5FD] text-[#6D28D9]'
                  : 'bg-[#F7F5FF] hover:bg-[#EDE9FE] border-[#E4DDF8] text-[#1E1B2E]'
              }`}
            >
              <Filter size={14} />
              <span>Filters</span>
              {activeFilterCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-[#7C3AED] text-white text-[10px] leading-none">
                  {activeFilterCount}
                </span>
              )}
            </button>

            <div className="hidden md:flex items-center p-1 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8]">
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  viewMode === 'cards' ? 'bg-white text-[#6D28D9] shadow-2xs' : 'text-[#6B6584] hover:text-[#1E1B2E]'
                }`}
                title="Card view"
                aria-label="Card view"
              >
                <LayoutGrid size={15} />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  viewMode === 'table' ? 'bg-white text-[#6D28D9] shadow-2xs' : 'text-[#6B6584] hover:text-[#1E1B2E]'
                }`}
                title="Table view"
                aria-label="Table view"
              >
                <Table2 size={15} />
              </button>
            </div>

            <button
              type="button"
              onClick={() => void loadSessions()}
              className="min-h-[42px] w-[42px] rounded-xl bg-[#F7F5FF] hover:bg-[#EDE9FE] border border-[#E4DDF8] text-[#4C1D95] inline-flex items-center justify-center transition-colors cursor-pointer"
              title="Refresh test sessions"
              aria-label="Refresh test sessions"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </button>

            {role === 'admin' && (
              <button
                type="button"
                onClick={openCreateModal}
                className="min-h-[42px] px-4 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
              >
                <Plus size={15} />
                <span>New Session</span>
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Advanced Filters */}
        {showFilters && (
          <div className="pt-3 border-t border-[#EFEAFB] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-2.5">
            {role === 'admin' && (
              <select
                value={boardFilter}
                onChange={(e) => setBoardFilter(e.target.value)}
                className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#F7F5FF] border border-[#E4DDF8] text-[#1E1B2E]"
              >
                <option value="all">All Boards</option>
                {BOARDS.map((b) => (
                  <option key={b.id} value={b.id}>{b.shortName}</option>
                ))}
              </select>
            )}

            <select
              value={gradeFilter}
              onChange={(e) => setGradeFilter(e.target.value)}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#F7F5FF] border border-[#E4DDF8] text-[#1E1B2E]"
            >
              <option value="all">All Classes</option>
              {filterOptions.grades.map((g) => (
                <option key={g} value={g}>{formatGradeDisplay(g)}</option>
              ))}
            </select>

            <select
              value={streamFilter}
              onChange={(e) => setStreamFilter(e.target.value)}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#F7F5FF] border border-[#E4DDF8] text-[#1E1B2E]"
            >
              <option value="all">All Streams</option>
              {filterOptions.streams.map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>

            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#F7F5FF] border border-[#E4DDF8] text-[#1E1B2E]"
            >
              <option value="all">All Subjects</option>
              {filterOptions.subjects.map((sub) => (
                <option key={sub} value={sub}>{sub}</option>
              ))}
            </select>

            {role === 'admin' && (
              <select
                value={teacherFilter}
                onChange={(e) => setTeacherFilter(e.target.value)}
                className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#F7F5FF] border border-[#E4DDF8] text-[#1E1B2E]"
              >
                <option value="all">All Teachers</option>
                {filterOptions.teachers.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            )}

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#F7F5FF] border border-[#E4DDF8] text-[#1E1B2E]"
            >
              <option value="all">All Statuses</option>
              {role !== 'student' && <option value="draft">Draft</option>}
              <option value="published">Published</option>
              <option value="live">Live</option>
              {role !== 'student' && <option value="closed">Closed</option>}
            </select>

            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#F7F5FF] border border-[#E4DDF8] text-[#1E1B2E]"
            />

            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl text-xs font-bold text-[#6D28D9] hover:bg-[#EDE9FE] border border-[#DDD6FE] cursor-pointer"
              >
                <RotateCcw size={12} />
                <span>Reset</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Error / Missing Migration State */}
      {errorMsg && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 flex items-start gap-3">
          <AlertCircle size={18} className="text-rose-600 shrink-0 mt-0.5" />
          <div className="min-w-0 space-y-1">
            <p className="text-xs sm:text-sm font-bold text-rose-900">
              {missingTable ? 'Database migration required' : 'Could not load test sessions'}
            </p>
            <p className="text-xs text-rose-700 leading-relaxed break-words">{errorMsg}</p>
          </div>
        </div>
      )}

      {/* Content */}
      {loading ? (
        <div className="rounded-2xl bg-white border border-[#E4DDF8] py-16 flex flex-col items-center justify-center gap-3">
          <Loader2 size={24} className="animate-spin text-[#7C3AED]" />
          <p className="text-xs font-semibold text-[#6B6584]">Loading test sessions…</p>
        </div>
      ) : filteredSessions.length === 0 && errorMsg ? null : filteredSessions.length === 0 ? (
        <div className="rounded-2xl bg-white border border-dashed border-[#C4B5FD] py-14 px-6 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#EDE9FE] text-[#7C3AED] mx-auto flex items-center justify-center">
            <Calendar size={22} />
          </div>
          <h3 className="text-sm sm:text-base font-extrabold text-[#1E1B2E]">
            {sessions.length === 0 ? 'No test sessions scheduled yet' : 'No matching test sessions'}
          </h3>
          <p className="text-xs text-[#6B6584] max-w-md mx-auto">
            {role === 'admin'
              ? 'Create a scheduled test session with class assignment, PKT timing, links, and teacher oversight.'
              : role === 'teacher'
              ? 'Sessions assigned to you or your classes will appear here automatically.'
              : 'Published and live test sessions for your class will appear here.'}
          </p>
          {activeFilterCount > 0 || searchTerm ? (
            <button
              type="button"
              onClick={resetFilters}
              className="px-4 py-2 rounded-xl bg-[#EDE9FE] hover:bg-[#DDD6FE] text-[#6D28D9] text-xs font-bold cursor-pointer"
            >
              Clear filters
            </button>
          ) : role === 'admin' ? (
            <button
              type="button"
              onClick={openCreateModal}
              className="px-4 py-2.5 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} />
              <span>Schedule First Session</span>
            </button>
          ) : null}
        </div>
      ) : viewMode === 'table' ? (
        <div className="hidden md:block rounded-2xl bg-white border border-[#E4DDF8] overflow-hidden shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F7F5FF] border-b border-[#E4DDF8] text-[#4C4766] uppercase tracking-wider text-[10px]">
                  <th className="py-3 px-4 font-bold">Session</th>
                  <th className="py-3 px-3 font-bold">Class</th>
                  <th className="py-3 px-3 font-bold">Date &amp; Time (PKT)</th>
                  <th className="py-3 px-3 font-bold">Teacher</th>
                  <th className="py-3 px-3 font-bold">Status</th>
                  <th className="py-3 px-4 font-bold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEAFB]">
                {filteredSessions.map((session) => (
                  <tr key={session.id} className="hover:bg-[#FAF9FF] transition-colors">
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => openDetail(session, 'overview')}
                        className="font-bold text-[#1E1B2E] hover:text-[#6D28D9] text-left cursor-pointer"
                      >
                        {session.title}
                      </button>
                      <div className="text-[11px] text-[#6D28D9] font-semibold">{session.subject}</div>
                    </td>
                    <td className="py-3 px-3 text-[#4C4766]">
                      {boardLabel(session.board_id)} · {formatGradeDisplay(session.grade)}
                      {session.stream ? <div className="text-[10px] text-[#6B6584]">{session.stream}</div> : null}
                    </td>
                    <td className="py-3 px-3 text-[#4C4766] whitespace-nowrap">
                      <div className="font-semibold text-[#1E1B2E]">{formatPKTDateLabel(session.session_date)}</div>
                      <div className="text-[11px] text-[#6B6584]">
                        {formatTime12hPKT(session.start_time)} – {formatTime12hPKT(session.end_time)}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-[#4C4766]">
                      {session.teacher_name || (scheduleNeedsSetupIds.has(session.id) ? (
                        <span className="text-rose-700 font-semibold">No teacher assigned</span>
                      ) : '—')}
                    </td>
                    <td className="py-3 px-3">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${STATUS_BADGE[session.status]}`}>
                          {session.status}
                        </span>
                        {scheduleNeedsSetupIds.has(session.id) && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                            Needs setup
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openDetail(session, 'overview')}
                          className="p-1.5 rounded-lg bg-[#F7F5FF] hover:bg-[#EDE9FE] text-[#4C1D95] cursor-pointer"
                          title="View details"
                        >
                          <Eye size={13} />
                        </button>
                        {role !== 'student' && !isScheduleRow(session) && (
                          <button
                            type="button"
                            onClick={() => openEditModal(session)}
                            className="p-1.5 rounded-lg bg-[#F7F5FF] hover:bg-[#EDE9FE] text-[#6D28D9] cursor-pointer"
                            title="Edit"
                          >
                            <Edit2 size={13} />
                          </button>
                        )}
                        {role === 'admin' && !isScheduleRow(session) && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleDuplicate(session)}
                              className="p-1.5 rounded-lg bg-[#F7F5FF] hover:bg-[#EDE9FE] text-[#4C4766] cursor-pointer"
                              title="Duplicate"
                            >
                              <Copy size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmAction({ type: 'delete', session })}
                              className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 cursor-pointer"
                              title="Delete"
                            >
                              <Trash2 size={13} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {groupOrder.map((groupKey) => {
            const list = groupedSessions[groupKey];
            if (list.length === 0) return null;
            const meta = GROUP_META[groupKey];
            return (
              <section key={groupKey} className="space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-sm sm:text-base font-black text-[#1E1B2E]">{meta.title}</h2>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${meta.badge}`}>
                      {list.length}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#6B6584]">{meta.subtitle}</p>
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                  {list.map(renderSessionCard)}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* ─── Session Detail Modal (Role-Based) ─── */}
      <PortalModal
        open={Boolean(detailSession)}
        onClose={() => setDetailSession(null)}
        raw
      >
        {detailSession && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-3xl border border-[#E4DDF8] shadow-2xl max-h-[90dvh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 bg-gradient-to-r from-[#F7F5FF] to-[#EDE9FE] border-b border-[#DDD6FE] flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${STATUS_BADGE[detailSession!.status]}`}>
                    {detailSession.status}
                  </span>
                  <span className="text-[11px] font-bold text-[#6D28D9]">
                    {boardLabel(detailSession.board_id)} · {formatGradeDisplay(detailSession.grade)}
                    {detailSession.stream ? ` · ${detailSession.stream}` : ''}
                  </span>
                </div>
                <h3 className="text-base sm:text-lg font-black text-[#1E1B2E] leading-snug">
                  {detailSession.title}
                </h3>
                <p className="text-xs font-semibold text-[#4C4766]">{detailSession.subject}</p>
              </div>
              <button
                type="button"
                onClick={() => setDetailSession(null)}
                className="p-2 rounded-xl bg-white hover:bg-[#EDE9FE] text-[#4C1D95] border border-[#DDD6FE] cursor-pointer shrink-0"
                aria-label="Close details"
              >
                <X size={16} />
              </button>
            </div>

            {role !== 'student' && isScheduleRow(detailSession) && (
              <p className="px-5 py-3 text-sm">Imported session. Use the FBISE schedule for setup and the linked class test for submissions.</p>
            )}
            {role !== 'student' && !isScheduleRow(detailSession) && (
              <div className="px-5 pt-3 bg-[#FAF9FF] border-b border-[#EFEAFB] flex items-center gap-1.5 overflow-x-auto">
                {[
                  { id: 'overview' as const, label: 'Overview', icon: Calendar },
                  { id: 'students' as const, label: `Students (${detailStudents.length})`, icon: Users },
                  { id: 'submissions' as const, label: `Submissions (${detailSubs.length})`, icon: FileText },
                ].map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setDetailTab(t.id)}
                      className={`px-3.5 py-2 text-xs font-bold border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                        detailTab === t.id
                          ? 'border-[#7C3AED] text-[#6D28D9]'
                          : 'border-transparent text-[#6B6584] hover:text-[#1E1B2E]'
                      }`}
                    >
                      <Icon size={13} />
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="p-5 overflow-y-auto flex-1 space-y-4 text-xs sm:text-sm">
              {detailTab === 'overview' ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] p-3">
                      <p className="text-[10px] font-bold uppercase text-[#6B6584]">Date (PKT)</p>
                      <p className="font-bold text-[#1E1B2E] mt-0.5">{formatPKTDateLabel(detailSession.session_date)}</p>
                    </div>
                    <div className="rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] p-3">
                      <p className="text-[10px] font-bold uppercase text-[#6B6584]">Time Window (PKT)</p>
                      <p className="font-bold text-[#1E1B2E] mt-0.5">
                        {formatTime12hPKT(detailSession.start_time)} – {formatTime12hPKT(detailSession.end_time)}
                        {detailSession.duration_minutes ? ` (${detailSession.duration_minutes} mins)` : ''}
                      </p>
                    </div>
                    <div className="rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] p-3">
                      <p className="text-[10px] font-bold uppercase text-[#6B6584]">Assigned Teacher</p>
                      <p className="font-bold text-[#1E1B2E] mt-0.5">{detailSession.teacher_name || 'Unassigned'}</p>
                    </div>
                    <div className="rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] p-3">
                      <p className="text-[10px] font-bold uppercase text-[#6B6584]">Visibility</p>
                      <p className="font-bold text-[#1E1B2E] mt-0.5">{VISIBILITY_LABEL[detailSession.visibility || 'class_only']}</p>
                    </div>
                  </div>

                  {detailSession.instructions && (
                    <div className="rounded-xl bg-[#FAF9FF] border border-[#E4DDF8] p-3.5 space-y-1">
                      <p className="text-[11px] font-bold uppercase text-[#6D28D9]">Instructions</p>
                      <p className="text-xs sm:text-sm text-[#1E1B2E] whitespace-pre-line leading-relaxed">
                        {detailSession.instructions}
                      </p>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    {resourceAllowed(detailSession,nowMs) && detailSession.test_link && (
                      <a
                        href={detailSession.test_link}
                        onClick={e=>{if(!resourceAllowed(detailSession)){e.preventDefault();toast.error('The scheduled test is not open.');}}}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold"
                      >
                        <ExternalLink size={14} />
                        <span>{role === 'student' ? 'Join / Open Test' : 'Open Test Link'}</span>
                      </a>
                    )}
                    {resourceAllowed(detailSession,nowMs) && detailSession.material_link && (
                      <a
                        href={detailSession.material_link}
                        onClick={e=>{if(!resourceAllowed(detailSession)){e.preventDefault();toast.error('The scheduled test is not open.');}}}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#EDE9FE] hover:bg-[#DDD6FE] text-[#5B21B6] text-xs font-bold"
                      >
                        <BookOpen size={14} />
                        <span>Open Materials</span>
                      </a>
                    )}
                    {role === 'student' && resourceAllowed(detailSession,nowMs) && detailSession.test_id && onOpenLinkedTest && (
                      <button
                        type="button"
                        onClick={() => {
                          if(!resourceAllowed(detailSession)){toast.error('The scheduled test is not open.');return;}
                          const tid = detailSession.test_id!;
                          setDetailSession(null);
                          onOpenLinkedTest(tid);
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white hover:bg-[#F7F5FF] text-[#6D28D9] border border-[#C4B5FD] text-xs font-bold cursor-pointer"
                      >
                        <FileText size={14} />
                        <span>Open &amp; Submit Answer Sheet</span>
                      </button>
                    )}
                  </div>
                </>
              ) : detailLoading ? (
                <div className="py-12 flex items-center justify-center gap-2 text-[#6B6584] text-xs">
                  <Loader2 size={16} className="animate-spin text-[#7C3AED]" />
                  <span>Loading class data…</span>
                </div>
              ) : detailError ? (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-700">
                  {detailError}
                </div>
              ) : detailTab === 'students' ? (
                detailStudents.length === 0 ? (
                  <p className="text-xs text-[#6B6584] text-center py-8">No matching students found for this session.</p>
                ) : (
                  <div className="divide-y divide-[#EFEAFB] border border-[#E4DDF8] rounded-2xl overflow-hidden">
                    {detailStudents.map((st) => (
                      <div key={st.id} className="px-4 py-3 flex items-center justify-between gap-3 bg-white">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#1E1B2E] truncate">{st.full_name}</p>
                          <p className="text-[11px] text-[#6B6584] truncate">{st.email}</p>
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-[#F7F5FF] border border-[#E4DDF8] text-[10px] font-semibold text-[#4C4766] shrink-0">
                          {formatGradeDisplay(st.grade)}
                          {st.stream ? ` · ${st.stream}` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )
              ) : detailSubs.length === 0 ? (
                <p className="text-xs text-[#6B6584] text-center py-8">
                  {detailSession.test_id
                    ? 'No student submissions have been uploaded for the linked test yet.'
                    : 'No class test paper is linked to this session yet. Edit the session to link a test paper.'}
                </p>
              ) : (
                <div className="divide-y divide-[#EFEAFB] border border-[#E4DDF8] rounded-2xl overflow-hidden">
                  {detailSubs.map((sub: any) => (
                    <div key={sub.id} className="px-4 py-3 flex items-center justify-between gap-3 bg-white">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#1E1B2E] truncate">
                          {sub.student?.full_name || 'Student'}
                        </p>
                        <p className="text-[11px] text-[#6B6584] truncate">
                          Submitted {new Date(sub.submitted_at).toLocaleString()}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                          sub.status === 'graded'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-violet-50 text-violet-700 border-violet-200'
                        }`}>
                          {sub.status}
                        </span>
                        {sub.marks_obtained !== null && (
                          <span className="text-xs font-extrabold text-[#1E1B2E]">
                            {sub.marks_obtained}/{sub.max_marks}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {role !== 'student' && !isScheduleRow(detailSession) && (
              <div className="px-5 py-3.5 bg-[#F7F5FF] border-t border-[#E4DDF8] flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {detailSession.status !== 'published' && (
                    <button
                      type="button"
                      onClick={() => handleQuickStatusChange(detailSession, 'published')}
                      className="px-3 py-1.5 rounded-xl bg-[#EDE9FE] hover:bg-[#DDD6FE] text-[#6D28D9] text-xs font-bold cursor-pointer"
                    >
                      Publish
                    </button>
                  )}
                  {detailSession.status !== 'live' && detailSession.status !== 'closed' && (
                    <button
                      type="button"
                      onClick={() => handleQuickStatusChange(detailSession, 'live')}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                    >
                      Mark Live
                    </button>
                  )}
                  {detailSession.status !== 'draft' && role === 'admin' && (
                    <button
                      type="button"
                      onClick={() => handleQuickStatusChange(detailSession, 'draft')}
                      className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-[#4C4766] border border-[#E4DDF8] text-xs font-bold cursor-pointer"
                    >
                      Unpublish
                    </button>
                  )}
                  {detailSession.status !== 'closed' && (
                    <button
                      type="button"
                      onClick={() => handleQuickStatusChange(detailSession, 'closed')}
                      className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Lock size={12} />
                      <span>Close</span>
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const target = detailSession;
                    setDetailSession(null);
                    openEditModal(target);
                  }}
                  className="px-4 py-1.5 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Edit2 size={12} />
                  <span>Edit Session</span>
                </button>
              </div>
            )}
          </div>
        )}
      </PortalModal>

      {/* ─── Create / Edit Modal ─── */}
      <PortalModal
        open={modalOpen}
        onClose={() => {
          if (!saving) setModalOpen(false);
        }}
        disableBackdropClose={saving}
        disableEscapeClose={saving}
        raw
      >
        <form
          onSubmit={handleSave}
          onClick={(e) => e.stopPropagation()}
          className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-3xl border border-[#E4DDF8] shadow-2xl max-h-[90dvh] flex flex-col overflow-hidden"
        >
            <div className="px-5 py-4 bg-gradient-to-r from-[#F7F5FF] to-[#EDE9FE] border-b border-[#DDD6FE] flex items-center justify-between">
              <div>
                <h3 className="text-base font-black text-[#1E1B2E]">
                  {editingSession ? 'Edit Test Session' : 'Schedule New Test Session'}
                </h3>
                <p className="text-[11px] text-[#6B6584]">All times are in Asia/Karachi (PKT).</p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-2 rounded-xl bg-white hover:bg-[#EDE9FE] text-[#4C1D95] border border-[#DDD6FE] cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-4">
              {formError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-semibold text-rose-700 flex items-center gap-2">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {role === 'admin' && (
                <>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-[#1E1B2E]">Session Title *</label>
                    <input
                      type="text"
                      required
                      value={form.title}
                      onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                      placeholder="e.g. Physics Chapter 3 Weekly Assessment"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] text-xs sm:text-sm text-[#1E1B2E] focus:outline-none focus:border-[#7C3AED]"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-[#1E1B2E]">Board *</label>
                      <select
                        value={form.board_id}
                        onChange={(e) => setForm((f) => ({ ...f, board_id: e.target.value, class_id: null }))}
                        className="w-full px-3 py-2.5 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] text-xs sm:text-sm text-[#1E1B2E]"
                      >
                        {BOARDS.map((b) => (
                          <option key={b.id} value={b.id}>{b.shortName}</option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-[#1E1B2E]">Class / Grade *</label>
                      <select
                        value={form.grade}
                        onChange={(e) => setForm((f) => ({ ...f, grade: e.target.value, class_id: null }))}
                        className="w-full px-3 py-2.5 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] text-xs sm:text-sm text-[#1E1B2E]"
                      >
                        {availableGrades.map((g) => (
                          <option key={g.grade} value={normalizeGradeKey(g.grade) || g.grade}>
                            {g.displayName || g.grade}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-[#1E1B2E]">Stream (optional)</label>
                      <input
                        type="text"
                        value={form.stream || ''}
                        onChange={(e) => setForm((f) => ({ ...f, stream: e.target.value }))}
                        placeholder="e.g. Pre-Medical"
                        className="w-full px-3 py-2.5 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] text-xs sm:text-sm text-[#1E1B2E]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-[#1E1B2E]">Subject *</label>
                      <input
                        type="text"
                        required
                        value={form.subject}
                        onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))}
                        placeholder="e.g. Physics"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] text-xs sm:text-sm text-[#1E1B2E]"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-[#1E1B2E]">Assigned Teacher</label>
                      <select
                        value={form.teacher_id || ''}
                        onChange={(e) => {
                          const tid = e.target.value || null;
                          const matched = teachers.find((t) => t.id === tid);
                          setForm((f) => ({
                            ...f,
                            teacher_id: tid,
                            teacher_name: matched?.full_name || '',
                          }));
                        }}
                        className="w-full px-3 py-2.5 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] text-xs sm:text-sm text-[#1E1B2E]"
                      >
                        <option value="">Unassigned</option>
                        {teachers.map((t) => (
                          <option key={t.id} value={t.id}>{t.full_name}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-[#1E1B2E]">Date (PKT) *</label>
                      <input
                        type="date"
                        required
                        value={form.session_date}
                        onChange={(e) => setForm((f) => ({ ...f, session_date: e.target.value }))}
                        className="w-full px-3 py-2.5 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] text-xs sm:text-sm text-[#1E1B2E]"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-[#1E1B2E]">Start Time *</label>
                      <input
                        type="time"
                        required
                        value={form.start_time}
                        onChange={(e) => setForm((f) => ({ ...f, start_time: e.target.value }))}
                        className="w-full px-3 py-2.5 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] text-xs sm:text-sm text-[#1E1B2E]"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-[#1E1B2E]">
                        End Time * {computedDuration ? <span className="text-[#6D28D9]">({computedDuration}m)</span> : null}
                      </label>
                      <input
                        type="time"
                        required
                        value={form.end_time}
                        onChange={(e) => setForm((f) => ({ ...f, end_time: e.target.value }))}
                        className="w-full px-3 py-2.5 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] text-xs sm:text-sm text-[#1E1B2E]"
                      />
                    </div>
                  </div>
                </>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[#1E1B2E]">Link Existing Test Paper</label>
                  <select
                    value={form.test_id || ''}
                    onChange={(e) => setForm((f) => ({ ...f, test_id: e.target.value || null }))}
                    className="w-full px-3 py-2.5 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] text-xs sm:text-sm text-[#1E1B2E]"
                  >
                    <option value="">None linked</option>
                    {tests.map((t) => (
                      <option key={t.id} value={t.id}>{t.title} ({t.subject})</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[#1E1B2E]">Status *</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as TestSessionStatus }))}
                    className="w-full px-3 py-2.5 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] text-xs sm:text-sm text-[#1E1B2E]"
                  >
                    <option value="draft">Draft (Hidden from students)</option>
                    <option value="published">Published (Visible to students)</option>
                    <option value="live">Live Now</option>
                    <option value="closed">Closed</option>
                  </select>
                </div>
              </div>

              {role === 'admin' && (
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[#1E1B2E]">Visibility Scope</label>
                  <select
                    value={form.visibility || 'class_only'}
                    onChange={(e) => setForm((f) => ({ ...f, visibility: e.target.value as TestSessionVisibility }))}
                    className="w-full px-3 py-2.5 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] text-xs sm:text-sm text-[#1E1B2E]"
                  >
                    <option value="class_only">Assigned Class Only (strictest)</option>
                    <option value="board_grade">All students matching Board &amp; Grade</option>
                    <option value="all_students">All Students</option>
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[#1E1B2E] flex items-center gap-1">
                    <LinkIcon size={12} className="text-[#7C3AED]" />
                    <span>Test / Meeting Link</span>
                  </label>
                  <input
                    type="text"
                    value={form.test_link || ''}
                    onChange={(e) => setForm((f) => ({ ...f, test_link: e.target.value }))}
                    placeholder="https://meet.google.com/..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] text-xs sm:text-sm text-[#1E1B2E]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[#1E1B2E] flex items-center gap-1">
                    <BookOpen size={12} className="text-[#7C3AED]" />
                    <span>Material / Notes Link</span>
                  </label>
                  <input
                    type="text"
                    value={form.material_link || ''}
                    onChange={(e) => setForm((f) => ({ ...f, material_link: e.target.value }))}
                    placeholder="https://drive.google.com/..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] text-xs sm:text-sm text-[#1E1B2E]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#1E1B2E]">Instructions</label>
                <textarea
                  rows={3}
                  value={form.instructions || ''}
                  onChange={(e) => setForm((f) => ({ ...f, instructions: e.target.value }))}
                  placeholder="Syllabus, submission rules, duration, and guidelines..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F7F5FF] border border-[#E4DDF8] text-xs sm:text-sm text-[#1E1B2E] resize-none"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-[#F7F5FF] border-t border-[#E4DDF8] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-white hover:bg-[#EDE9FE] border border-[#E4DDF8] text-[#4C4766] text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
              >
                {saving && <Loader2 size={13} className="animate-spin" />}
                <span>{editingSession ? 'Save Changes' : 'Create Session'}</span>
              </button>
            </div>
          </form>
      </PortalModal>

      {/* ─── Confirm Delete / Close Dialog ─── */}
      <PortalModal
        open={Boolean(confirmAction)}
        onClose={() => {
          if (!confirmBusy) setConfirmAction(null);
        }}
        zIndexClass="z-[1100]"
        disableBackdropClose={confirmBusy}
        disableEscapeClose={confirmBusy}
        raw
      >
        {confirmAction && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl border border-[#E4DDF8] shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600 shrink-0">
                {confirmAction.type === 'delete' ? <Trash2 size={18} /> : <Lock size={18} />}
              </div>
              <div>
                <h3 className="text-base font-black text-[#1E1B2E]">
                  {confirmAction.type === 'delete' ? 'Delete Test Session?' : 'Close Test Session?'}
                </h3>
                <p className="text-xs text-[#6B6584] mt-1 leading-relaxed">
                  {confirmAction.type === 'delete'
                    ? `"${confirmAction.session.title}" will be permanently removed from Supabase. Linked tests and student submissions will NOT be deleted.`
                    : `Closing "${confirmAction.session.title}" will hide it from students' active upcoming/live lists.`}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmAction(null)}
                className="px-4 py-2 rounded-xl bg-[#F7F5FF] hover:bg-[#EDE9FE] text-[#4C4766] text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={executeConfirmedAction}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
              >
                {confirmBusy && <Loader2 size={13} className="animate-spin" />}
                <span>{confirmAction.type === 'delete' ? 'Delete Session' : 'Close Session'}</span>
              </button>
            </div>
          </div>
        )}
      </PortalModal>
    </div>
  );
};

export default TestSessionsSection;
