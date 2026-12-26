import {parseTestDeadline} from '../../lib/testDeadline';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Search,
  BookOpen,
  FileCheck2,
  Filter,
  Headphones,
  PenTool,
  X,
  Calendar,
} from 'lucide-react';
import StudentShell from '../../components/student/StudentShell';
import { StudentPageHeader } from '../../components/student/shared/StudentPageHeader';
import { StudentBottomSheet } from '../../components/student/shared/StudentBottomSheet';
import { StudentListSkeleton } from '../../components/student/shared/StudentSkeleton';
import StudentTestCard from '../../components/student/StudentTestCard';
import StudentSubmissionPanel from '../../components/student/StudentSubmissionPanel';
import TestViewerModal from '../../components/common/TestViewerModal';
import PdfViewer from '../../components/ui/PdfViewer';
import { WrittenTestExamModal } from '../../components/student/WrittenTestExamModal';
import TestSessionsSection from '../../components/tests/TestSessionsSection';
import FbiseScheduleStudentPanel from '../../components/tests/FbiseScheduleStudentPanel';
import { IELTSListeningCenter } from '../../components/ielts/IELTSListeningCenter';
import { IELTSReadingCenter } from '../../components/ielts/IELTSReadingCenter';
import { IELTSWritingCenter } from '../../components/ielts/IELTSWritingCenter';
import {
  getTestsForStudent,
  getSubmissionsForStudent,
  getOfferingsForStudent,
} from '../../lib/db';
import {
  getWrittenTests,
  getWrittenSubmissions,
} from '../../lib/writtenTestService';
import { getEnrolledSubjectsForStudent } from '../../lib/taxonomy';
import { resolveStudentNormalizedStream } from '../../lib/fbiseScheduleImportService';
import { useAuth } from '../../features/auth/AuthContext';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';
import {
  StudentAssessmentRequestGate,
  emptyStudentAssessmentState,
  loadStudentAssessmentState,
  commitStudentAssessmentState,
  upsertStudentAttempt,
  isStudentAttemptAcknowledged,
} from '../../lib/studentTestRefresh';
import type { TestPaper, TestSubmission } from '../../types';
import type { WrittenTest, WrittenSubmission } from '../../types/writtenTest';

type StatusTab = 'todo' | 'submitted' | 'graded' | 'overdue';
type IeltsSectionTab = 'tests' | 'listening' | 'reading' | 'writing';

export const TestsPage: React.FC = () => {
  const { profile } = useAuth();
  // Never retain another profile's assessment records, selection, or modal.
  const scope = JSON.stringify([profile?.id, profile?.class_id, profile?.class?.grade,
    profile?.stream_id, profile?.stream_obj?.name, profile?.stream, profile?.board_id,
    typeof profile?.board === 'string' ? profile.board : profile?.board?.id, profile?.class?.board_id]);
  return <StudentTestsContent key={scope} />;
};

