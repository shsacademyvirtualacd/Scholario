import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Plus,
  Search,
  BookOpen,
  RotateCcw,
  FileCheck2,
  GraduationCap,
  ChevronDown,
  Upload,
  X,
  Send,
  Eye,
  Trash2,
  FileText,
  Award,
  Layers,
  CheckCircle2,
  Clock,
  PenTool,
  FileEdit,
  MoreVertical,
  Calendar,
} from 'lucide-react';
import { toast } from 'sonner';
import AdminShell from '../../components/admin/AdminShell';
import TeacherTestCard from '../../components/teacher/TeacherTestCard';
import TeacherSubmissionsPanel from '../../components/teacher/TeacherSubmissionsPanel';
import TestUploadModal from '../../components/teacher/TestUploadModal';
import TestViewerModal from '../../components/common/TestViewerModal';
import StudentResultsView from '../../components/tests/StudentResultsView';
import TestSessionsSection from '../../components/tests/TestSessionsSection';
import FbiseScheduleAdminPanel from '../../components/tests/FbiseScheduleAdminPanel';
import AdminCreateUnifiedTestModal from '../../components/admin/tests/AdminCreateUnifiedTestModal';
import { WrittenTestSubmissionsList } from '../../components/teacher/WrittenTestSubmissionsList';
import ConfirmModal from '../../components/admin/ConfirmModal';
import { getAllTests, deleteTestPaper } from '../../lib/db';
import {
  BOARDS,
  FIXED_TEST_GRADE_CHIPS,
  normalizeBoardKey,
  normalizeGradeKey,
} from '../../lib/taxonomy';
import { useAuth } from '../../features/auth/AuthContext';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';
import { useModalScrollLock } from '../../hooks/useModalScrollLock';
import { getWrittenTests, publishWrittenTest, deleteWrittenTest } from '../../lib/writtenTestService';
import type { TestPaper, TestSubmission } from '../../types';
import type { WrittenTest } from '../../types/writtenTest';

const SHORT_BOARD_NAMES: Record<string, string> = Object.fromEntries(
  BOARDS.map((b) => [b.id, b.shortName.replace(/\s+Board$/i, '')])
);

