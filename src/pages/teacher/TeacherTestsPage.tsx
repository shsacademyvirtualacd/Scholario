import CenterLayout from '../../components/tests/CenterLayout';
import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search, BookOpen, FileCheck2, GraduationCap, PenTool } from 'lucide-react';
import TeacherShell from '../../components/teacher/TeacherShell';
import TeacherTestCard from '../../components/teacher/TeacherTestCard';
import TeacherSubmissionsPanel from '../../components/teacher/TeacherSubmissionsPanel';
import TestViewerModal from '../../components/common/TestViewerModal';
import StudentResultsView from '../../components/tests/StudentResultsView';
import { TeacherIELTSWritingGrading } from '../../components/ielts/TeacherIELTSWritingGrading';
import {
  getTestsForTeacher,
  getOfferingsForTeacher,
  getTeacherAssignedScope,
  isSubjectAuthorizedForTeacher,
  type TeacherAssignedScope,
} from '../../lib/db';
import { useAuth } from '../../features/auth/AuthContext';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';
import type { TestPaper, TestSubmission, ClassOffering } from '../../types';

export const TeacherTestsPage: React.FC = () => {
  const { user, profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  // Tab navigation: 'class-test' vs 'student-results' vs 'ielts-writing'
  const rawTab = searchParams.get('tab');
  const activeTab: 'class-test' | 'student-results' | 'ielts-writing' =
    rawTab === 'ielts-writing' || rawTab === 'ielts'
      ? 'ielts-writing'
      : rawTab === 'student-results' || rawTab === 'results'
      ? 'student-results'
      : 'class-test';

  const setActiveTab = (tab: 'class-test' | 'student-results' | 'ielts-writing') => {
    const newParams = new URLSearchParams(searchParams);
    if (tab === 'class-test') {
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

  const fetchData = async () => {
    try {
      setLoading(true);
      const teacherId = profile?.id;
      const teacherEmail = user?.email || (profile as any)?.email;
      const teacherName = profile?.full_name;

      const [teacherTests, teacherOfferings, scope] = await Promise.all([
        getTestsForTeacher(teacherId, teacherEmail, teacherName),
        getOfferingsForTeacher(teacherId).catch(() => []),
        getTeacherAssignedScope(teacherId, teacherEmail, teacherName).catch(() => null),
      ]);

      setTests(teacherTests);
      setOfferings(teacherOfferings);
      setTeacherScope(scope);
      if (!selectedTestId && teacherTests.length > 0) {
        setSelectedTestId(teacherTests[0].id);
      }
    } catch (err) {
      console.error('Error fetching tests for teacher:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [profile?.id, user?.email, profile?.full_name]);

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
    const matchesGrade = gradeFilter === 'all' || t.grade === gradeFilter;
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

  const focusReview = () => {
    if(window.innerWidth<1024)requestAnimationFrame(()=>document.querySelector('.tc-grading')?.scrollIntoView({block:'start'}));
  };
  return (
    <TeacherShell>
      <div className="pb-[calc(4rem+env(safe-area-inset-bottom,0px))] sm:pb-12 space-y-6">
        <CenterLayout role="teacher" count={tests.length} busy={loading}
          writing={isIeltsAuthorized ? <TeacherIELTSWritingGrading isTeacher={true} teacherScope={teacherScope}/> : undefined}
          results={<StudentResultsView isTeacher={true} teacherOfferings={offerings} teacherId={profile?.id}
            teacherEmail={user?.email || (profile as any)?.email} teacherName={profile?.full_name}/>}>
          <div className="tc-filters tc-faculty">
            <label><span>Search</span><input type="search" value={searchTerm} onChange={e=>setSearchTerm(e.target.value)} placeholder="Title or subject"/></label>
            <label><span>Class</span><select value={gradeFilter} onChange={e=>setGradeFilter(e.target.value)}>
              <option value="all">All classes</option>
              {[...new Set(tests.map(t=>t.grade))].sort((a,b)=>String(a).localeCompare(String(b),'en',{numeric:true})).map(g=><option key={g} value={g}>{g}</option>)}
            </select></label>
            <label><span>Subject</span><select value={subjectFilter} onChange={e=>setSubjectFilter(e.target.value)}>
              <option value="all">All subjects</option>{distinctSubjects.map(sub=><option key={sub}>{sub}</option>)}
            </select></label>
          </div>
          {/* 2-Column Split-Panel Layout */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: Test Papers (5 Cols) */}
            <div className="lg:col-span-6 xl:col-span-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-[#111111] dark:text-neutral-100 flex items-center gap-2">
                  <span>Assigned papers</span>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#F5F5F5] dark:bg-neutral-800 text-[#737373] dark:text-neutral-300">
                    {filteredTests.length}
                  </span>
                </h3>
              </div>

              {loading && tests.length === 0 ? (
                <div className="space-y-3 animate-pulse">
                  {[1, 2, 3].map((n) => (
                    <div key={n} className="bg-white dark:bg-neutral-900 rounded-2xl border border-[#E5E5E5] dark:border-neutral-800 p-5 h-36" />
                  ))}
                </div>
              ) : filteredTests.length === 0 ? (
                <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-[#E5E5E5] dark:border-neutral-800 p-8 text-center shadow-xs">
                  <BookOpen size={36} className="mx-auto mb-2 text-[#A3A3A3]" />
                  <p className="text-sm font-bold text-[#111111] dark:text-neutral-100">No class tests found</p>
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
                      onSelect={(t) => {setSelectedTestId(t.id);focusReview()}}
                      onView={(t) => setViewingTest(t)}
                    />
                  ))}
                </div>
              )}
            </div>

            {/* Right Column: Submissions & Grading (7 Cols) */}
            <div className="tc-grading lg:col-span-6 xl:col-span-7 lg:sticky lg:top-4">
              <TeacherSubmissionsPanel key={selectedTest?.id || "empty"}
                selectedTest={selectedTest}
                onOpenTestViewer={(t) => setViewingTest(t)}
                onOpenSubmissionViewer={(s) => setViewingSubmission(s)}
              />
            </div>
          </div>
        </CenterLayout>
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
