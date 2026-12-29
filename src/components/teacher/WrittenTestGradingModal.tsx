import { AnimatedDisclosure } from "../common/PortalMotion";
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Clock,
  CheckCircle2,
  AlertTriangle,
  Save,
  Maximize2,
  MessageSquare,
  Layers,
  Archive,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { toast } from 'sonner';
import { MathText } from '../common/MathText';
import { useAuth } from '../../features/auth/AuthContext';
import { useModalScrollLock } from '../../hooks/useModalScrollLock';
import {
  gradeWrittenSubmission,
  readAnswerPhoto,
  getRemainingGradingTime,
} from '../../lib/writtenTestService';
import { isSubjectAuthorizedForTeacher, type TeacherAssignedScope } from '../../lib/db';
import type {
  WrittenSubmission,
} from '../../types/writtenTest';

interface WrittenTestGradingModalProps {
  isOpen: boolean;
  submission: WrittenSubmission | null;
  teacherScope?: TeacherAssignedScope | null;
  onClose: () => void;
  onGraded: (updatedSubmission: WrittenSubmission) => void;
  onReviewInvalidated?: () => void;
}

export const WrittenTestGradingModal: React.FC<WrittenTestGradingModalProps> = ({
  isOpen,
  submission,
  teacherScope,
  onClose,
  onGraded,
  onReviewInvalidated,
}) => {
  const { profile } = useAuth();
  const [images, setImages] = useState<Record<string,string>>({});
  const [reloadPhotos, setReloadPhotos] = useState(0);
  useEffect(() => {
    setImages({});
    if (!submission || !isOpen || submission.status === 'graded') return;
    const abort = new AbortController();
    const urls:string[] = [];
    for (const ans of submission.answers) {
      const path = ans.photo_url || ans.photo_data_url;
      if (!path) continue;
      const key = submission.id + ':' + submission.answer_revision + ':' + path;
      const prepare = async () => {
        let url = path;
        if (path.startsWith('/api/exam-submissions/photo/')) {
          const blob = await readAnswerPhoto(path, submission.id, abort.signal);
          if (abort.signal.aborted) return;
          url = URL.createObjectURL(blob);
          urls.push(url);
        }
        const preview = new Image();
        preview.src = url;
        await preview.decode();
        if (!abort.signal.aborted) setImages(prev => ({...prev,[key]:url}));
      };
      void prepare().catch(() => {
        if (!abort.signal.aborted) setImages(prev => ({...prev,[key]:'failed'}));
      });
    }
    return () => { abort.abort(); urls.forEach(url => URL.revokeObjectURL(url)); };
  },[submission,isOpen,reloadPhotos]);
  const normRole = (profile?.role || '').toLowerCase();

  const isAuthorized = React.useMemo(() => {
    if (normRole !== 'teacher' || !teacherScope || !teacherScope.isAssigned) return true;
    return isSubjectAuthorizedForTeacher(submission?.subject, teacherScope, undefined, submission?.grade);
  }, [normRole, teacherScope, submission]);

  // Question grades state: question_id -> { marks, remarks }
  const [gradesMap, setGradesMap] = useState<
    Record<string, { marks: number; remarks: string }>
  >({});
  const [overallFeedback, setOverallFeedback] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);
  const [zoomedPhotoUrl, setZoomedPhotoUrl] = useState<string | null>(null);
  const [isScrolled, setIsScrolled] = useState<boolean>(false);
  const [expandedRemarks, setExpandedRemarks] = useState<Record<string, boolean>>({});

  // 24-hour grading window timer state
  const [expiryState, setExpiryState] = useState<{
    isExpired: boolean;
    remainingMs: number;
    formatted: string;
  }>({ isExpired: false, remainingMs: 86400000, formatted: '24h 00m' });

  useEffect(() => {
    if (!submission) return;

    // Initialize grades map with existing answers
    const initMap: Record<string, { marks: number; remarks: string }> = {};
    submission.answers
      .filter((ans) => (ans.question_type as string) !== 'mcq')
      .forEach((ans) => {
        const defMarks = ans.marks_awarded ?? 0;
        initMap[ans.question_id] = {
          marks: defMarks,
          remarks: ans.remarks || '',
        };
      });
    setGradesMap(initMap);
    setOverallFeedback(submission.teacher_feedback || '');
    setExpandedRemarks({});
    setZoomedPhotoUrl(null);

    // Check expiry
    const exp = getRemainingGradingTime(submission);
    setExpiryState(exp);

    const timer = setInterval(() => {
      setExpiryState(getRemainingGradingTime(submission));
    }, 1000);

    return () => clearInterval(timer);
  }, [submission]);

  useModalScrollLock(isOpen && Boolean(submission));

  if (!isOpen || !submission) return null;

  const isArchived = Boolean(submission.status === 'graded' || submission.photos_purged || submission.retention_status === 'archived');
  const isAutoExtended = submission.auto_extended === true;

  // Auto-calculated total score
  const totalCalculatedScore = Object.values(gradesMap).reduce(
    (sum, g) => sum + (Number(g.marks) || 0),
    0
  );

  const writtenAnswers = submission.answers.filter((a) => (a.question_type as string) !== 'mcq');

  const writtenCalculatedScore = writtenAnswers.reduce(
    (sum, a) => sum + (gradesMap[a.question_id]?.marks || 0),
    0
  );
  const writtenTotalMax = writtenAnswers.reduce((sum, a) => sum + (a.max_marks || 0), 0);

  const handleMarksChange = (questionId: string, maxMarks: number, valStr: string) => {
    let num = Number(valStr);
    if (isNaN(num)) num = 0;
    if (num < 0) num = 0;
    if (num > maxMarks) {
      toast.warning(`Maximum marks for this question is ${maxMarks}.`);
      num = maxMarks;
    }

    setGradesMap((prev) => ({
      ...prev,
      [questionId]: {
        marks: num,
        remarks: prev[questionId]?.remarks || '',
      },
    }));
  };

  const handleRemarksChange = (questionId: string, remarks: string) => {
    setGradesMap((prev) => ({
      ...prev,
      [questionId]: {
        marks: prev[questionId]?.marks || 0,
        remarks,
      },
    }));
  };

  const toggleRemarks = (questionId: string) => {
    setExpandedRemarks((prev) => ({
      ...prev,
      [questionId]: !prev[questionId],
    }));
  };

  const photosPending = submission.answers.some(ans => {
    const path = ans.photo_url || ans.photo_data_url;
    if (!path) return Boolean(ans.r2_key);
    const image = images[submission.id + ':' + submission.answer_revision + ':' + path];
    return !image || image === 'failed';
  });
  const handleSaveGrade = async () => {
    const current = getRemainingGradingTime(submission);
    if (current.isExpired) { setExpiryState(current); return; }
    if (photosPending || !submission.answer_revision || submission.status === 'graded') return;
    if (normRole !== 'teacher' && normRole !== 'admin') {
      toast.error('Only teachers and administrators are authorized to grade written submissions.');
      return;
    }

    if (!isAuthorized) {
      toast.error(`Unauthorized: Subject "${submission.subject}" is not assigned to your teacher profile.`);
      return;
    }

    setSaving(true);
    try {
      const perQuestionPayload = Object.entries(gradesMap).map(([qId, val]) => ({
        question_id: qId,
        marks_awarded: val.marks,
        remarks: val.remarks,
      }));

      const updated = await gradeWrittenSubmission(
        {
          submission_id: submission.id,
          answer_revision: submission.answer_revision,
          per_question_grades: perQuestionPayload,
          teacher_feedback: overallFeedback.trim(),
          graded_by: profile?.id || 'teacher',
          graded_by_name: profile?.full_name || 'Instructor',
        },
        {
          role: normRole,
          teacherScope: teacherScope || undefined,
          teacherId: profile?.id,
        }
      );

      toast.success('Assessment graded and final score published successfully!');
      onGraded(updated);
      onClose();
    } catch (err: any) {
      toast.error(err.message || 'Failed to submit grades.');
      if (/review|answer sheet changed|grade unconfirmed/i.test(String(err.message))) {
        onClose();
        onReviewInvalidated?.();
      }
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center p-1.5 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white rounded-2xl sm:rounded-3xl border border-[#E5E5E5] w-full max-w-5xl h-[94dvh] max-h-[94dvh] flex flex-col shadow-2xl overflow-hidden relative">
        {/* Top Header - Compact & Sticky, shrinks on scroll */}
        {isScrolled ? (
          <div className="px-4 py-2 border-b border-[#F0F0F0] flex items-center justify-between bg-white/95 backdrop-blur-xs shrink-0 transition-all sticky top-0 z-30 shadow-xs">
            <div className="flex items-center gap-2.5 truncate">
              <span className="font-black text-xs text-[#111111] truncate">
                {submission.student_name}
              </span>
              <span className="text-[11px] text-[#737373] hidden sm:inline truncate">
                • {submission.test_title || 'Assessment'}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-neutral-100 text-neutral-800">
                Score: {totalCalculatedScore}/{submission.total_marks}
              </span>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {writtenAnswers.length > 0 && !isArchived && (
                <div className="flex items-center gap-1 font-mono text-[11px] font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-lg border border-amber-200">
                  <Clock className="w-3 h-3" />
                  <span>{expiryState.formatted}</span>
                </div>
              )}
              <button
                onClick={onClose}
                className="p-1 text-[#737373] hover:text-[#111111] hover:bg-[#F5F5F5] rounded-lg transition-colors cursor-pointer"
              >
                <span className="text-xs font-semibold">Close</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="px-4 sm:px-6 py-2.5 border-b border-[#F0F0F0] flex items-center justify-between bg-white shrink-0 sticky top-0 z-30">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-800 shrink-0">
                {isArchived ? <Archive className="w-4 h-4" /> : <Layers className="w-4 h-4" />}
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-extrabold text-[#111111] text-xs sm:text-sm">
                    {isArchived ? 'Archived Assessment Record' : 'Grade Assessment'}: {submission.student_name}
                  </h3>
                  <span className="px-2 py-0.5 rounded-full text-[9px] font-bold tracking-wide uppercase bg-black text-amber-400">
                    {submission.test_type === 'unified'
                      ? 'Class Assessment'
                      : submission.test_type === 'short_question'
                      ? 'Short Question'
                      : 'Long Question'}
                  </span>
                  {isArchived ? (
                    <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-amber-100 text-amber-900 flex items-center gap-1">
                      <Archive className="w-2.5 h-2.5" />
                      Archived (Photos Purged)
                    </span>
                  ) : submission.status === 'graded' ? (
                    <span className="px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-emerald-100 text-emerald-800 flex items-center gap-1">
                      <CheckCircle2 className="w-2.5 h-2.5" />
                      Graded
                    </span>
                  ) : null}
                </div>
                <p className="text-[11px] text-[#737373]">
                  {submission.test_title || 'Assessment'} • {submission.subject} • Submitted on{' '}
                  {new Date(submission.submitted_at).toLocaleString()}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {writtenAnswers.length > 0 && !isArchived && (
                <div
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border whitespace-nowrap shrink-0 ${
                    expiryState.isExpired
                      ? 'bg-amber-50 text-amber-800 border-amber-300'
                      : 'bg-amber-50 text-amber-900 border-amber-200'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5 shrink-0" />
                  <span className="whitespace-nowrap">
                    {expiryState.isExpired
                      ? 'Grading window closed'
                      : `Grading Window: ${expiryState.formatted}`}
                  </span>
                </div>
              )}

              <button
                onClick={onClose}
                className="p-1.5 text-[#737373] hover:text-[#111111] hover:bg-[#F5F5F5] rounded-lg transition-colors cursor-pointer"
              >
                <span className="text-xs font-semibold">Close</span>
              </button>
            </div>
          </div>
        )}

        {/* Status Banners */}
        {isArchived ? (
          <div className="px-4 sm:px-6 py-2.5 bg-neutral-100 border-b border-neutral-200 text-neutral-800 text-xs flex items-start gap-2.5">
            <Archive className="w-4 h-4 shrink-0 text-neutral-700 mt-0.5" />
            <div>
              <p className="font-bold text-neutral-900">
                Permanent Academic Record (Storage Retention Policy Completed)
              </p>
              <p className="text-[11px] text-neutral-600 mt-0.5">
                This submission is closed for grading. Photo access is restricted.
              </p>
            </div>
          </div>
        ) : isAutoExtended && !expiryState.isExpired ? (
          <div className="px-4 sm:px-6 py-2 bg-amber-50 border-b border-amber-200 text-amber-900 text-xs flex items-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-700" />
            <span>
              <strong>Grading Safeguard Active:</strong> Window has been extended to ensure handwritten work is evaluated before retention cleanup.
            </span>
          </div>
        ) : null}

        {!isAuthorized && (
          <div className="px-4 sm:px-6 py-2.5 bg-rose-50 border-b border-rose-200 text-rose-900 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>
              <strong>Grading Restricted:</strong> Subject <span className="font-bold">"{submission.subject}"</span> is not assigned to your teacher profile. Only assigned instructors or administrators may evaluate and publish grades.
            </span>
          </div>
        )}

        {/* Main Body */}
        <div
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-5"
          onScroll={(e) => setIsScrolled(e.currentTarget.scrollTop > 20)}
        >
          {submission.answers.length === 0 ? (
            <div className="p-8 text-center rounded-2xl border border-[#E5E5E5] bg-[#FAFAFA]">
              <p className="text-xs font-bold text-[#111111]">No answer sheets were submitted for this assessment.</p>
            </div>
          ) : (
            <div className="space-y-5">
              {/* WRITTEN QUESTIONS (COMPACT, NO EMPTY BOXES) */}
              {writtenAnswers.length > 0 && (
                <div className="space-y-3 pt-1">
                  <div className="flex items-center justify-between pb-1 border-b border-[#F0F0F0]">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-amber-500" />
                      <h4 className="text-xs font-black uppercase tracking-wider text-[#111111]">
                        Short & Long Answer Questions (Teacher Evaluation)
                      </h4>
                    </div>
                    <span className="text-xs font-black text-amber-900 bg-amber-50 px-2.5 py-0.5 rounded-lg border border-amber-200">
                      Score: {writtenCalculatedScore} / {writtenTotalMax} Marks
                    </span>
                  </div>

                  <div className="space-y-3">
                    {writtenAnswers.map((ans, idx) => {
                      const currentGrade = gradesMap[ans.question_id] || { marks: 0, remarks: '' };
                      const path = ans.photo_url || ans.photo_data_url;
                      const hasPhoto = Boolean((path || ans.r2_key) && !isArchived);
                      const displayPhoto = path ? images[submission.id + ':' + submission.answer_revision + ':' + path] : 'failed';
                      const isExpanded = Boolean(expandedRemarks[ans.question_id] || currentGrade.remarks);

                      return (
                        <div
                          key={ans.question_id}
                          className="p-3 sm:p-4 rounded-2xl border border-[#E5E5E5] bg-white shadow-xs space-y-2.5"
                        >
                          {/* Question Header & Award Marks Directly Beside Text */}
                          <div className="flex items-start justify-between gap-4 border-b border-[#F0F0F0] pb-2">
                            <div className="space-y-1 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="px-2 py-0.5 rounded-md bg-[#111111] text-white text-[10px] font-black">
                                  Written Q#{idx + 1}
                                </span>
                                <span className="text-[11px] font-bold text-amber-800">
                                  Max Marks: {ans.max_marks}
                                </span>
                              </div>
                              <div className="text-xs sm:text-[13px] font-semibold text-[#111111] leading-relaxed pt-0.5">
                                <MathText text={ans.question_text} />
                              </div>
                            </div>

                            {/* Award Marks Box directly beside question text */}
                            <div className="shrink-0 flex items-center gap-2 bg-[#FAFAFA] px-3 py-1.5 rounded-xl border border-[#E5E5E5]">
                              <label className="text-xs font-bold text-[#111111]">Marks:</label>
                              {isArchived ? (
                                <span className="font-mono font-black text-sm text-[#111111]">
                                  {currentGrade.marks}
                                </span>
                              ) : (
                                <input
                                  type="number"
                                  min={0}
                                  max={ans.max_marks}
                                  step={0.5}
                                  value={currentGrade.marks}
                                  onChange={(e) =>
                                    handleMarksChange(ans.question_id, ans.max_marks, e.target.value)
                                  }
                                  className="w-14 h-7 text-center rounded-lg border border-[#D4D4D4] font-extrabold text-xs text-[#111111] bg-white focus:ring-2 focus:ring-[#111111]"
                                />
                              )}
                              <span className="text-xs text-[#737373]">/ {ans.max_marks}</span>
                            </div>
                          </div>

                          {/* Read-Only Archived Mode */}
                          {isArchived ? (
                            <div className="pt-1">
                              {currentGrade.remarks ? (
                                <div className="p-2.5 rounded-xl bg-[#FAFAFA] border border-[#E5E5E5] text-xs">
                                  <span className="font-bold text-[#737373] text-[10px] uppercase block">
                                    Teacher Remarks:
                                  </span>
                                  <p className="text-neutral-800 font-medium mt-0.5">{currentGrade.remarks}</p>
                                </div>
                              ) : (
                                <span className="text-[11px] text-neutral-400 italic">No remarks recorded</span>
                              )}
                            </div>
                          ) : hasPhoto ? (
                            /* When Photo Exists: Side-by-side photo + feedback */
                            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-1">
                              {/* Photo container */}
                              <div className="md:col-span-6 space-y-1">
                                <div className="text-[10px] font-bold uppercase tracking-wider text-[#737373] flex items-center justify-between">
                                  <span>Handwritten Answer Sheet</span>
                                  <button
                                    type="button"
                                    disabled={!displayPhoto || displayPhoto === 'failed'} onClick={() => setZoomedPhotoUrl(displayPhoto || null)}
                                    className="flex items-center gap-1 text-[10px] font-bold text-amber-800 hover:underline cursor-pointer"
                                  >
                                    <Maximize2 className="w-3 h-3" />
                                    Zoom Photo
                                  </button>
                                </div>

                                <div className="relative rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] overflow-hidden h-44 sm:h-52 flex items-center justify-center">
                          {displayPhoto === 'failed' ? <button type="button" onClick={() => setReloadPhotos(n => n+1)}>Photo unavailable. Retry</button> : displayPhoto ? (
                            <img src={displayPhoto} alt={'Answer for question ' + (idx + 1)} className="w-full h-full object-contain cursor-pointer" onClick={() => setZoomedPhotoUrl(displayPhoto)} />
                          ) : <span>Loading photo…</span>}
                                </div>
                              </div>

                              {/* Remarks */}
                              <div className="md:col-span-6 space-y-1">
                                <label className="text-[10px] font-bold uppercase tracking-wider text-[#737373] block">
                                  Question Remarks & Feedback
                                </label>
                                <textarea
                                  rows={6}
                                  value={currentGrade.remarks}
                                  onChange={(e) => handleRemarksChange(ans.question_id, e.target.value)}
                                  placeholder="Add specific corrections or notes on this answer..."
                                  className="w-full p-2.5 rounded-xl border border-[#E5E5E5] text-xs font-medium text-[#111111] bg-white focus:ring-2 focus:ring-[#111111] focus:outline-hidden resize-none"
                                />
                              </div>
                            </div>
                          ) : (
                            /* When NO Photo Exists: Collapse box and hide textarea by default! */
                            <div className="pt-0.5 space-y-2">
                              <div className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-[#FAFAFA] border border-dashed border-[#E5E5E5] text-xs">
                                <span className="text-[11px] text-[#737373] flex items-center gap-1.5">
                                  <span>⚠️ No photo uploaded by student</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => toggleRemarks(ans.question_id)}
                                  className="text-[11px] font-bold text-amber-800 hover:underline cursor-pointer flex items-center gap-1"
                                >
                                  {isExpanded ? (
                                    <>
                                      <span>Hide Remarks</span>
                                      <ChevronUp className="w-3 h-3" />
                                    </>
                                  ) : (
                                    <>
                                      <span>+ Add Question Remarks</span>
                                      <ChevronDown className="w-3 h-3" />
                                    </>
                                  )}
                                </button>
                              </div>

                              <AnimatedDisclosure open={isExpanded}>{() => (
<textarea
                                  rows={3}
                                  value={currentGrade.remarks}
                                  onChange={(e) => handleRemarksChange(ans.question_id, e.target.value)}
                                  placeholder="Add specific feedback for this question..."
                                  className="w-full p-2.5 rounded-xl border border-[#E5E5E5] text-xs font-medium text-[#111111] bg-white focus:ring-2 focus:ring-[#111111] focus:outline-hidden"
                                />
)}</AnimatedDisclosure>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Overall Feedback */}
          <div className="p-4 rounded-2xl border border-[#E5E5E5] bg-white shadow-xs space-y-1.5">
            <label className="text-xs font-extrabold uppercase tracking-wider text-[#111111] flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5 text-amber-700" />
              Overall Assessment Feedback for Student
            </label>
            {isArchived ? (
              <p className="text-xs font-medium text-neutral-800 p-2 bg-[#FAFAFA] rounded-xl border border-[#E5E5E5]">
                {overallFeedback || 'No overall feedback recorded.'}
              </p>
            ) : (
              <textarea
                rows={2}
                value={overallFeedback}
                onChange={(e) => setOverallFeedback(e.target.value)}
                placeholder="Constructive feedback, key strengths, and recommendations..."
                className="w-full p-2.5 rounded-xl border border-[#E5E5E5] text-xs font-medium text-[#111111] bg-white focus:ring-2 focus:ring-[#111111] focus:outline-hidden"
              />
            )}
          </div>
        </div>

        {/* Modal Footer with Auto-Calculated Combined Total & Save */}
        <div className="px-4 sm:px-6 py-3 border-t border-[#F0F0F0] bg-[#FAFAFA] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-4">
            <div className="flex items-baseline gap-1.5">
              <span className="text-xs font-bold text-[#737373]">Total:</span>
              <span className="text-xl font-black text-[#111111]">
                {totalCalculatedScore}
              </span>
              <span className="text-xs font-extrabold text-[#737373]">
                / {submission.total_marks} Marks
              </span>
            </div>
            <span className="text-xs font-black text-amber-700 bg-amber-50 px-2 py-0.5 rounded-lg border border-amber-200">
              ({Math.round((totalCalculatedScore / (submission.total_marks || 1)) * 100)}%)
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 h-8.5 rounded-lg border border-[#E5E5E5] text-xs font-bold text-[#737373] hover:text-[#111111] hover:bg-white transition-colors cursor-pointer whitespace-nowrap"
            >
              {isArchived ? 'Close Record' : 'Cancel'}
            </button>
            {!isArchived && (
              <button
                type="button"
                disabled={expiryState.isExpired || saving || !isAuthorized || photosPending || !submission.answer_revision || submission.status === 'graded'}
                onClick={handleSaveGrade}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 h-8.5 rounded-lg text-xs font-bold transition-all shadow-sm whitespace-nowrap ${
                  !isAuthorized
                    ? 'bg-neutral-200 text-neutral-400 cursor-not-allowed border border-neutral-300'
                    : 'bg-[#111111] text-white hover:bg-[#262626] cursor-pointer active:scale-95 disabled:opacity-50'
                }`}
              >
                <Save className="w-3.5 h-3.5 shrink-0" />
                <span>{expiryState.isExpired ? 'Grading closed' : !isAuthorized ? 'Grading Restricted' : !submission.answer_revision ? 'Refresh to review' : photosPending ? 'Waiting for photos' : saving ? 'Publishing...' : 'Publish Grade & Remarks'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Lightbox / Zoom Modal for Photo */}
        {zoomedPhotoUrl && (
          <div
            className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/90 backdrop-blur-xs"
            onClick={() => setZoomedPhotoUrl(null)}
          >
            <div className="relative max-w-5xl max-h-[90vh] flex flex-col items-center">
              <button
                type="button"
                onClick={() => setZoomedPhotoUrl(null)}
                className="absolute -top-10 right-0 p-2 text-white/80 hover:text-white cursor-pointer"
              >
                <span className="text-xs font-semibold">Close</span>
              </button>
              <img
                src={zoomedPhotoUrl}
                alt="Enlarged handwritten answer"
                className="max-h-[85vh] max-w-full object-contain rounded-xl shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              />
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
