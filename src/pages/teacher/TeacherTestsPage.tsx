import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search, BookOpen, FileCheck2, GraduationCap, PenTool, Calendar } from 'lucide-react';
import TeacherShell from '../../components/teacher/TeacherShell';
import TeacherTestCard from '../../components/teacher/TeacherTestCard';
import TeacherSubmissionsPanel from '../../components/teacher/TeacherSubmissionsPanel';
import TestViewerModal from '../../components/common/TestViewerModal';
import StudentResultsView from '../../components/tests/StudentResultsView';
import TestSessionsSection from '../../components/tests/TestSessionsSection';
import FbiseScheduleTeacherPanel from '../../components/tests/FbiseScheduleTeacherPanel';
import { TeacherIELTSWritingGrading } from '../../components/ielts/TeacherIELTSWritingGrading';
import {
  getAllTests,
  getOfferingsForTeacher,
  getTeacherAssignedScope,
  isSubjectAuthorizedForTeacher,
  type TeacherAssignedScope,
} from '../../lib/db';
import { useAuth } from '../../features/auth/AuthContext';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';
import { FIXED_TEST_GRADE_CHIPS, normalizeGradeKey } from '../../lib/taxonomy';
import type { TestPaper, TestSubmission, ClassOffering } from '../../types';

export const TeacherTestsPage: React.FC = () => {
  const { profile } = useAuth();
  return <TeacherTestsPageContent key={profile?.id || 'no-teacher'} />;
};