const StudentTestsContent: React.FC = () => {
  const { profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const studentId = profile?.id || '';
  const studentClassId = profile?.class_id || profile?.class?.id || null;
  const studentGrade = profile?.class?.grade || (profile as any)?.grade || '10';
  const studentStreamId = profile?.stream_id || profile?.stream_obj?.id || null;
  const studentStream = profile?.stream_obj?.name || (profile as any)?.stream || '';
  const sectionTab: 'test-sessions' | 'fbise-schedule' | 'tests' =
    searchParams.get('tab') === 'fbise-schedule'
      ? 'fbise-schedule'
      : searchParams.get('tab') === 'tests' || searchParams.get('tab') === 'class-test'
      ? 'tests'
      : 'test-sessions';
  const setSectionTab = (tab: 'test-sessions' | 'fbise-schedule' | 'tests') => {
    const next = new URLSearchParams(searchParams);
    if (tab === 'test-sessions') next.delete('tab');
    else next.set('tab', tab);
    setSearchParams(next);
  };
  const studentBoardId =
    profile?.board_id ||
    (typeof profile?.board === 'string' ? profile.board : profile?.board?.id) ||
    profile?.class?.board_id ||
    'fbise';

  const isIelts = useMemo(() => {
    const b = String(studentBoardId || '').toLowerCase();
    const g = String(studentGrade || '').toLowerCase();
    const s = String(studentStream || '').toLowerCase();
    return (
      b === 'ielts' ||
      g === 'ielts' ||
      s.includes('ielts') ||
      s === 'general training' ||
      s === 'academic'
    );
  }, [studentBoardId, studentGrade, studentStream]);

  const [ieltsTab, setIeltsTab] = useState<IeltsSectionTab>('tests');

  const [assessment, setAssessment] = useState(() => emptyStudentAssessmentState<any>());
  const [loading, setLoading] = useState(true);
  const gate = useRef(new StudentAssessmentRequestGate());
  const mounted = useRef(false);
  const confirmedStandard = useRef<TestSubmission[]>([]);
  const confirmedWritten = useRef<WrittenSubmission[]>([]);
  const [submissionReceipt, setSubmissionReceipt] = useState<{ testId: string; title: string } | null>(null);
  const unavailable = assessment.standardFailed;
  const writtenUnavailable = assessment.writtenFailed;
  const offerings = assessment.offerings;

  // Active status tab: 'todo' | 'submitted' | 'graded' | 'overdue'
  const [activeTab, setActiveTab] = useState<StatusTab>('todo');

  // Selected test for detail view
  const [selectedTestId, setSelectedTestId] = useState<string | null>(null);
  // Mobile detail screen toggle: true when viewing a selected test on small screens
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  // Filters
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [activeSubject, setActiveSubject] = useState<string>('All');
  const [testTypeFilter, setTestTypeFilter] = useState<'all' | 'written' | 'standard'>('all');
  const [searchTerm, setSearchTerm] = useState(searchParams.get('search') || '');

  // Modals & Viewers
  const [viewingTest, setViewingTest] = useState<TestPaper | null>(null);
  const [viewingSubmission, setViewingSubmission] = useState<TestSubmission | null>(null);

  // Keep standard papers and their history, and written papers and their
  // history, in atomic verified snapshots. A failed half cannot change status.
  const deadline = parseTestDeadline;
  const isWritten = (t: TestPaper) => ['short_question_proctored','long_question_proctored'].includes(String(t.file_type));
  const [activeWrittenExamTest, setActiveWrittenExamTest] = useState<WrittenTest | null>(null);
  const [startingWritten, setStartingWritten] = useState(false);

  const tests = useMemo(() => {
    const standard = (assessment.standard?.tests || []).filter(t => !isWritten(t));
    const written = (assessment.written?.tests || []).map(w => ({
      ...w, file_url:'', file_type:(w.type==='short_question'?'short_question_proctored':'long_question_proctored') as TestPaper['file_type'],
    })) as TestPaper[];
    return [...standard, ...written];
  }, [assessment.standard, assessment.written]);

  const writtenSubmissions = assessment.written?.submissions || [];
  const submissions = useMemo(() => {
    const standardTestIds = new Set((assessment.standard?.tests || []).filter(t => !isWritten(t)).map(t => t.id));
    const standard = (assessment.standard?.submissions || []).filter(s => standardTestIds.has(s.test_id));
    const written = (assessment.written?.submissions || []).map(w => ({
      ...w, file_url:'', file_type:(w.test_type==='short_question'?'short_written':'long_written') as TestSubmission['file_type'],
      marks_obtained:w.final_score, max_marks:w.total_marks,
    })) as TestSubmission[];
    return [...standard, ...written];
  }, [assessment.standard, assessment.written]);

  const fetchData = async () => {
    if (!studentId || !mounted.current) return;
    const version = gate.current.begin();
    setLoading(true);
    const result = await loadStudentAssessmentState({
      standardTests: () => getTestsForStudent(studentGrade, studentStream, studentBoardId, true),
      standardSubmissions: () => getSubmissionsForStudent(studentId, true),
      offerings: () => getOfferingsForStudent(studentId),
      writtenTests: () => getWrittenTests({ status: 'published' }),
      writtenSubmissions: () => getWrittenSubmissions({ studentId }),
    });
    if (!mounted.current || !gate.current.isCurrent(version)) return null;
    const recentStandard = confirmedStandard.current;
    const recentWritten = confirmedWritten.current;
    if (result.standard.ok) {
      const rows = result.standard.data.submissions;
      confirmedStandard.current = recentStandard.filter(receipt => !isStudentAttemptAcknowledged(rows, receipt));
    }
    if (result.written.ok) {
      const rows = result.written.data.submissions;
      confirmedWritten.current = recentWritten.filter(receipt => !isStudentAttemptAcknowledged(rows, receipt));
    }
    setAssessment(previous => commitStudentAssessmentState(previous, result, recentStandard, recentWritten));
    setLoading(false);
    return result;
  };

  useEffect(() => {
    mounted.current = true;
    void fetchData();
    return () => { mounted.current = false; gate.current.invalidate(); };
  }, [studentId, studentGrade, studentStream, studentBoardId]);

  useRealtimeTable({
    table: 'tests',
    debounceMs: 1500,
    onAny: fetchData,
  });

  useRealtimeTable({
    table: 'test_submissions',
    filter: studentId ? 'student_id=eq.' + studentId : undefined,
    debounceMs: 1500,
    onAny: fetchData,
  });

  useRealtimeTable({ table:'test_schedule_entries', debounceMs:1500, onAny:fetchData });
  useRealtimeTable({ table:'test_sessions', debounceMs:1500, onAny:fetchData });

  const submissionByTestId = useMemo(() => {
    const map = new Map<string, TestSubmission>();
    submissions.forEach(s => {
      const prior = map.get(s.test_id);
      if (!prior || Date.parse(s.submitted_at) > Date.parse(prior.submitted_at) ||
        (s.submitted_at === prior.submitted_at && s.status === 'graded')) map.set(s.test_id, s);
    });
    return map;
  }, [submissions]);

  const enrolledSubjects = useMemo(() => {
    return getEnrolledSubjectsForStudent(profile, offerings);
  }, [profile, offerings]);

  const effectiveStudentStream = useMemo(() => {
    return resolveStudentNormalizedStream(studentStream, enrolledSubjects);
  }, [studentStream, enrolledSubjects]);

  const subjectOptions = useMemo(() => {
    const set = new Set<string>(['All', ...enrolledSubjects]);
    tests.forEach((t) => t.subject && set.add(t.subject));

    return Array.from(set);
  }, [enrolledSubjects, tests]);

  // Standard Test categorized lists
  const [currentTime,setCurrentTime]=useState(Date.now);
  useEffect(()=>{const timer=window.setInterval(()=>setCurrentTime(Date.now()),1000);return ()=>window.clearInterval(timer);},[]);
  useEffect(()=>{
    if(!viewingTest||!viewingTest.scheduled)return;
    const fresh=tests.find(t=>t.id===viewingTest.id);
    if(!fresh||fresh.paper_access!=='open'||!(currentTime<=deadline(fresh.due_date))||unavailable)setViewingTest(null);
  },[currentTime,tests,viewingTest,unavailable]);
  const categorizedTests = useMemo(() => {
    const now = new Date(currentTime);

    const todo: TestPaper[] = [];
    const overdue: TestPaper[] = [];
    const submitted: TestPaper[] = [];
    const graded: TestPaper[] = [];

    tests.forEach((t) => {
      // A missing history is not evidence that a paper is pending. Only stale
      // confirmed submissions remain visible if this format failed to refresh.
      const statusUnverified = isWritten(t) ? writtenUnavailable : unavailable;
      if (statusUnverified && !submissionByTestId.has(t.id)) return;
      // Filter by subject
      if (
        activeSubject !== 'All' &&
        t.subject.toLowerCase().trim() !== activeSubject.toLowerCase().trim()
      ) {
        return;
      }
      // Filter by test type
      if (testTypeFilter !== 'all' && (testTypeFilter === 'written') !== isWritten(t)) return;
      // Filter by search term
      const q = searchTerm.toLowerCase().trim();
      if (
        q &&
        !t.title.toLowerCase().includes(q) &&
        !t.subject.toLowerCase().includes(q) &&
        !(t.teacher_name || '').toLowerCase().includes(q)
      ) {
        return;
      }

      const isPastDue = !(now.getTime() <= deadline(t.due_date));
      const sub = submissionByTestId.get(t.id);

      if (sub) {
        if (sub.status === 'graded') {
          graded.push(t);
        } else {
          submitted.push(t);
        }
      } else {
        if (isPastDue) {
          overdue.push(t);
        } else {
          todo.push(t);
        }
      }
    });

    return { todo, overdue, submitted, graded };
  }, [tests, submissionByTestId, activeSubject, testTypeFilter, searchTerm,currentTime, unavailable, writtenUnavailable]);

  // Active list based on selected StatusTab
  const activeTestsList = useMemo(() => {
    switch (activeTab) {
      case 'todo':
        return categorizedTests.todo;
      case 'overdue':
        return categorizedTests.overdue;
      case 'submitted':
        return categorizedTests.submitted;
      case 'graded':
        return categorizedTests.graded;
      default:
        return categorizedTests.todo;
    }
  }, [categorizedTests, activeTab]);

  const selectedTest = selectedTestId
    ? activeTestsList.find(t => t.id === selectedTestId) ?? null
    : activeTestsList[0] ?? null;
  const openLinkedPaper = async (id: string) => {
    // A newly published or newly linked paper may not have existed when this
    // page mounted. Request current server authorization and submission state.
    const fresh = await fetchData();
    if (!mounted.current) return;
    if (!fresh) { window.alert('Assessment refresh in progress. Please retry.'); return; }
    const standard = fresh.standard.ok ? fresh.standard.data : null;
    const written = fresh.written.ok ? fresh.written.data : null;
    const paper = standard?.tests.find(t => t.id === id) ?? written?.tests.find(t => t.id === id);
    if (!paper) {
      window.alert('This test is not open or could not be verified. Refresh or ask your teacher to check the paper link.');
      return;
    }
    const sub = standard?.submissions.find(s => s.test_id === id) ?? written?.submissions.find(s => s.test_id === id);
    if ('paper_access' in paper && paper.paper_access !== 'open' && !sub) {
      window.alert('This assessment is not currently open.');
      return;
    }
    setActiveTab(sub ? (sub.status === 'graded' ? 'graded' : 'submitted') : Date.now() <= deadline(paper.due_date) ? 'todo' : 'overdue');
    setActiveSubject('All');
    setTestTypeFilter('all');
    setSearchTerm('');
    setSelectedTestId(id);
    setSectionTab('tests');
    setMobileDetailOpen(true);
  };

  const currentSubmission = selectedTest
    ? submissionByTestId.get(selectedTest.id)
    : undefined;

  const handleSelectTest = (test: TestPaper) => {
    setSelectedTestId(test.id);
    setMobileDetailOpen(true);
  };

  const focusSubmittedPaper = (testId: string, status: string) => {
    setActiveTab(status === 'graded' ? 'graded' : 'submitted');
    setSelectedTestId(testId);
    setActiveSubject('All');
    setTestTypeFilter('all');
    setSearchTerm('');
    setMobileDetailOpen(true);
  };

  const handleSubmissionSuccess = (newSub: TestSubmission) => {
    if (!mounted.current || newSub.student_id !== studentId) return;
    gate.current.invalidate();
    confirmedStandard.current = upsertStudentAttempt(confirmedStandard.current, newSub);
    setAssessment(previous => ({
      ...previous,
      standard: previous.standard ? { ...previous.standard, submissions: upsertStudentAttempt(previous.standard.submissions, newSub) } : previous.standard,
    }));
    setSubmissionReceipt({ testId: newSub.test_id, title: tests.find(t => t.id === newSub.test_id)?.title || 'Assessment' });
    focusSubmittedPaper(newSub.test_id, newSub.status);
    void fetchData();
  };

  const handleWrittenSubmissionSuccess = (newSub: WrittenSubmission) => {
    if (!mounted.current || newSub.student_id !== studentId) return;
    gate.current.invalidate();
    confirmedWritten.current = upsertStudentAttempt(confirmedWritten.current, newSub);
    setAssessment(previous => ({
      ...previous,
      written: previous.written ? { ...previous.written, submissions: upsertStudentAttempt(previous.written.submissions, newSub) } : previous.written,
    }));
    setSubmissionReceipt({ testId: newSub.test_id, title: newSub.test_title || activeWrittenExamTest?.title || 'Written assessment' });
    focusSubmittedPaper(newSub.test_id, newSub.status);
    // Do not close the modal: its final "Assessment Submitted!" page must
    // remain visible until the student explicitly returns to tests.
    void fetchData();
  };

  const startWrittenExam = async (paper: TestPaper) => {
    if (startingWritten || loading || writtenUnavailable) return;
    setStartingWritten(true);
    try {
      const [fresh, freshHistory] = await Promise.all([
        getWrittenTests({ status:'published' }),
        getWrittenSubmissions({ studentId }),
      ]);
      if (!mounted.current) return;
      const alreadySubmitted = freshHistory.find(s => s.test_id === paper.id);
      if (alreadySubmitted) {
        gate.current.invalidate();
        confirmedWritten.current = upsertStudentAttempt(confirmedWritten.current, alreadySubmitted);
        setAssessment(previous => ({
          ...previous,
          written: previous.written ? { ...previous.written, submissions: upsertStudentAttempt(previous.written.submissions, alreadySubmitted) } : previous.written,
        }));
        focusSubmittedPaper(alreadySubmitted.test_id, alreadySubmitted.status);
        void fetchData();
        window.alert('This assessment has already been submitted.');
        return;
      }
      const exam = fresh.find(t => t.id === paper.id && t.status === 'published');
      if (!exam?.questions?.some(q => String(q.type) !== 'mcq') || !(Date.now() <= deadline(exam.due_date))) {
        window.alert('This paper is unavailable. Please check with your teacher.');
        return;
      }
      setActiveWrittenExamTest(exam);
    } catch {
      if (mounted.current) window.alert('Unable to verify the schedule and submission history. Please retry.');
    } finally {
      if (mounted.current) setStartingWritten(false);
    }
  };


  const hasActiveFilters = activeSubject !== 'All' || testTypeFilter !== 'all' || searchTerm.trim().length > 0;

  return (
    <StudentShell>
      {writtenUnavailable && <p role="alert">Written assessments temporarily unavailable; any existing results are last verified only. <button onClick={fetchData}>Retry</button></p>}
      {unavailable && <p role="alert">Class papers or submission history could not be loaded; any existing results are last verified only. <button onClick={fetchData}>Retry</button></p>}
      <div className="space-y-6 max-w-7xl mx-auto pb-[calc(4rem+env(safe-area-inset-bottom,0px))] sm:pb-12">
        {/* Header */}
        <StudentPageHeader
          title="Testing Center"
          description="View published test sessions, access assigned class tests, submit answer sheets, and review grading feedback."
        />

        {/* Primary Section Switcher: Class Tests vs Test Sessions */}
        <div className="portal-test-tabs flex items-center gap-1.5 p-1.5 bg-violet-50 border border-violet-200 rounded-2xl w-fit max-w-full overflow-x-auto no-scrollbar">
          <button
            type="button"
            id="student-tab-test-sessions"
            onClick={() => setSectionTab('test-sessions')}
            className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition-all cursor-pointer shrink-0 ${
              sectionTab === 'test-sessions'
                ? 'bg-violet-600 text-white shadow-xs'
                : 'text-slate-700 hover:text-violet-700 hover:bg-violet-100/70'
            }`}
          >
            <Calendar size={14} className={sectionTab === 'test-sessions' ? 'text-white' : 'text-violet-600'} />
            <span>Test Sessions</span>
          </button>
          <button
            type="button"
            id="student-tab-fbise-schedule"
            onClick={() => setSectionTab('fbise-schedule')}
            className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition-all cursor-pointer shrink-0 ${
              sectionTab === 'fbise-schedule'
                ? 'bg-violet-600 text-white shadow-xs'
                : 'text-slate-700 hover:text-violet-700 hover:bg-violet-100/70'
            }`}
          >
            <BookOpen size={14} className={sectionTab === 'fbise-schedule' ? 'text-white' : 'text-violet-600'} />
            <span>Test Schedule</span>
          </button>
          <button
            type="button"
            id="student-tab-class-tests"
            onClick={() => setSectionTab('tests')}
            className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition-all cursor-pointer shrink-0 ${
              sectionTab === 'tests'
                ? 'bg-violet-600 text-white shadow-xs'
                : 'text-slate-700 hover:text-violet-700 hover:bg-violet-100/70'
            }`}
          >
            <FileCheck2 size={14} className={sectionTab === 'tests' ? 'text-white' : 'text-violet-600'} />
            <span>Class Tests</span>
          </button>
        </div>

        {sectionTab === 'test-sessions' ? (
          <TestSessionsSection
            role="student"
            currentUserId={studentId}
            studentClassId={studentClassId}
            studentGrade={studentGrade}
            studentBoardId={studentBoardId}
            studentStreamId={studentStreamId}
            studentStream={effectiveStudentStream}
            studentSubjects={enrolledSubjects}
            onOpenLinkedTest={openLinkedPaper}
            onSelectArea={area => setSectionTab(area === 'schedule' ? 'fbise-schedule' : 'tests')}
          />
        ) : sectionTab === 'fbise-schedule' ? (
          <FbiseScheduleStudentPanel
            studentBoardId={studentBoardId}
            studentGrade={studentGrade}
            studentStream={effectiveStudentStream}
            studentSubjects={enrolledSubjects}
            onOpenLinkedTest={openLinkedPaper}
          />
        ) : (
        <>
        {/* IELTS Practice Studios Bar (shown only for IELTS students) */}
        {isIelts && (
          <div className="flex items-center gap-2 p-1.5 bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-2xl w-fit max-w-full overflow-x-auto no-scrollbar">
            {[
              { id: 'tests' as const, label: 'Class Tests', icon: FileCheck2 },
              { id: 'listening' as const, label: 'Listening Studio', icon: Headphones },
              { id: 'reading' as const, label: 'Reading Center', icon: BookOpen },
              { id: 'writing' as const, label: 'Writing Studio', icon: PenTool },
            ].map((item) => {
              const Icon = item.icon;
              const isActive = ieltsTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setIeltsTab(item.id)}
                  className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition-all cursor-pointer shrink-0 ${
                    isActive
                      ? 'bg-neutral-950 text-white dark:bg-amber-400 dark:text-neutral-950 shadow-xs'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-200/60 dark:hover:bg-neutral-800'
                  }`}
                >
                  <Icon size={14} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {isIelts && ieltsTab === 'listening' ? (
          <IELTSListeningCenter />
        ) : isIelts && ieltsTab === 'reading' ? (
          <IELTSReadingCenter />
        ) : isIelts && ieltsTab === 'writing' ? (
          <IELTSWritingCenter />
        ) : (
        <>
        {submissionReceipt && (
          <div role="status" className="p-4 border border-emerald-200 rounded-xl bg-emerald-50 text-emerald-800 flex items-center justify-between gap-3">
            <div><strong>Assessment submitted successfully.</strong> {submissionReceipt.title}</div>
            <button type="button" className="underline" onClick={() => setSubmissionReceipt(null)}>Dismiss</button>
          </div>
        )}
        {/* ── Toolbar: Search + Single "Filters" Button + Active Filter Chips ── */}
        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/90 dark:border-neutral-800 shadow-2xs space-y-3">
          <div className="flex items-center gap-3">
            {/* Search Input */}
            <div className="relative flex-1">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input
                type="text"
                placeholder="Search tests by title, subject, or teacher..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="min-h-[44px] w-full pl-10 pr-4 py-2 rounded-xl text-xs sm:text-sm bg-neutral-50 dark:bg-neutral-850 border border-neutral-200 dark:border-neutral-800 text-neutral-900 dark:text-white placeholder:text-neutral-400 focus:outline-hidden focus:ring-2 focus:ring-amber-400/50"
              />
            </div>

            {/* Single Filters Button */}
            <button
              type="button"
              onClick={() => setFilterModalOpen(true)}
              className="min-h-[44px] min-w-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-neutral-900 dark:text-white flex items-center gap-2 transition-colors cursor-pointer shrink-0"
            >
              <Filter size={15} />
              <span>Filters</span>
              {hasActiveFilters && (
                <span className="w-2 h-2 rounded-full bg-amber-500" />
              )}
            </button>
          </div>

          {/* Active Filter Chips */}
          {hasActiveFilters && (
            <div className="flex items-center gap-1.5 flex-wrap pt-1 text-xs">
              <span className="text-neutral-400 text-[11px] font-semibold">Active filters:</span>
              {activeSubject !== 'All' && (
                <button
                  type="button"
                  onClick={() => setActiveSubject('All')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-50 text-violet-700 border border-violet-200 text-[11px] font-bold cursor-pointer"
                >
                  <span>Subject: {activeSubject}</span>
                  <X size={12} />
                </button>
              )}
              {testTypeFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setTestTypeFilter('all')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 border border-neutral-300 dark:border-neutral-700 text-[11px] font-bold cursor-pointer"
                >
                  <span>Type: {testTypeFilter.toUpperCase()}</span>
                  <X size={12} />
                </button>
              )}
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 border border-neutral-300 dark:border-neutral-700 text-[11px] font-bold cursor-pointer"
                >
                  <span>Search: "{searchTerm}"</span>
                  <X size={12} />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setActiveSubject('All');
                  setTestTypeFilter('all');
                  setSearchTerm('');
                }}
                className="text-[11px] text-neutral-500 hover:text-neutral-900 underline ml-1 cursor-pointer"
              >
                Reset all
              </button>
            </div>
          )}
        </div>

        {/* ── Status Tabs with Counts: To do, Submitted, Graded, Overdue ── */}
        <div className="flex items-center gap-2 border-b border-neutral-200 dark:border-neutral-800 overflow-x-auto no-scrollbar hide-scrollbar snap-x snap-mandatory scroll-smooth w-full max-w-full pb-1 pr-6 sm:pr-0">
          {[
            { id: 'todo', label: 'To do', count: categorizedTests.todo.length },
            { id: 'submitted', label: 'Submitted', count: categorizedTests.submitted.length },
            { id: 'graded', label: 'Graded', count: categorizedTests.graded.length },
            { id: 'overdue', label: 'Overdue', count: categorizedTests.overdue.length },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => { setActiveTab(tab.id as StatusTab); setSelectedTestId(null); setMobileDetailOpen(false); }}
              className={`min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 whitespace-nowrap transition-all cursor-pointer shrink-0 snap-start ${
                activeTab === tab.id
                  ? 'bg-violet-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-violet-50 hover:text-violet-700'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-black ${
                  activeTab === tab.id
                    ? 'bg-white/20 text-white dark:bg-neutral-900/20 dark:text-neutral-950'
                    : tab.id === 'overdue' && tab.count > 0
                    ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                    : 'bg-neutral-200/70 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300'
                }`}
              >
                {loading && !assessment.standard && !assessment.written ? '—' : tab.count}
              </span>
            </button>
          ))}
        </div>

        {/* ── Main View: Side-by-Side on Desktop, List / Detail view on Mobile ── */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Test List (Visible on desktop always; on mobile only when NOT in mobile detail mode) */}
          <div
            className={`space-y-4 lg:col-span-5 ${
              mobileDetailOpen ? 'hidden lg:block' : 'block'
            }`}
          >
            <div className="flex items-center justify-between pb-1">
              <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">
                {loading && !assessment.standard && !assessment.written ? 'Loading assessments…' : (
                  <>{activeTestsList.length} {activeTestsList.length === 1 ? 'assessment' : 'assessments'} in {activeTab}{unavailable || writtenUnavailable ? ' (partial / last verified)' : ''}</>
                )}
              </span>
            </div>

            {loading && !assessment.standard && !assessment.written ? (
              <StudentListSkeleton rows={4} />
            ) : activeTestsList.length === 0 ? (
              <div className="p-8 rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-800 text-center space-y-2">
                <FileCheck2 size={32} className="mx-auto text-neutral-400" />
                <h4 className="text-sm font-bold text-neutral-900 dark:text-white">
                  {unavailable || writtenUnavailable ? 'Some assessments could not be loaded'
                    : hasActiveFilters ? 'No matching assessments'
                    : tests.length === 0
                    ? `No tests for Grade ${String(studentGrade).replace(/^(?:grade|class)\s*/i, '').trim() || studentGrade} yet`
                    : `No tests in "${activeTab}"`}
                </h4>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  {unavailable || writtenUnavailable ? 'Retry before checking your remaining work.'
                    : hasActiveFilters ? 'Clear filters to see all assessments in this tab.'
                    : tests.length === 0
                    ? 'Tests uploaded for your board and grade will appear here.'
                    : activeTab === 'overdue'
                    ? 'Great job! You have no overdue assessments.'
                    : activeTab === 'todo'
                    ? 'There are no upcoming assessments in this tab. Check Overdue for missed work.'
                    : 'No assessments currently match this status.'}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {activeTestsList.map((test) => (
                  <StudentTestCard
                    key={test.id}
                    test={test}
                    submission={submissionByTestId.get(test.id)}
                    isSelected={selectedTest?.id === test.id}
                    onSelect={handleSelectTest}
                    onView={(t) => isWritten(t) ? handleSelectTest(t) : t.paper_access === 'open' && (!t.scheduled || Date.now() <= deadline(t.due_date)) ? setViewingTest(t) : window.alert('This assessment paper is not open.')}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Right Column: Detail / Submission Panel (Visible on desktop; on mobile only when mobileDetailOpen is true) */}
          <div
            className={`lg:col-span-7 ${
              !mobileDetailOpen ? 'hidden lg:block' : 'block'
            }`}
          >
            {selectedTest && isWritten(selectedTest) ? (
              <section className="rounded-2xl p-5 border space-y-4">
                <button type="button" onClick={() => setMobileDetailOpen(false)} className="lg:hidden">Back to tests</button>
                <h3 className="font-semibold">{selectedTest.title}</h3>
                {currentSubmission || writtenSubmissions.some(s => s.test_id === selectedTest.id && s.student_id === studentId) ? (
                  <p>{currentSubmission?.status === 'graded' ? 'Graded' : 'Submitted'}</p>
                ) : !(Date.now() <= deadline(selectedTest.due_date)) ? <p>Submission window closed.</p> : (
                  <button type="button" className="bg-black text-white p-3 rounded-xl disabled:opacity-50" disabled={loading || writtenUnavailable || startingWritten} onClick={() => void startWrittenExam(selectedTest)}>{startingWritten ? 'Verifying assessment…' : 'Start written exam'}</button>
                )}
              </section>
            ) : (
            <StudentSubmissionPanel key={selectedTest?.id || 'empty'}
              selectedTest={selectedTest}
              submission={currentSubmission}
              submissionHistoryVerified={!!assessment.standard && !loading && !unavailable}
              onOpenTestViewer={(test) => { if (test.paper_access === 'open' && (!test.scheduled || Date.now() <= deadline(test.due_date))) setViewingTest(test); else window.alert('This assessment paper is not open.'); }}
              onOpenSubmissionViewer={(sub) => setViewingSubmission(sub)}
              onSubmissionSuccess={handleSubmissionSuccess}
              onBackToList={() => setMobileDetailOpen(false)}
            />
            )}
          </div>
        </div>
        </>
        )}
        </>
        )}
      </div>

      {/* ── Filters Bottom Sheet Modal ── */}
      <StudentBottomSheet
        isOpen={filterModalOpen}
        onClose={() => setFilterModalOpen(false)}
        title="Filter Assessments"
        subtitle="Filter by subject or assessment format"
      >
        <div className="space-y-4">
          {/* Subject Options */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-neutral-900 dark:text-white block">
              Subject
            </label>
            <div className="flex flex-wrap gap-2">
              {subjectOptions.map((sub) => (
                <button
                  key={sub}
                  type="button"
                  onClick={() => setActiveSubject(sub)}
                  className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    activeSubject === sub
                      ? 'bg-neutral-950 text-white dark:bg-amber-400 dark:text-neutral-950'
                      : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300'
                  }`}
                >
                  {sub}
                </button>
              ))}
            </div>
          </div>

          {/* Format Options */}
          <div className="space-y-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
            <label className="text-xs font-bold text-neutral-900 dark:text-white block">
              Assessment Format
            </label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'all', label: 'All Formats' },
                { id: 'standard', label: 'PDF Papers' },
                { id: 'written', label: 'Short & Long Qs' },
              ].map((fmt) => (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => setTestTypeFilter(fmt.id as any)}
                  className={`min-h-[44px] p-2 rounded-xl text-xs font-bold text-left px-3 transition-all cursor-pointer ${
                    testTypeFilter === fmt.id
                      ? 'bg-neutral-950 text-white dark:bg-amber-400 dark:text-neutral-950'
                      : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300'
                  }`}
                >
                  {fmt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="pt-3">
            <button
              type="button"
              onClick={() => setFilterModalOpen(false)}
              className="min-h-[44px] w-full py-2.5 bg-violet-600 hover:bg-violet-700 text-white font-black text-xs sm:text-sm rounded-xl transition-all cursor-pointer shadow-xs"
            >
              Apply Filters
            </button>
          </div>
        </div>
      </StudentBottomSheet>

      {/* Lightbox Question Paper Viewer */}
      <TestViewerModal test={viewingTest} onClose={() => setViewingTest(null)} />

      {/* Answer Sheet Viewer */}
      {viewingSubmission && (
        <StudentBottomSheet
          isOpen={Boolean(viewingSubmission)}
          onClose={() => setViewingSubmission(null)}
          title="Submitted Answer Sheet"
          subtitle={`Submitted on ${new Date(viewingSubmission.submitted_at).toLocaleString()}`}
          maxWidth="lg"
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between p-3 bg-neutral-50 dark:bg-neutral-850 rounded-xl text-xs">
              <span>Format: {viewingSubmission.file_type.toUpperCase()}</span>
              {viewingSubmission.marks_obtained !== null && (
                <span className="font-bold text-emerald-600">
                  Score: {viewingSubmission.marks_obtained} / {viewingSubmission.max_marks}
                </span>
              )}
            </div>
            {viewingSubmission.file_url ? (
              viewingSubmission.file_type === 'image' || viewingSubmission.file_url.match(/\.(jpeg|jpg|png|webp|gif)/i) ? (
                <div className="w-full flex items-center justify-center p-3 bg-neutral-100 dark:bg-neutral-900 rounded-xl">
                  <img
                    src={viewingSubmission.file_url}
                    alt="Submitted Answer Sheet"
                    className="max-w-full max-h-[60vh] object-contain rounded-lg"
                  />
                </div>
              ) : (
                <div className="w-full h-[65vh] rounded-xl overflow-hidden">
                  <PdfViewer
                    fileUrl={viewingSubmission.file_url}
                    downloadFileName={`AnswerSheet_${viewingSubmission.id || 'submission'}.pdf`}
                    title="Submitted Answer Sheet"
                  />
                </div>
              )
            ) : (
              <p className="text-xs text-neutral-500 py-8 text-center">
                Answer sheet preview is unavailable.
              </p>
            )}
          </div>
        </StudentBottomSheet>
      )}

      {/* Written Exam Modal */}
      {activeWrittenExamTest && (
        <WrittenTestExamModal
          isOpen={Boolean(activeWrittenExamTest)}
          test={activeWrittenExamTest}
          studentId={studentId}
          studentName={profile?.full_name || 'Student'}
          onClose={() => setActiveWrittenExamTest(null)}
          onSubmitted={handleWrittenSubmissionSuccess}
        />
      )}
    </StudentShell>
  );
};

export default TestsPage;
