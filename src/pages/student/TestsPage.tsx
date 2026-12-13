import CenterLayout from '../../components/tests/CenterLayout';
import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Search,
  BookOpen,
  FileCheck2,
  Filter,
  Headphones,
  PenTool,
  X,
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
import { useAuth } from '../../features/auth/AuthContext';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';
import type { TestPaper, TestSubmission } from '../../types';
import type { WrittenTest, WrittenSubmission } from '../../types/writtenTest';

type StatusTab = 'todo' | 'submitted' | 'graded' | 'overdue';
type IeltsSectionTab = 'tests' | 'listening' | 'reading' | 'writing';

export const TestsPage: React.FC = () => {
  const { profile } = useAuth();
  const [searchParams] = useSearchParams();
  const studentId = profile?.id || '';
  const studentGrade = profile?.class?.grade || (profile as any)?.grade || '10';
  const studentStream = profile?.stream_obj?.name || (profile as any)?.stream || '';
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

  const [tests, setTests] = useState<TestPaper[]>([]);
  const [submissions, setSubmissions] = useState<TestSubmission[]>([]);
  const [offerings, setOfferings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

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

  // Written tests
  const [writtenTests, setWrittenTests] = useState<WrittenTest[]>([]);
  const [writtenSubmissions, setWrittenSubmissions] = useState<WrittenSubmission[]>([]);
  const [activeWrittenExamTest, setActiveWrittenExamTest] = useState<WrittenTest | null>(null);

  const fetchData = async () => {
    if (!studentId) return;
    try {
      setLoading(true);
      const [
        fetchedTests,
        fetchedSubs,
        fetchedOffs,
        fetchedWrittenTests,
        fetchedWrittenSubs,
      ] = await Promise.all([
        getTestsForStudent(studentGrade, studentStream, studentBoardId),
        getSubmissionsForStudent(studentId),
        getOfferingsForStudent(studentId).catch(() => []),
        getWrittenTests({ status: 'published', grade: String(studentGrade) }).catch(() => []),
        getWrittenSubmissions({ studentId }).catch(() => []),
      ]);

      setTests(fetchedTests || []);
      setSubmissions(fetchedSubs || []);
      setOfferings(fetchedOffs || []);
      setWrittenTests(fetchedWrittenTests || []);
      setWrittenSubmissions(fetchedWrittenSubs || []);

      if (!selectedTestId && fetchedTests && fetchedTests.length > 0) {
        setSelectedTestId(fetchedTests[0].id);
      }
    } catch (err) {
      console.error('[TestsPage] Fetch error:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [studentId, studentGrade, studentStream, studentBoardId]);

  useRealtimeTable({
    table: 'tests',
    debounceMs: 1500,
    onAny: fetchData,
  });

  useRealtimeTable({
    table: 'test_submissions',
    debounceMs: 1500,
    onAny: fetchData,
  });

  const submissionByTestId = useMemo(() => {
    const map = new Map<string, TestSubmission>();
    submissions.forEach((s) => map.set(s.test_id, s));
    return map;
  }, [submissions]);

  const enrolledSubjects = useMemo(() => {
    return getEnrolledSubjectsForStudent(profile, offerings);
  }, [profile, offerings]);

  const normalize=(v:unknown)=>String(v||'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const eligibleWritten=writtenTests.filter(t=>t.status==='published' && String(t.grade)===String(studentGrade)
    && normalize(t.board_id || t.board || 'fbise')===normalize(studentBoardId)
    && (!t.stream || normalize(t.stream)==='all' || normalize(t.stream)===normalize(studentStream))
    && t.subject && enrolledSubjects.some(sub=>normalize(sub)===normalize(t.subject)));
  const subjectOptions = useMemo(() => {
    const set = new Set<string>(['All', ...enrolledSubjects]);
    tests.forEach((t) => t.subject && set.add(t.subject));
    eligibleWritten.forEach((t) => t.subject && set.add(t.subject));
    return Array.from(set);
  }, [enrolledSubjects, tests, eligibleWritten]);

  // Standard Test categorized lists
  const categorizedTests = useMemo(() => {
    const now = new Date();

    const todo: TestPaper[] = [];
    const overdue: TestPaper[] = [];
    const submitted: TestPaper[] = [];
    const graded: TestPaper[] = [];

    tests.forEach((t) => {
      // Filter by subject
      if (
        activeSubject !== 'All' &&
        t.subject.toLowerCase().trim() !== activeSubject.toLowerCase().trim()
      ) {
        return;
      }
      // Filter by test type
      if (testTypeFilter !== 'all' && testTypeFilter !== 'standard') {
        return;
      }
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

      const sub = submissionByTestId.get(t.id);
      const dueDate = new Date(t.due_date);
      dueDate.setHours(23, 59, 59, 999);
      const isPastDue = now.getTime() > dueDate.getTime();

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
  }, [tests, submissionByTestId, activeSubject, testTypeFilter, searchTerm]);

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

  const selectedTest = useMemo(() => {
    return activeTestsList.find((t) => t.id === selectedTestId) || activeTestsList[0] || null;
  }, [tests, selectedTestId, activeTestsList]);

  const writtenRows=eligibleWritten.filter(t=>testTypeFilter!=='standard' &&
    (activeSubject==='All'||normalize(t.subject)===normalize(activeSubject)) &&
    [t.title,t.subject,t.created_by_name].join(' ').toLowerCase().includes(searchTerm.toLowerCase().trim()))
    .map(test=>{
      const sub=writtenSubmissions.find(s=>s.student_id===studentId && s.test_id===test.id);
      const deadline=Date.parse(test.due_date.length===10 ? test.due_date+'T23:59:59+05:00':test.due_date);
      return {test,sub,status:sub?.status || (Date.now()>deadline?'overdue':'todo')};
    });
  const writtenList=writtenRows.filter(r=>r.status===activeTab);
  const currentSubmission = selectedTest
    ? submissionByTestId.get(selectedTest.id)
    : undefined;

  useEffect(()=>{setMobileDetailOpen(false)},[activeSubject,testTypeFilter,searchTerm]);
  const handleSelectTest = (test: TestPaper) => {
    setSelectedTestId(test.id);
    setMobileDetailOpen(true);
    if (window.innerWidth<1024) requestAnimationFrame(()=>document.querySelector('.tc-detail')?.scrollIntoView({block:'start'}));
  };

  const handleSubmissionSuccess = (newSub: TestSubmission) => {
    setActiveTab(newSub.status==='graded'?'graded':'submitted');
    setSubmissions((prev) => [newSub, ...prev.filter((s) => s.test_id !== newSub.test_id)]);
  };

  const hasActiveFilters = activeSubject !== 'All' || testTypeFilter !== 'all' || searchTerm.trim().length > 0;

  return (
    <StudentShell>
      <div className="space-y-6 max-w-7xl mx-auto pb-[calc(4rem+env(safe-area-inset-bottom,0px))] sm:pb-12">
        <CenterLayout role="student" count={tests.length+eligibleWritten.length} busy={loading}
          grade={String(studentGrade)} ielts={isIelts}>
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
        {/* ── Toolbar: Search + Single "Filters" Button + Active Filter Chips ── */}
        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/90 dark:border-neutral-800 shadow-2xs space-y-3">
          <div className="flex items-center gap-3">
            {/* Search Input */}
            <div className="relative flex-1">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input
                type="text"
                aria-label="Search by title, subject or teacher" placeholder="Search tests"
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
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 text-[11px] font-bold cursor-pointer"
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

        <div className="tc-status-list">
          {(['todo','submitted','graded','overdue'] as const).map((id,i)=>
            <button key={id} aria-pressed={activeTab===id} onClick={()=>{setActiveTab(id);setMobileDetailOpen(false)}}>
            {['To do','Submitted','Graded','Overdue'][i]}
            <strong>{categorizedTests[id].length+writtenRows.filter(r=>r.status===id).length}</strong></button>)}
        </div>
        {writtenList.length>0 && <div className={mobileDetailOpen ? "hidden lg:grid gap-3 md:grid-cols-2":"grid gap-3 md:grid-cols-2"}>
          {writtenList.map(({test:t,sub})=><article className="tc-written" key={t.id}>
            <span className="tc-status">{t.subject} · Written exam</span><h3>{t.title}</h3>
            <p className="tc-sub">{t.duration_minutes} min · {t.total_marks} marks · Due {new Date(t.due_date).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Karachi'})}</p>
            {sub ? <p className="tc-feedback">{sub.status==='graded' ? 'Score '+(sub.final_score ?? sub.written_score ?? '—')+' / '+t.total_marks : 'Submitted'} {sub.teacher_feedback || sub.general_feedback}</p>
            :activeTab==='todo'&&<button className="tc-publish" onClick={()=>setActiveWrittenExamTest(t)}>Open written test</button>}
          </article>)}
        </div>}
        {/* ── Main View: Side-by-Side on Desktop, List / Detail view on Mobile ── */}
        {(!writtenList.length || activeTestsList.length>0) && <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Test List (Visible on desktop always; on mobile only when NOT in mobile detail mode) */}
          <div
            className={`space-y-4 lg:col-span-5 ${
              mobileDetailOpen ? 'hidden lg:block' : 'block'
            }`}
          >
            <div className="flex items-center justify-between pb-1">
              <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">
                PDF papers · {activeTestsList.length}
              </span>
            </div>

            {loading ? (
              <StudentListSkeleton rows={4} />
            ) : activeTestsList.length === 0 ? (
              <div className="p-8 rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-800 text-center space-y-2">
                <FileCheck2 size={32} className="mx-auto text-neutral-400" />
                <h4 className="text-sm font-bold text-neutral-900 dark:text-white">
                  {hasActiveFilters?'No matching papers':({todo:'Nothing due right now',submitted:'No submissions yet',graded:'No grades yet',overdue:'No overdue tests'})[activeTab]}
                </h4>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  {hasActiveFilters ? 'Try a different subject, format or search term.' : activeTab === 'overdue'
                    ? 'Great job! You have no overdue assessments.'
                    : activeTab === 'todo'
                    ? 'Assigned class tests will appear here.'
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
                    onView={(t) => setViewingTest(t)}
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
            <StudentSubmissionPanel
              key={selectedTest?.id || 'empty'} selectedTest={selectedTest}
              submission={currentSubmission}
              onOpenTestViewer={(test) => setViewingTest(test)}
              onOpenSubmissionViewer={(sub) => setViewingSubmission(sub)}
              onSubmissionSuccess={handleSubmissionSuccess}
              onBackToList={() => setMobileDetailOpen(false)}
            />
          </div>
        </div>}
        </>
        )}
        </CenterLayout>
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
              className="min-h-[44px] w-full py-2.5 bg-amber-400 hover:bg-amber-300 text-neutral-950 font-black text-xs sm:text-sm rounded-xl transition-all cursor-pointer shadow-xs"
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
          onSubmitSuccess={() => {
            setActiveWrittenExamTest(null);
            setActiveTab('submitted');
            fetchData();
          }}
        />
      )}
    </StudentShell>
  );
};

export default TestsPage;