export const AdminTestsPage: React.FC = () => {
  const { profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  // Tab navigation: 'test-sessions' (default) vs 'fbise-schedule' vs 'class-test' vs 'student-results'
  const rawTab = searchParams.get('tab');
  const activeTab: 'test-sessions' | 'fbise-schedule' | 'class-test' | 'student-results' =
    rawTab === 'fbise-schedule'
      ? 'fbise-schedule'
      : rawTab === 'class-test' || rawTab === 'tests'
      ? 'class-test'
      : rawTab === 'student-results' || rawTab === 'results'
      ? 'student-results'
      : 'test-sessions';

  const setActiveTab = (
    tab: 'test-sessions' | 'fbise-schedule' | 'class-test' | 'student-results'
  ) => {
    const newParams = new URLSearchParams(searchParams);
    if (tab === 'test-sessions') {
      newParams.delete('tab');
    } else {
      newParams.set('tab', tab);
    }
    setSearchParams(newParams);
  };

  const [tests, setTests] = useState<TestPaper[]>([]);
  const [writtenTests, setWrittenTests] = useState<WrittenTest[]>([]);
  const [testTypeFilter, setTestTypeFilter] = useState<
    'all' | 'unified' | 'short_question' | 'long_question' | 'standard'
  >('all');
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedTestId, setSelectedTestId] = useState<string | null>(null);
  const [selectedWrittenTestId, setSelectedWrittenTestId] = useState<string | null>(null);
  const [isCreateUnifiedModalOpen, setIsCreateUnifiedModalOpen] = useState<boolean>(false);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState<boolean>(false);
  const [showActionDropdown, setShowActionDropdown] = useState<boolean>(false);
  const actionDropdownRef = useRef<HTMLDivElement>(null);
  const [viewingTest, setViewingTest] = useState<TestPaper | null>(null);
  const [viewingSubmission, setViewingSubmission] = useState<TestSubmission | null>(null);
  const [viewingWrittenTest, setViewingWrittenTest] = useState<WrittenTest | null>(null);

  // Active (...) card dropdown menu ID
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const cardMenuRef = useRef<HTMLDivElement>(null);

  // Confirm delete modal states
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<{
    id: string;
    title: string;
    type: 'written' | 'standard';
    force?: boolean;
    submissionCount?: number;
    answerCount?: number;
    warningNote?: string;
  } | null>(null);
  const deleteInFlightRef = useRef<{ id: string; force: boolean } | null>(null);

  // Lock background scroll for modals
  const isAnyInspectionModalOpen = Boolean(viewingWrittenTest);
  useModalScrollLock(isAnyInspectionModalOpen);

  // Close dropdowns on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        actionDropdownRef.current &&
        !actionDropdownRef.current.contains(event.target as Node)
      ) {
        setShowActionDropdown(false);
      }
      if (cardMenuRef.current && !cardMenuRef.current.contains(event.target as Node)) {
        setActiveMenuId(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Filters
  const [selectedBoard, setSelectedBoard] = useState<string>('fbise');
  const [gradeFilter, setGradeFilter] = useState<string>('all');
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState(searchParams.get('search') || '');

  const fetchData = async () => {
    try {
      setLoading(true);
      const [allTests, allWrittenTests] = await Promise.all([
        getAllTests(),
        getWrittenTests().catch(() => []),
      ]);
      setTests(allTests);
      setWrittenTests(allWrittenTests);
      if (!selectedTestId && allTests.length > 0) {
        setSelectedTestId(allTests[0].id);
      }
    } catch (err) {
      console.error('Error fetching tests for admin:', err);
    } finally {
      setLoading(false);
    }
  };

  const handlePublishWrittenTest = async (testId: string) => {
    try {
      const updated = await publishWrittenTest(testId);
      toast.success('Written test published to assigned students!');
      setWrittenTests((prev) => prev.map((t) => (t.id === testId ? updated : t)));
    } catch (err: any) {
      toast.error(err.message || 'Failed to publish test.');
    }
  };

  // Safe delete flow with ConfirmModal (keeps force/confirmed flag until request completes)
  const triggerDelete = (id: string, title: string, type: 'written' | 'standard') => {
    setActiveMenuId(null);
    deleteInFlightRef.current = null;
    setItemToDelete({ id, title, type, force: false });
    setConfirmDeleteOpen(true);
  };

  const executeDelete = async () => {
    if (!itemToDelete) return;
    const isForced = Boolean(
      itemToDelete.force ||
        (deleteInFlightRef.current?.id === itemToDelete.id && deleteInFlightRef.current.force)
    );
    deleteInFlightRef.current = { id: itemToDelete.id, force: isForced };
    try {
      if (itemToDelete.type === 'written') {
        await deleteWrittenTest(itemToDelete.id, profile?.role || 'admin', {
          force: isForced,
        });
        setWrittenTests((prev) => prev.filter((t) => t.id !== itemToDelete.id));
        if (selectedWrittenTestId === itemToDelete.id) {
          setSelectedWrittenTestId(null);
        }
      } else {
        await deleteTestPaper(itemToDelete.id, { force: isForced });
        setTests((prev) => prev.filter((t) => t.id !== itemToDelete.id));
        if (selectedTestId === itemToDelete.id) {
          setSelectedTestId(null);
        }
      }
      deleteInFlightRef.current = null;
      setConfirmDeleteOpen(false);
      setItemToDelete(null);
      toast.success('Test deleted');
      await fetchData();
    } catch (err: any) {
      if (err?.code === 'HAS_SUBMISSIONS' && err?.canForceDelete && !isForced) {
        const subCount = Number(err.submissionCount || 0);
        const ansCount = Number(err.answerCount || 0);
        const countParts = [
          `${subCount} ${subCount === 1 ? 'submission' : 'submissions'}`,
          ansCount > 0 ? `${ansCount} ${ansCount === 1 ? 'answer record' : 'answer records'}` : null,
        ].filter(Boolean);
        deleteInFlightRef.current = { id: itemToDelete.id, force: true };
        setItemToDelete((prev) =>
          prev
            ? {
                ...prev,
                force: true,
                submissionCount: subCount,
                answerCount: ansCount,
                warningNote: `This test has ${countParts.join(' and ')}. Deleting it will permanently remove ${
                  subCount === 1 ? 'that submission' : 'all of them'
                } along with the test.`,
              }
            : null
        );
        return;
      }
      console.error('Delete error:', err);
      const rawMsg = String(err?.message || '');
      const readableMsg =
        !rawMsg || /postgres|relation |constraint |syntax error|duplicate key|pgrst/i.test(rawMsg)
          ? 'Could not delete test. Please try again.'
          : rawMsg;
      toast.error(readableMsg);
      throw new Error(readableMsg);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  useRealtimeTable({
    table: 'tests',
    debounceMs: 1500,
    onAny: () => fetchData(),
  });

  useRealtimeTable({
    table: 'test_submissions',
    debounceMs: 1500,
    onAny: () => fetchData(),
  });

  const normSelectedBoard = normalizeBoardKey(selectedBoard);
  const normGradeFilter = gradeFilter === 'all' ? 'all' : normalizeGradeKey(gradeFilter);

  const filteredTests = useMemo(() => {
    return tests.filter((t) => {
      const testBoard = normalizeBoardKey(t.board || t.board_id || 'fbise');
      const matchesBoard = !selectedBoard || selectedBoard === 'all' || testBoard === normSelectedBoard;
      const matchesGrade = normGradeFilter === 'all' || normalizeGradeKey(t.grade) === normGradeFilter;
      const matchesSubject = subjectFilter === 'all' || t.subject === subjectFilter;
      const q = searchTerm.toLowerCase();
      const matchesSearch =
        !q ||
        t.title.toLowerCase().includes(q) ||
        t.subject.toLowerCase().includes(q) ||
        (t.teacher_name || '').toLowerCase().includes(q) ||
        (t.instructions || '').toLowerCase().includes(q);

      return matchesBoard && matchesGrade && matchesSubject && matchesSearch;
    });
  }, [tests, selectedBoard, normSelectedBoard, normGradeFilter, subjectFilter, searchTerm]);

  const filteredWrittenTests = useMemo(() => {
    return writtenTests.filter((t) => {
      const testBoard = normalizeBoardKey(t.board || 'fbise');
      const matchesBoard = !selectedBoard || selectedBoard === 'all' || testBoard === normSelectedBoard;
      const matchesGrade = normGradeFilter === 'all' || normalizeGradeKey(t.grade) === normGradeFilter;
      const matchesSubject = subjectFilter === 'all' || t.subject.toLowerCase() === subjectFilter.toLowerCase();
      const q = searchTerm.toLowerCase();
      const matchesSearch =
        !q ||
        t.title.toLowerCase().includes(q) ||
        t.subject.toLowerCase().includes(q) ||
        (t.instructions || '').toLowerCase().includes(q);

      return matchesBoard && matchesGrade && matchesSubject && matchesSearch;
    });
  }, [writtenTests, selectedBoard, normSelectedBoard, normGradeFilter, subjectFilter, searchTerm]);

  const visibleWrittenTests = useMemo(() => {
    if (testTypeFilter === 'standard') return [];
    return filteredWrittenTests.filter(
      (w) =>
        testTypeFilter === 'all' ||
        (testTypeFilter === 'unified'
          ? w.test_type === 'unified' ||
            w.test_type === 'short_question' ||
            w.test_type === 'long_question'
          : w.test_type === testTypeFilter)
    );
  }, [filteredWrittenTests, testTypeFilter]);

  const visibleStandardTests = useMemo(() => {
    return testTypeFilter === 'all' || testTypeFilter === 'standard' ? filteredTests : [];
  }, [filteredTests, testTypeFilter]);

  const selectedTest = filteredTests.find((t) => t.id === selectedTestId) || filteredTests[0] || null;
  const selectedWrittenTest = writtenTests.find((w) => w.id === selectedWrittenTestId) || null;

  const handleBoardChange = (bId: string) => {
    setSelectedBoard(bId);
    setGradeFilter('all');
    setSubjectFilter('all');
  };

  const resetFilters = () => {
    setSelectedBoard('fbise');
    setGradeFilter('all');
    setSubjectFilter('all');
    setSearchTerm('');
  };

  const handleTestUploadSuccess = (newTest: TestPaper) => {
    setTests((prev) => [newTest, ...prev]);
    setSelectedTestId(newTest.id);
  };

  const totalAssessmentsCount = tests.length + writtenTests.length;

  return (
    <AdminShell>
      <div className="space-y-6 pb-[calc(4rem+env(safe-area-inset-bottom,0px))] sm:pb-12">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#1E1B2E]">
                Testing Center
              </h1>
              <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-violet-100 text-violet-700 border border-violet-200">
                Sessions & Grading
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-600">
              Manage test sessions, class assessments, proctored tests, written exams, and student grading.
            </p>
          </div>

          {activeTab === 'class-test' && (
            <div className="w-full sm:w-auto flex items-center gap-2.5 shrink-0">
              {/* Primary Action Button with Dropdown */}
              <div className="relative w-full sm:w-auto" ref={actionDropdownRef}>
                <button
                  id="admin-upload-create-test-btn"
                  onClick={() => setShowActionDropdown((prev) => !prev)}
                  className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-between sm:justify-start gap-2 px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold transition-all shadow-xs cursor-pointer border border-violet-600"
                >
                  <div className="flex items-center gap-2">
                    <Plus className="w-4 h-4" />
                    <span>Create / Upload Test</span>
                  </div>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-200 ${
                      showActionDropdown ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {/* Dropdown Menu */}
                {showActionDropdown && (
                  <div className="absolute left-0 right-0 sm:left-auto sm:right-0 mt-2 w-full sm:w-80 bg-white dark:bg-neutral-800 rounded-2xl border border-neutral-200 dark:border-neutral-700 shadow-xl p-2 z-50 animate-in fade-in slide-in-from-top-2 duration-150">
                    <div className="px-3 py-1.5 border-b border-neutral-100 dark:border-neutral-700 mb-1">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                        Select Test Creation Method
                      </p>
                    </div>

                    {/* Option 1: Create a Test (Unified) */}
                    <button
                      id="admin-menu-create-unified-test-btn"
                      onClick={() => {
                        setShowActionDropdown(false);
                        setIsCreateUnifiedModalOpen(true);
                      }}
                      className="w-full text-left p-2.5 rounded-xl hover:bg-neutral-50 dark:hover:bg-neutral-700/60 transition-colors flex items-start gap-2.5 group cursor-pointer"
                    >
                      <div className="w-8 h-8 rounded-lg bg-neutral-900 text-amber-400 flex items-center justify-center shrink-0">
                        <Layers className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                          Create Online Test
                        </p>
                        <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-snug">
                          Short and long written questions with digital submissions and student camera proctoring.
                        </p>
                      </div>
                    </button>

                    {/* Option 2: Manual PDF Upload */}
                    <button
                      id="admin-menu-upload-pdf-btn"
                      onClick={() => {
                        setShowActionDropdown(false);
                        setIsUploadModalOpen(true);
                      }}
                      className="w-full text-left p-2.5 rounded-xl hover:bg-neutral-50 dark:hover:bg-neutral-700/60 transition-colors flex items-start gap-2.5 group cursor-pointer mt-1"
                    >
                      <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                        <Upload className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                          Upload Test Paper (PDF)
                        </p>
                        <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-snug">
                          Upload prepared PDF question paper and assign due date to classes.
                        </p>
                      </div>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* ── SUBSECTION TABS: TEST SESSIONS vs CLASS TESTS vs STUDENT RESULTS ── */}
        <div className="portal-test-tabs flex items-center gap-1.5 p-1 bg-violet-50 border border-violet-200/80 rounded-xl w-fit max-w-full overflow-x-auto no-scrollbar">
          <button
            id="admin-tab-test-sessions"
            onClick={() => setActiveTab('test-sessions')}
            className={`min-h-[44px] px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'test-sessions'
                ? 'bg-violet-600 text-white shadow-xs'
                : 'text-slate-700 hover:text-violet-700 hover:bg-violet-100/70'
            }`}
          >
            <Calendar className={`w-4 h-4 ${activeTab === 'test-sessions' ? 'text-white' : 'text-violet-600'}`} />
            <span>Test Sessions</span>
          </button>

          <button
            id="admin-tab-fbise-schedule"
            onClick={() => setActiveTab('fbise-schedule')}
            className={`min-h-[44px] px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'fbise-schedule'
                ? 'bg-violet-600 text-white shadow-xs'
                : 'text-slate-700 hover:text-violet-700 hover:bg-violet-100/70'
            }`}
          >
            <Upload className={`w-4 h-4 ${activeTab === 'fbise-schedule' ? 'text-white' : 'text-violet-600'}`} />
            <span>FBISE Schedule Import</span>
          </button>

          <button
            id="admin-tab-class-test"
            onClick={() => setActiveTab('class-test')}
            className={`min-h-[44px] px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'class-test'
                ? 'bg-violet-600 text-white shadow-xs'
                : 'text-slate-700 hover:text-violet-700 hover:bg-violet-100/70'
            }`}
          >
            <FileCheck2 className={`w-4 h-4 ${activeTab === 'class-test' ? 'text-white' : 'text-violet-600'}`} />
            <span>Class Tests</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
              activeTab === 'class-test' ? 'bg-white/20 text-white' : 'bg-violet-100 text-violet-700'
            }`}>
              {loading ? '…' : totalAssessmentsCount}
            </span>
          </button>

          <button
            id="admin-tab-student-results"
            onClick={() => setActiveTab('student-results')}
            className={`min-h-[44px] px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'student-results'
                ? 'bg-violet-600 text-white shadow-xs'
                : 'text-slate-700 hover:text-violet-700 hover:bg-violet-100/70'
            }`}
          >
            <GraduationCap className={`w-4 h-4 ${activeTab === 'student-results' ? 'text-white' : 'text-violet-600'}`} />
            <span>Student Results</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
              activeTab === 'student-results' ? 'bg-white/20 text-white' : 'bg-violet-100 text-violet-700 border border-violet-200'
            }`}>
              Grading
            </span>
          </button>
        </div>

        {activeTab === 'test-sessions' ? (
          <TestSessionsSection role="admin" currentUserId={profile?.id} onSelectArea={area => setActiveTab(area === 'schedule' ? 'fbise-schedule' : area === 'results' ? 'student-results' : 'class-test')} />
        ) : activeTab === 'fbise-schedule' ? (
          <FbiseScheduleAdminPanel currentUserId={profile?.id || ''} availableTests={[...tests, ...writtenTests.filter(t=>t.status==='published'&&t.is_proctored&&!tests.some(p=>p.id===t.id)).map(t=>({id:t.id,title:t.title,subject:t.subject,grade:t.grade,stream:t.stream,board:t.board,board_id:t.board_id,created_at:t.created_at,total_marks:t.total_marks,due_date:t.due_date,file_url:'',file_type:'pdf' as const}))]} />
        ) : activeTab === 'student-results' ? (
          <StudentResultsView isTeacher={false} />
        ) : (
          <>
            {/* ── BOARD SELECTOR BAR: SHORT LABELS, NO OVERFLOW ── */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-neutral-200 dark:border-neutral-800">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar hide-scrollbar snap-x snap-mandatory scroll-smooth w-full max-w-full pb-1 pr-6 sm:pr-0">
                {BOARDS.map((b) => {
                  const label = SHORT_BOARD_NAMES[b.id] || b.name;
                  const isSelected = selectedBoard === b.id;
                  return (
                    <button
                      key={b.id}
                      onClick={() => handleBoardChange(b.id)}
                      className={`min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer shrink-0 snap-start ${
                        isSelected
                          ? 'bg-neutral-900 text-amber-400 dark:bg-violet-600 dark:text-white shadow-xs'
                          : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {(selectedBoard !== 'fbise' || gradeFilter !== 'all' || subjectFilter !== 'all' || searchTerm !== '') && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="min-h-[44px] text-xs font-semibold text-violet-600 hover:text-amber-700 dark:text-amber-400 inline-flex items-center gap-1 whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Filters</span>
                </button>
              )}
            </div>

            {/* ── SEARCH & FILTER CONTROLS ── */}
            <div className="p-3.5 sm:p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-2xs space-y-3">
              <div className="flex flex-col lg:flex-row gap-3 items-stretch justify-between">
                {/* Search */}
                <div className="relative flex-1 min-w-0">
                  <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
                  <input
                    type="text"
                    placeholder="Search tests by title, chapter, or teacher..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full pl-9 pr-8 py-2 min-h-[44px] text-xs sm:text-sm bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 text-neutral-900 dark:text-neutral-100 placeholder-neutral-400"
                  />
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={() => setSearchTerm('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 max-w-full min-w-0">
                  {/* Grade Selector */}
                  <div className="flex items-center gap-1 bg-neutral-100 dark:bg-neutral-800 p-1 rounded-lg overflow-x-auto no-scrollbar hide-scrollbar snap-x snap-mandatory scroll-smooth w-full sm:w-auto max-w-full pr-6 sm:pr-1 min-w-0">
                    <span className="text-[11px] font-bold text-neutral-500 dark:text-neutral-400 px-2 whitespace-nowrap shrink-0">
                      Grade:
                    </span>
                    {FIXED_TEST_GRADE_CHIPS.map((g) => (
                      <button
                        key={g}
                        onClick={() => setGradeFilter(g)}
                        className={`min-h-[38px] px-3 py-1.5 rounded-md text-xs font-bold whitespace-nowrap transition-all cursor-pointer shrink-0 snap-start ${
                          gradeFilter === g
                            ? 'bg-neutral-900 text-white dark:bg-violet-600 dark:text-white shadow-xs'
                            : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
                        }`}
                      >
                        {g === 'all' ? 'All' : `${g}th`}
                      </button>
                    ))}
                  </div>

                  {/* Test Type Selector */}
                  <div className="flex items-center gap-1 bg-neutral-100 dark:bg-neutral-800 p-1 rounded-lg overflow-x-auto no-scrollbar hide-scrollbar snap-x snap-mandatory scroll-smooth w-full sm:w-auto max-w-full pr-6 sm:pr-1 min-w-0">
                    {[
                      { id: 'all', label: 'All' },
                      { id: 'unified', label: 'Online Tests' },
                      { id: 'short_question', label: 'Short Qs' },
                      { id: 'long_question', label: 'Long Qs' },
                      { id: 'standard', label: 'PDF Papers' },
                    ].map((type) => (
                      <button
                        key={type.id}
                        onClick={() => setTestTypeFilter(type.id as any)}
                        className={`min-h-[38px] px-3 py-1.5 rounded-md text-xs font-bold whitespace-nowrap transition-all cursor-pointer shrink-0 snap-start ${
                          testTypeFilter === type.id
                            ? 'bg-neutral-900 text-white dark:bg-violet-600 dark:text-white shadow-xs'
                            : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
                        }`}
                      >
                        {type.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* ── 2-COLUMN SPLIT PANEL LAYOUT ── */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left Column: Test Papers Directory (5 cols) */}
              <div className="lg:col-span-6 xl:col-span-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                    <span>Assessments & Exam Papers</span>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                      {(testTypeFilter === 'all' || testTypeFilter === 'unified'
                        ? filteredWrittenTests.filter((w) => w.test_type === 'unified').length
                        : 0) +
                        (testTypeFilter === 'all' || testTypeFilter === 'short_question'
                          ? filteredWrittenTests.filter((w) => w.test_type === 'short_question').length
                          : 0) +
                        (testTypeFilter === 'all' || testTypeFilter === 'long_question'
                          ? filteredWrittenTests.filter((w) => w.test_type === 'long_question').length
                          : 0) +
                        (testTypeFilter === 'all' || testTypeFilter === 'standard' ? filteredTests.length : 0)}
                    </span>
                  </h3>
                </div>

                {loading ? (
                  <div className="space-y-3">
                    {[1, 2, 3].map((n) => (
                      <div
                        key={n}
                        className="bg-white dark:bg-neutral-900 rounded-xl border border-neutral-200 dark:border-neutral-800 p-5 h-36 animate-pulse"
                      />
                    ))}
                  </div>
                ) : (
                  <div className="space-y-3 w-full">
                    {/* Written & Unified Tests */}
                    {(testTypeFilter === 'all' ||
                      testTypeFilter === 'unified' ||
                      testTypeFilter === 'short_question' ||
                      testTypeFilter === 'long_question') &&
                      filteredWrittenTests
                        .filter(
                          (w) =>
                            testTypeFilter === 'all' ||
                            (testTypeFilter === 'unified'
                              ? w.test_type === 'unified' ||
                                w.test_type === 'short_question' ||
                                w.test_type === 'long_question'
                              : w.test_type === testTypeFilter)
                        )
                        .map((test) => {
                          const isPublished = test.status === 'published';
                          const isUnified = test.test_type === 'unified';
                          const isShort = test.test_type === 'short_question';
                          const isSelected = selectedWrittenTestId === test.id;

                          const shortCount =
                            test.short_count ??
                            test.questions.filter((q) => q.type === 'short_question').length;
                          const longCount =
                            test.long_count ??
                            test.questions.filter((q) => q.type === 'long_question').length;

                          let questionBreakdown = '';
                          if (isUnified) {
                            const parts: string[] = [];
                            if (shortCount > 0) parts.push(`${shortCount} Short`);
                            if (longCount > 0) parts.push(`${longCount} Long`);
                            questionBreakdown =
                              parts.length > 0 ? parts.join(' • ') : `${test.questions.length} Qs`;
                          } else if (isShort) {
                            questionBreakdown = `${test.questions.length} Short Qs`;
                          } else {
                            questionBreakdown = `${test.questions.length} Long Qs`;
                          }

                          return (
                            <div
                              key={test.id}
                              onClick={() => setSelectedWrittenTestId(test.id)}
                              className={`w-full bg-white dark:bg-neutral-900 rounded-xl border transition-all p-4 cursor-pointer text-left flex flex-col justify-between space-y-3 ${
                                isSelected
                                  ? 'border-neutral-900 dark:border-amber-400 ring-2 ring-neutral-900/10 dark:ring-amber-400/20 shadow-sm'
                                  : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-300 dark:hover:border-neutral-700 hover:shadow-2xs'
                              }`}
                            >
                              <div className="space-y-2">
                                <div className="flex items-start justify-between gap-2">
                                  <h4 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 line-clamp-2 leading-snug break-words flex-1">
                                    {test.title}
                                  </h4>

                                  <div
                                    className="relative shrink-0"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setActiveMenuId(activeMenuId === test.id ? null : test.id)
                                      }
                                      className="w-11 h-11 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-neutral-50 hover:bg-neutral-100 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100 transition-colors border border-neutral-200 dark:border-neutral-700 cursor-pointer"
                                      aria-label="Test options"
                                    >
                                      <MoreVertical className="w-4 h-4" />
                                    </button>

                                    {activeMenuId === test.id && (
                                      <div
                                        ref={cardMenuRef}
                                        className="absolute right-0 top-full mt-1 w-44 bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-xl shadow-xl z-30 py-1"
                                      >
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setActiveMenuId(null);
                                            setViewingWrittenTest(test);
                                          }}
                                          className="w-full text-left px-3 py-2 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-700/60 flex items-center gap-2"
                                        >
                                          <Eye className="w-3.5 h-3.5 text-neutral-400" />
                                          <span>Preview Test</span>
                                        </button>

                                        {!isPublished && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setActiveMenuId(null);
                                              handlePublishWrittenTest(test.id);
                                            }}
                                            className="w-full text-left px-3 py-2 text-xs font-medium text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 flex items-center gap-2"
                                          >
                                            <Send className="w-3.5 h-3.5" />
                                            <span>Publish Test</span>
                                          </button>
                                        )}

                                        <div className="border-t border-neutral-100 dark:border-neutral-700 my-1 pt-1">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              triggerDelete(test.id, test.title, 'written')
                                            }
                                            className="w-full text-left px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-2"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                            <span>Delete Test...</span>
                                          </button>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                </div>

                                <p className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                                  {test.subject} • Grade {test.grade} • {test.total_marks} Marks
                                </p>

                                <div className="flex items-center gap-3 text-xs text-neutral-500 dark:text-neutral-400">
                                  <span className="inline-flex items-center gap-1">
                                    <Clock className="w-3.5 h-3.5" />
                                    <span>{test.duration_minutes}m</span>
                                  </span>
                                  <span>•</span>
                                  <span className="inline-flex items-center gap-1">
                                    <PenTool className="w-3.5 h-3.5" />
                                    <span>{questionBreakdown}</span>
                                  </span>
                                </div>

                                <div className="flex items-center justify-between gap-2 pt-1">
                                  <div className="flex items-center gap-2">
                                    {isPublished ? (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                        <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                        Published
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-violet-50 text-violet-700 dark:bg-amber-950/40 dark:text-amber-300 border border-violet-200 dark:border-amber-800">
                                        <FileEdit className="w-3 h-3 text-violet-600" />
                                        Draft
                                      </span>
                                    )}
                                    <span className="text-[11px] text-neutral-400">
                                      {isUnified ? 'Online' : isShort ? 'Short Qs' : 'Long Qs'} • Camera Proctored
                                    </span>
                                  </div>

                                  {!isPublished && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handlePublishWrittenTest(test.id);
                                      }}
                                      className="px-2.5 py-1 min-h-[44px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1 transition-colors"
                                    >
                                      <Send className="w-3.5 h-3.5" /> Publish
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div
                                className="pt-2.5 border-t border-neutral-100 dark:border-neutral-800 grid grid-cols-2 gap-2"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => setSelectedWrittenTestId(test.id)}
                                  className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                                    isSelected
                                      ? 'bg-neutral-900 text-amber-400 dark:bg-violet-600 dark:text-white shadow-xs'
                                      : 'bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200'
                                  }`}
                                >
                                  <Award className="w-3.5 h-3.5" />
                                  <span>Grade</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => setViewingWrittenTest(test)}
                                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300 transition-colors"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>View Paper</span>
                                </button>
                              </div>
                            </div>
                          );
                        })}

                    {/* Standard PDF Test Cards */}
                    {(testTypeFilter === 'all' || testTypeFilter === 'standard') &&
                      filteredTests.map((test) => (
                        <TeacherTestCard
                          key={test.id}
                          test={test}
                          isSelected={selectedTest?.id === test.id}
                          canDelete={true}
                          onSelect={(t) => setSelectedTestId(t.id)}
                          onView={(t) => setViewingTest(t)}
                          onDelete={() => triggerDelete(test.id, test.title, 'standard')}
                        />
                      ))}

                    {/* Friendly Empty State */}
                    {visibleStandardTests.length === 0 &&
                      visibleWrittenTests.length === 0 && (
                        <div className="bg-white dark:bg-neutral-900 rounded-xl border border-neutral-200 dark:border-neutral-800 p-8 text-center space-y-3">
                          <BookOpen className="w-8 h-8 mx-auto text-neutral-400 animate-pulse" />
                          <p className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                            {gradeFilter !== 'all'
                              ? `No tests for Grade ${gradeFilter} yet`
                              : 'No assessments found'}
                          </p>
                          <p className="text-xs text-neutral-500 dark:text-neutral-400">
                            {gradeFilter !== 'all'
                              ? `No tests match ${SHORT_BOARD_NAMES[selectedBoard] || selectedBoard} Grade ${gradeFilter} yet.`
                              : 'No tests match the current board, grade, or search criteria.'}
                          </p>
                          <button
                            type="button"
                            onClick={resetFilters}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] rounded-lg text-xs font-semibold bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 transition-colors"
                          >
                            Reset filters
                          </button>
                        </div>
                      )}
                  </div>
                )}
              </div>

              {/* Right Column: Submissions & Grading Workspace (7 cols) */}
              <div className="lg:col-span-6 xl:col-span-7 sticky top-4">
                {selectedWrittenTest ? (
                  <div className="bg-white dark:bg-neutral-900 rounded-xl border border-neutral-200 dark:border-neutral-800 p-5 shadow-2xs space-y-4">
                    <div className="flex items-center justify-between pb-3 border-b border-neutral-200 dark:border-neutral-800">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-neutral-900 text-amber-400 dark:bg-violet-600 dark:text-white flex items-center gap-1">
                            {selectedWrittenTest.test_type === 'short_question' ? (
                              <FileText className="w-3 h-3" />
                            ) : (
                              <BookOpen className="w-3 h-3" />
                            )}
                            {selectedWrittenTest.test_type === 'short_question'
                              ? 'Short Q Test'
                              : 'Long Q Test'}
                          </span>
                          <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">
                            Grade {selectedWrittenTest.grade} • {selectedWrittenTest.subject}
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-neutral-900 dark:text-neutral-100 mt-1">
                          {selectedWrittenTest.title}
                        </h3>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                          {selectedWrittenTest.questions.length} Questions •{' '}
                          {selectedWrittenTest.duration_minutes} Mins •{' '}
                          {selectedWrittenTest.total_marks} Marks
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setViewingWrittenTest(selectedWrittenTest)}
                          className="min-h-[44px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-xs font-semibold text-neutral-800 dark:text-neutral-200 transition-colors"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Inspect</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedWrittenTestId(null)}
                          className="p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                          title="Close grading panel"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <WrittenTestSubmissionsList
                      filterTestId={selectedWrittenTest.id}
                      isTeacher={false}
                    />
                  </div>
                ) : (
                  <TeacherSubmissionsPanel
                    selectedTest={selectedTest}
                    onOpenTestViewer={(t: TestPaper) => setViewingTest(t)}
                    onOpenSubmissionViewer={(s: TestSubmission) => setViewingSubmission(s)}
                  />
                )}
              </div>
            </div>
          </>
        )}

        {/* ── CREATE / UPLOAD MODALS ── */}
        <AdminCreateUnifiedTestModal
          isOpen={isCreateUnifiedModalOpen}
          onClose={() => setIsCreateUnifiedModalOpen(false)}
          onTestCreated={() => {
            setIsCreateUnifiedModalOpen(false);
            fetchData();
          }}
        />

        <TestUploadModal
          isOpen={isUploadModalOpen}
          onClose={() => setIsUploadModalOpen(false)}
          onSuccess={(newTest) => {
            setIsUploadModalOpen(false);
            handleTestUploadSuccess(newTest);
          }}
          defaultBoard={selectedBoard}
          defaultGrade={gradeFilter !== 'all' ? gradeFilter : undefined}
          defaultSubject={subjectFilter !== 'all' ? subjectFilter : undefined}
        />

        {/* ── VIEWER MODALS ── */}
        {viewingTest && (
          <TestViewerModal
            test={viewingTest}
            onClose={() => setViewingTest(null)}
          />
        )}

        {viewingSubmission && (
          <TestViewerModal
            submission={viewingSubmission}
            onClose={() => setViewingSubmission(null)}
          />
        )}

        {viewingWrittenTest && (
          <TestViewerModal
            onClose={() => setViewingWrittenTest(null)}
            test={{
              id: viewingWrittenTest.id,
              title: viewingWrittenTest.title,
              subject: viewingWrittenTest.subject,
              grade: String(viewingWrittenTest.grade),
              board_id: viewingWrittenTest.board || 'fbise',
              total_marks: viewingWrittenTest.total_marks,
              duration_minutes: viewingWrittenTest.duration_minutes,
              instructions: viewingWrittenTest.instructions,
              due_date: new Date().toISOString(),
              created_at: viewingWrittenTest.created_at,
              file_url: null,
            } as any}
          />
        )}

        {/* ── CONFIRM DELETE MODAL ── */}
        <ConfirmModal
          open={confirmDeleteOpen}
          autoCloseOnConfirm={false}
          onClose={() => {
            deleteInFlightRef.current = null;
            setConfirmDeleteOpen(false);
            setItemToDelete(null);
          }}
          onConfirm={executeDelete}
          title={
            itemToDelete?.force
              ? `Permanently delete "${itemToDelete?.title}"?`
              : `Delete "${itemToDelete?.title}"?`
          }
          description={
            itemToDelete?.warningNote ||
            'Are you sure you want to delete this test? If student submissions exist, you will be asked to confirm before anything is removed.'
          }
          confirmLabel={itemToDelete?.force ? 'Delete permanently' : 'Delete Test'}
          cancelLabel="Cancel"
          danger={true}
        />
      </div>
    </AdminShell>
  );
};

export default AdminTestsPage;
