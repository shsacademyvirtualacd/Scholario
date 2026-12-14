import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Award,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileCheck2,
  Loader2,
  Lock,
  PenTool,
  RefreshCw,
} from 'lucide-react';
import StudentShell from '../../components/student/StudentShell';
import { StudentPageHeader } from '../../components/student/shared/StudentPageHeader';
import { StudentBottomSheet } from '../../components/student/shared/StudentBottomSheet';
import StudentSubmissionPanel from '../../components/student/StudentSubmissionPanel';
import TestViewerModal from '../../components/common/TestViewerModal';
import PdfViewer from '../../components/ui/PdfViewer';
import { WrittenTestExamModal } from '../../components/student/WrittenTestExamModal';
import { useAuth } from '../../features/auth/AuthContext';
import {
  getApprovedScholarshipTests,
  getStudentScholarshipApplication,
  type ApprovedScholarshipTestsResponse,
} from '../../lib/scholarshipService';
import { getSubmissionsForStudent, downloadTestBlob } from '../../lib/db';
import { getWrittenSubmissions } from '../../lib/writtenTestService';
import { formatPKTDateTime } from '../../utils/pktUtils';
import type { TestPaper, TestSubmission } from '../../types';
import type { WrittenTest, WrittenSubmission } from '../../types/writtenTest';
import type { ScholarshipApplication } from '../../types/scholarship';