const TeacherTestsPageContent: React.FC = () => {
  const { user, profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  // Tab navigation: 'test-sessions' (default) vs 'fbise-schedule' vs 'class-test' vs 'student-results' vs 'ielts-writing'
  const rawTab = searchParams.get('tab');
  const activeTab:
    | 'test-sessions'
    | 'fbise-schedule'
    | 'class-test'
    | 'student-results'
    | 'ielts-writing' =
    rawTab === 'fbise-schedule'
      ? 'fbise-schedule'
      : rawTab === 'ielts-writing' || rawTab === 'ielts'
      ? 'ielts-writing'
      : rawTab === 'class-test' || rawTab === 'tests'
      ? 'class-test'
      : rawTab === 'student-results' || rawTab === 'results'
      ? 'student-results'
      : 'test-sessions';

  const setActiveTab = (
    tab: 'test-sessions' | 'fbise-schedule' | 'class-test' | 'student-results' | 'ielts-writing'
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
  const [offerings, setOfferings] = useState<ClassOffering[]>([]);
  const [teacherScope, setTeacherScope] = useState<TeacherAssignedScope | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedTestId, setSelectedTestId] = useState<string | null>(null);
  const [viewingTest, setViewingTest] = useState<TestPaper | null>(null);
  const [viewingSubmission, setViewingSubmission] = useState<TestSubmission | null>(null);

  // Filters
  const [gradeFilter, setGradeFilter] = useState<string>('all');
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState(searchParams.get('search') || '');

  const [revision, setRevision] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const request = React.useRef(0);
  const fetchData = async () => {
    const version = ++request.current;
    try {
      setLoading(true);
      const teacherId = profile?.id;
      if (!teacherId) { setTests([]); setOfferings([]); setTeacherScope(null); setSelectedTestId(null); return; }
      const teacherEmail = user?.email || (profile as any)?.email;
      const teacherName = profile?.full_name;

      const [allTests, teacherOfferings, scope] = await Promise.all([
        getAllTests(true),
        getOfferingsForTeacher(teacherId).catch(() => []),
        getTeacherAssignedScope(teacherId, teacherEmail, teacherName, true),
      ]);

      if (version !== request.current) return;
      // The database has already intersected staff role, assigned class/subject,
      // and any explicit schedule assignment. Re-filtering on the independent
      // grade/subject matrix incorrectly hid an explicitly assigned examiner's paper.
      const teacherTests = allTests;
      setLoadFailed(false);
      setTests(teacherTests);
      setOfferings(teacherOfferings);
      setTeacherScope(scope);
      setSelectedTestId(previous=>teacherTests.some(t=>t.id===previous)?previous:teacherTests[0]?.id??null);
    } catch (err) {
      if (version === request.current) setLoadFailed(true);
      console.error('Error fetching tests for teacher:', err);
    } finally {
      if (version === request.current) setLoading(false);
    }
  };

  useEffect(() => {
    void fetchData();
    return () => { request.current++; };
  }, [profile?.id, user?.email, profile?.full_name]);

  useRealtimeTable({
    table: 'tests',
    debounceMs: 1500,
    onAny: () => fetchData(),
  });

  useRealtimeTable({
    table: 'test_submissions',
    debounceMs: 1500,
    onAny: () => { setRevision(n => n + 1); void fetchData(); },
  });

  // Extract distinct subjects from available tests
  const distinctSubjects = React.useMemo(() => {
    const s = new Set<string>();
    tests.forEach((t) => {
      if (t.subject) s.add(t.subject);
    });
    return Array.from(s).sort();
  }, [tests]);

  // Filter tests based on grade, subject, and search
  const filteredTests = tests.filter((t) => {
    const matchesGrade =
      gradeFilter === 'all' || normalizeGradeKey(t.grade) === normalizeGradeKey(gradeFilter);
    const matchesSubject = subjectFilter === 'all' || t.subject === subjectFilter;
    const q = searchTerm.toLowerCase();
    const matchesSearch =
      !q ||
      t.title.toLowerCase().includes(q) ||
      t.subject.toLowerCase().includes(q) ||
      (t.teacher_name || '').toLowerCase().includes(q) ||
      (t.instructions || '').toLowerCase().includes(q);

    return matchesGrade && matchesSubject && matchesSearch;
  });

  const selectedTest = filteredTests.find((t) => t.id === selectedTestId) || filteredTests[0] || null;

  // Strict subject authorization check: IELTS tools must only be shown to authorized IELTS instructors
  const isIeltsAuthorized = React.useMemo(() => {
    if (teacherScope && teacherScope.isAssigned) {
      if (teacherScope.hasIelts) return true;
      if (isSubjectAuthorizedForTeacher('IELTS Preparation', teacherScope)) return true;
      if (isSubjectAuthorizedForTeacher('IELTS Writing', teacherScope)) return true;
      if (isSubjectAuthorizedForTeacher('IELTS', teacherScope)) return true;
      return false;
    }
    if (offerings.length > 0) {
      return offerings.some((o) => {
        const bId = String(o.board || o.board_id || (o as any).class?.board_id || '').toLowerCase();
        const sName = String(o.subject_name || o.subject?.name || (typeof o.subject === 'string' ? o.subject : '')).toLowerCase();
        return bId.includes('ielts') || sName.includes('ielts');
      });
    }
    return false;
  }, [teacherScope, offerings]);

  // If current active tab is ielts-writing but teacher is not authorized, automatically reset to class-test
  useEffect(() => {
    if (!loading && activeTab === 'ielts-writing' && !isIeltsAuthorized) {
      setActiveTab('class-test');
    }
  }, [loading, activeTab, isIeltsAuthorized]);

  return (
    <TeacherShell>
      <div className="pb-[calc(4rem+env(safe-area-inset-bottom,0px))] sm:pb-12 space-y-6">
        {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-black text-[#1E1B2E] tracking-tight">Testing Center</h1>
          <p className="text-xs text-slate-600 mt-1">
            Manage assigned test sessions, evaluate class tests, and review student performance.
          </p>
        </div>
      </div>

      {/* Subsection Tab Switcher — Light Violet Boardly UI */}
      <div className="portal-test-tabs flex items-center gap-1.5 p-1.5 bg-violet-50 border border-violet-200 rounded-2xl w-fit max-w-full overflow-x-auto no-scrollbar mb-6" style={{ WebkitOverflowScrolling: 'touch' }}>
        <button
          onClick={() => setActiveTab('test-sessions')}
          className={`shrink-0 flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
            activeTab === 'test-sessions'
              ? 'bg-violet-600 text-white shadow-xs'
              : 'text-slate-700 hover:text-violet-700 hover:bg-violet-100/70'
          }`}
        >
          <Calendar size={15} className={activeTab === 'test-sessions' ? 'text-white' : 'text-violet-600'} />
          <span>Test Sessions</span>
        </button>

        <button
          onClick={() => setActiveTab('fbise-schedule')}
          className={`shrink-0 flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
            activeTab === 'fbise-schedule'
              ? 'bg-violet-600 text-white shadow-xs'
              : 'text-slate-700 hover:text-violet-700 hover:bg-violet-100/70'
          }`}
        >
          <BookOpen size={15} className={activeTab === 'fbise-schedule' ? 'text-white' : 'text-violet-600'} />
          <span>Scheduled Tasks</span>
        </button>

        <button
          onClick={() => setActiveTab('class-test')}
          className={`shrink-0 flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
            activeTab === 'class-test'
              ? 'bg-violet-600 text-white shadow-xs'
              : 'text-slate-700 hover:text-violet-700 hover:bg-violet-100/70'
          }`}
        >
          <FileCheck2 size={15} className={activeTab === 'class-test' ? 'text-white' : 'text-violet-600'} />
          <span>Class Test</span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
              activeTab === 'class-test' ? 'bg-white/20 text-white' : 'bg-violet-100 text-violet-700'
            }`}
          >
            {tests.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab('student-results')}
          className={`shrink-0 flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
            activeTab === 'student-results'
              ? 'bg-violet-600 text-white shadow-xs'
              : 'text-slate-700 hover:text-violet-700 hover:bg-violet-100/70'
          }`}
        >
          <GraduationCap size={15} className={activeTab === 'student-results' ? 'text-white' : 'text-violet-600'} />
          <span>Student Results</span>
          <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full whitespace-nowrap ${
            activeTab === 'student-results' ? 'bg-white/20 text-white' : 'bg-violet-100 text-violet-700 border border-violet-200'
          }`}>
            Grading
          </span>
        </button>

        {isIeltsAuthorized && (
          <button
            onClick={() => setActiveTab('ielts-writing')}
            className={`shrink-0 flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
              activeTab === 'ielts-writing'
                ? 'bg-violet-600 text-white shadow-xs'
                : 'text-slate-700 hover:text-violet-700 hover:bg-violet-100/70'
            }`}
          >
            <PenTool size={15} className={activeTab === 'ielts-writing' ? 'text-white' : 'text-violet-600'} />
            <span>IELTS Writing Reviews</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold whitespace-nowrap ${
              activeTab === 'ielts-writing' ? 'bg-white/20 text-white' : 'bg-violet-100 text-violet-700'
            }`}>
              Grading
            </span>
          </button>
        )}
      </div>

      {activeTab === 'test-sessions' ? (
        <TestSessionsSection
          role="teacher"
          currentUserId={profile?.id}
          teacherEmail={user?.email || (profile as any)?.email}
          teacherOfferings={offerings}
          onSelectArea={area => setActiveTab(area === 'schedule' ? 'fbise-schedule' : area === 'results' ? 'student-results' : 'class-test')}
        />
      ) : activeTab === 'fbise-schedule' ? (
        <FbiseScheduleTeacherPanel
          teacherUserId={profile?.id || user?.id || ''}
          teacherRecordId={profile?.id || null}
          availableTests={tests}
          teacherOfferings={offerings}
          teacherScope={teacherScope}
        />
      ) : activeTab === 'ielts-writing' && isIeltsAuthorized ? (
        <TeacherIELTSWritingGrading isTeacher={true} teacherScope={teacherScope} />
      ) : activeTab === 'student-results' ? (
        <StudentResultsView
          isTeacher={true}
          teacherOfferings={offerings}
          teacherId={profile?.id}
          teacherEmail={user?.email || (profile as any)?.email}
          teacherName={profile?.full_name}
        />
      ) : (
        <>
          {/* Filter & Search Bar */}
          {/* Filter & Search Bar */}
          <div className="flex flex-col lg:flex-row gap-3 items-stretch justify-between mb-6 bg-white dark:bg-neutral-900 p-4 border border-[#E5E5E5] dark:border-neutral-800 rounded-2xl shadow-xs">
            <div className="relative flex-1 min-w-0">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#A3A3A3]" />
              <input
                type="text"
                placeholder="Search tests by title or chapter..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full h-11 pl-9 pr-3 rounded-xl border border-[#E5E5E5] dark:border-neutral-700 bg-[#FAFAFA] dark:bg-neutral-800 text-xs font-semibold text-[#111111] dark:text-neutral-100 focus:outline-hidden focus:ring-1 focus:ring-[#111111]"
              />
            </div>

            <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap max-w-full min-w-0">
              {/* Grade Selector */}
              <div className="flex items-center gap-1 bg-[#FAFAFA] dark:bg-neutral-800 p-1 rounded-xl border border-[#E5E5E5] dark:border-neutral-700 overflow-x-auto no-scrollbar hide-scrollbar snap-x snap-mandatory scroll-smooth w-full sm:w-auto max-w-full pr-4 sm:pr-1 min-w-0">
                <span className="text-[11px] font-bold text-[#737373] dark:text-neutral-400 px-2 shrink-0">Grade:</span>
                {FIXED_TEST_GRADE_CHIPS.map((g) => (
                  <button
                    key={g}
                    onClick={() => setGradeFilter(g)}
                    className={`min-h-[38px] px-2.5 py-1 rounded-lg text-xs font-bold transition-all shrink-0 snap-start cursor-pointer ${
                      gradeFilter === g
                        ? 'bg-[#111111] dark:bg-violet-600 text-white dark:text-white shadow-xs'
                        : 'text-[#525252] dark:text-neutral-400 hover:text-[#111111] dark:hover:text-neutral-100'
                    }`}
                  >
                    {g === 'all' ? 'All' : `${g}th`}
                  </button>
                ))}
              </div>

              {/* Subject Dropdown */}
              <select
                value={subjectFilter}
                onChange={(e) => setSubjectFilter(e.target.value)}
                className="h-11 px-3 rounded-xl border border-[#E5E5E5] dark:border-neutral-700 bg-[#FAFAFA] dark:bg-neutral-800 text-xs font-semibold text-[#111111] dark:text-neutral-100 focus:outline-hidden shrink-0 cursor-pointer"
              >
                <option value="all">All Subjects</option>
                {distinctSubjects.map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* 2-Column Split-Panel Layout */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: Test Papers (5 Cols) */}
            <div className="lg:col-span-6 xl:col-span-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-[#111111] dark:text-neutral-100 flex items-center gap-2">
                  <span>Assigned Class Tests</span>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#F5F5F5] dark:bg-neutral-800 text-[#737373] dark:text-neutral-300">
                    {filteredTests.length}
                  </span>
                </h3>
              </div>

              {loadFailed && <div role="alert">Could not refresh tests. Existing data may be outdated. <button type="button" onClick={() => void fetchData()}>Retry</button></div>}
              {loadFailed && !tests.length ? null : loading && tests.length === 0 ? (
                <div className="space-y-3 animate-pulse">
                  {[1, 2, 3].map((n) => (
                    <div key={n} className="bg-white dark:bg-neutral-900 rounded-2xl border border-[#E5E5E5] dark:border-neutral-800 p-5 h-36" />
                  ))}
                </div>
              ) : filteredTests.length === 0 ? (
                <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-[#E5E5E5] dark:border-neutral-800 p-8 text-center shadow-xs">
                  <BookOpen size={36} className="mx-auto mb-2 text-[#A3A3A3]" />
                  <p className="text-sm font-bold text-[#111111] dark:text-neutral-100">
                    {gradeFilter !== 'all' ? `No tests for Grade ${gradeFilter} yet` : 'No class tests found'}
                  </p>
                  <p className="text-xs text-[#737373] dark:text-neutral-400 mt-1">
                    {searchTerm || gradeFilter !== 'all' || subjectFilter !== 'all'
                      ? 'Try clearing active filters to see more tests.'
                      : 'No class tests have been assigned to your subject roster yet. Tests uploaded and assigned by Admin will appear here.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-3 w-full">
                  {filteredTests.map((test) => (
                    <TeacherTestCard
                      key={test.id}
                      test={test}
                      isSelected={selectedTest?.id === test.id}
                      canDelete={false}
                      onSelect={(t) => setSelectedTestId(t.id)}
                      onView={(t) => setViewingTest(t)}
                    />
                  ))}
                </div>
              )}
            </div>

            {/* Right Column: Submissions & Grading (7 Cols) */}
            <div className="lg:col-span-6 xl:col-span-7 sticky top-4">
              <TeacherSubmissionsPanel revision={revision} key={selectedTest?.id || 'empty'}
                selectedTest={loadFailed ? null : selectedTest}
                onOpenTestViewer={(t) => setViewingTest(t)}
                onOpenSubmissionViewer={(s) => setViewingSubmission(s)}
              />
            </div>
          </div>
        </>
      )}

      {/* Lightbox Question Paper / Submission Viewer Modal */}
      <TestViewerModal
        test={viewingTest}
        submission={viewingSubmission}
        onClose={() => {
          setViewingTest(null);
          setViewingSubmission(null);
        }}
      />
      </div>
    </TeacherShell>
  );
};

export default TeacherTestsPage;