export const ScholarshipAreaPage: React.FC = () => {
  const { profile } = useAuth();
  const studentId = profile?.id || '';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [application, setApplication] = useState<ScholarshipApplication | null>(null);
  const [testsResponse, setTestsResponse] = useState<ApprovedScholarshipTestsResponse | null>(null);
  const [submissions, setSubmissions] = useState<TestSubmission[]>([]);
  const [writtenSubmissions, setWrittenSubmissions] = useState<WrittenSubmission[]>([]);

  const [selectedTest, setSelectedTest] = useState<TestPaper | null>(null);
  const [viewingTest, setViewingTest] = useState<TestPaper | null>(null);
  const [viewingSubmission, setViewingSubmission] = useState<TestSubmission | null>(null);
  const [activeWrittenExamTest, setActiveWrittenExamTest] = useState<WrittenTest | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const loadScholarshipData = useCallback(async (quiet = false) => {
    if (!studentId) return;
    if (quiet) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const [app, schTests, paperSubs, writtenSubs] = await Promise.all([
        getStudentScholarshipApplication(studentId).catch(() => null),
        getApprovedScholarshipTests(),
        getSubmissionsForStudent(studentId).catch(() => []),
        getWrittenSubmissions({ studentId }).catch(() => []),
      ]);

      setApplication(app);
      setTestsResponse(schTests);
      setSubmissions(paperSubs || []);
      setWrittenSubmissions(writtenSubs || []);

      if (schTests.tests.length > 0 && !selectedTest) {
        setSelectedTest(schTests.tests[0]);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load scholarship assessments.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [studentId, selectedTest]);

  useEffect(() => {
    loadScholarshipData(false);
  }, [studentId]);

  const submissionByTestId = useMemo(() => {
    const map = new Map<string, TestSubmission>();
    submissions.forEach((s) => map.set(s.test_id, s));
    return map;
  }, [submissions]);

  const writtenSubByTestId = useMemo(() => {
    const map = new Map<string, WrittenSubmission>();
    writtenSubmissions.forEach((s) => map.set(s.test_id, s));
    return map;
  }, [writtenSubmissions]);

  const handleDownloadPaper = async (test: TestPaper) => {
    setDownloadingId(test.id);
    try {
      await downloadTestBlob(test);
    } catch {
      if (test.file_url) {
        window.open(test.file_url, '_blank');
      }
    } finally {
      setDownloadingId(null);
    }
  };

  const paperTests = testsResponse?.tests || [];
  const writtenTests = testsResponse?.writtenTests || [];
  const hasUnlockedTests = paperTests.length > 0 || writtenTests.length > 0;
  const appStatus = testsResponse?.applicationStatus || application?.status || 'none';
  const discountPct = testsResponse?.discountPercentage ?? application?.applied_discount_percentage ?? 0;

  return (
    <StudentShell>
      <div className="space-y-6 max-w-6xl mx-auto pb-12">
        <StudentPageHeader
          title="Scholarship Portal"
          badge="PKT Scheduled"
          description="Track your merit scholarship status and access scheduled scholarship tests unlocked strictly in Pakistan Time (PKT)."
          action={
            <button
              type="button"
              onClick={() => loadScholarshipData(true)}
              disabled={loading || refreshing}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-neutral-900 dark:bg-amber-400 text-white dark:text-neutral-950 text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {refreshing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              <span>Refresh Schedule</span>
            </button>
          }
        />

        {/* Current PKT Server Time & Scholarship Status */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                Scholarship Status
              </span>
              {appStatus === 'verified' ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                  <CheckCircle2 size={13} /> Approved ({discountPct}% Waiver)
                </span>
              ) : appStatus === 'pending' ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                  <Clock size={13} /> Pending Review
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">
                  {appStatus === 'none' ? 'Not Applied' : appStatus}
                </span>
              )}
            </div>
            <p className="text-sm font-bold text-neutral-900 dark:text-white">
              {testsResponse?.eligible
                ? 'Your scholarship application is approved. Unlocked scholarship assessments appear below.'
                : appStatus === 'pending'
                  ? 'Your scholarship application is currently under admissions review.'
                  : 'Apply for a merit scholarship from your profile or tuition checkout to unlock scholarship assessments.'}
            </p>
            {!testsResponse?.eligible && (
              <div className="pt-1 flex flex-wrap gap-2">
                <Link
                  to="/student/profile"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400 text-neutral-950 text-xs font-extrabold"
                >
                  <Award size={14} />
                  <span>Go to Profile</span>
                </Link>
                <Link
                  to="/student/checkout"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-bold"
                >
                  <span>Tuition &amp; Fees</span>
                </Link>
              </div>
            )}
          </div>

          <div className="p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 space-y-2">
            <span className="text-xs font-bold uppercase tracking-wider text-neutral-500 block">
              Official Server Clock (Pakistan Standard Time)
            </span>
            <div className="flex items-center gap-2 text-base font-black text-neutral-900 dark:text-white">
              <Clock size={18} className="text-amber-500 shrink-0" />
              <span>{testsResponse?.serverNowPkt || formatPKTDateTime(new Date())}</span>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Scholarship tests unlock automatically when Pakistan Time reaches their scheduled start time.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="p-12 text-center bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 space-y-3">
            <Loader2 size={24} className="animate-spin mx-auto text-amber-500" />
            <p className="text-xs font-medium text-neutral-500">Checking Pakistan Time schedule…</p>
          </div>
        ) : error ? (
          <div className="p-6 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 flex items-start gap-3">
            <AlertCircle size={18} className="text-rose-600 shrink-0 mt-0.5" />
            <div className="space-y-2">
              <p className="text-sm font-bold text-rose-900 dark:text-rose-200">{error}</p>
              <button
                type="button"
                onClick={() => loadScholarshipData(true)}
                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold"
              >
                Retry
              </button>
            </div>
          </div>
        ) : !testsResponse?.eligible ? (
          <div className="p-10 text-center bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 space-y-2">
            <Lock size={28} className="mx-auto text-neutral-400" />
            <h2 className="text-base font-bold text-neutral-900 dark:text-white">
              Scholarship Tests Locked
            </h2>
            <p className="text-xs text-neutral-500 max-w-md mx-auto">
              Only students with an approved merit scholarship application can view scheduled scholarship assessments.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {testsResponse.upcomingCount > 0 && (
              <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 flex items-start gap-3">
                <Lock size={18} className="text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-900 dark:text-amber-200 space-y-1">
                  <div className="font-extrabold">
                    {testsResponse.upcomingCount} scheduled scholarship test{testsResponse.upcomingCount > 1 ? 's' : ''} locked until start time
                  </div>
                  {testsResponse.nextUnlockPkt && (
                    <div>
                      Next assessment opens on <strong>{testsResponse.nextUnlockPkt}</strong>.
                    </div>
                  )}
                </div>
              </div>
            )}

            {!hasUnlockedTests ? (
              <div className="p-10 text-center bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 space-y-2">
                <Calendar size={28} className="mx-auto text-amber-500" />
                <h2 className="text-base font-bold text-neutral-900 dark:text-white">
                  No Unlocked Scholarship Tests Right Now
                </h2>
                <p className="text-xs text-neutral-500 max-w-md mx-auto">
                  {testsResponse.upcomingCount > 0
                    ? `Please return at ${testsResponse.nextUnlockPkt} and click Refresh Schedule.`
                    : 'No scholarship tests have been scheduled for your grade/board yet.'}
                </p>
              </div>
            ) : (
              <div className="space-y-6">
                {/* Online Proctored Written Scholarship Tests */}
                {writtenTests.length > 0 && (
                  <div className="space-y-3">
                    <h2 className="text-sm font-black uppercase tracking-wider text-neutral-600 dark:text-neutral-300">
                      Proctored Scholarship Assessments ({writtenTests.length})
                    </h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {writtenTests.map((wt) => {
                        const existingSub = writtenSubByTestId.get(wt.id);
                        return (
                          <div
                            key={wt.id}
                            className="p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 space-y-3 flex flex-col justify-between"
                          >
                            <div className="space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300">
                                  Scholarship Exam
                                </span>
                                <span className="text-[11px] font-semibold text-neutral-500">
                                  {wt.duration_minutes} mins • {wt.total_marks} marks
                                </span>
                              </div>
                              <h3 className="text-base font-extrabold text-neutral-900 dark:text-white">
                                {wt.title}
                              </h3>
                              <p className="text-xs text-neutral-500">
                                {wt.subject} • Opened {formatPKTDateTime(wt.scheduled_at)}
                              </p>
                            </div>

                            <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-2">
                              {existingSub ? (
                                <span className="text-xs font-bold text-emerald-600 flex items-center gap-1">
                                  <CheckCircle2 size={14} /> Submitted ({existingSub.status})
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setActiveWrittenExamTest(wt)}
                                  className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-neutral-950 text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
                                >
                                  <PenTool size={14} />
                                  <span>Start Scholarship Assessment</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* PDF / Paper Scholarship Tests */}
                {paperTests.length > 0 && (
                  <div className="space-y-3">
                    <h2 className="text-sm font-black uppercase tracking-wider text-neutral-600 dark:text-neutral-300">
                      Scholarship Question Papers ({paperTests.length})
                    </h2>
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                      <div className="lg:col-span-5 space-y-3">
                        {paperTests.map((t) => {
                          const sub = submissionByTestId.get(t.id);
                          const isSelected = selectedTest?.id === t.id;
                          return (
                            <div
                              key={t.id}
                              onClick={() => setSelectedTest(t)}
                              className={`p-4 rounded-2xl border cursor-pointer transition-all space-y-2 ${
                                isSelected
                                  ? 'bg-white dark:bg-neutral-900 border-amber-400 ring-2 ring-amber-400/20'
                                  : 'bg-white dark:bg-neutral-900 border-neutral-200 dark:border-neutral-800'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-neutral-900 text-white dark:bg-amber-400 dark:text-neutral-950">
                                  {t.subject}
                                </span>
                                {sub && (
                                  <span className="text-[11px] font-bold text-emerald-600">
                                    {sub.status === 'graded' ? 'Graded' : 'Submitted'}
                                  </span>
                                )}
                              </div>
                              <h3 className="text-sm font-extrabold text-neutral-900 dark:text-white">
                                {t.title}
                              </h3>
                              <div className="text-[11px] text-neutral-500 flex flex-wrap items-center gap-2">
                                <span>{t.total_marks} Marks</span>
                                {t.scheduled_at && <span>• Opened: {formatPKTDateTime(t.scheduled_at)}</span>}
                              </div>
                              <div className="flex items-center gap-2 pt-1" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  onClick={() => setViewingTest(t)}
                                  className="px-3 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Eye size={13} /> View
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDownloadPaper(t)}
                                  disabled={downloadingId === t.id}
                                  className="px-3 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  {downloadingId === t.id ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />} Download
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="lg:col-span-7">
                        <StudentSubmissionPanel
                          selectedTest={selectedTest}
                          submission={selectedTest ? submissionByTestId.get(selectedTest.id) : undefined}
                          onOpenTestViewer={(t) => setViewingTest(t)}
                          onOpenSubmissionViewer={(s) => setViewingSubmission(s)}
                          onSubmissionSuccess={(newSub) =>
                            setSubmissions((prev) => [newSub, ...prev.filter((s) => s.test_id !== newSub.test_id)])
                          }
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <TestViewerModal test={viewingTest} onClose={() => setViewingTest(null)} />

        {viewingSubmission && (
          <StudentBottomSheet
            isOpen={Boolean(viewingSubmission)}
            onClose={() => setViewingSubmission(null)}
            title="Submitted Answer Sheet"
            subtitle={`Submitted on ${new Date(viewingSubmission.submitted_at).toLocaleString()}`}
            maxWidth="lg"
          >
            <div className="space-y-4">
              {viewingSubmission.file_url ? (
                viewingSubmission.file_type === 'image' || viewingSubmission.file_url.match(/\.(jpeg|jpg|png|webp|gif)/i) ? (
                  <img
                    src={viewingSubmission.file_url}
                    alt="Submitted Answer Sheet"
                    className="max-w-full max-h-[60vh] object-contain rounded-lg mx-auto"
                  />
                ) : (
                  <div className="w-full h-[65vh] rounded-xl overflow-hidden">
                    <PdfViewer
                      fileUrl={viewingSubmission.file_url}
                      downloadFileName={`ScholarshipAnswer_${viewingSubmission.id || 'submission'}.pdf`}
                      title="Submitted Answer Sheet"
                    />
                  </div>
                )
              ) : (
                <p className="text-xs text-neutral-500 py-8 text-center">Answer sheet preview unavailable.</p>
              )}
            </div>
          </StudentBottomSheet>
        )}

        {activeWrittenExamTest && (
          <WrittenTestExamModal
            isOpen={Boolean(activeWrittenExamTest)}
            test={activeWrittenExamTest}
            studentId={studentId}
            studentName={profile?.full_name || 'Student'}
            onClose={() => setActiveWrittenExamTest(null)}
            onSubmitSuccess={() => {
              setActiveWrittenExamTest(null);
              loadScholarshipData(true);
            }}
          />
        )}
      </div>
    </StudentShell>
  );
};

export default ScholarshipAreaPage;
