import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Award,
  CheckCircle2,
  FileText,
  Loader2,
  Mail,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import Logo from '../../components/ui/Logo';
import { useAuth } from '../../features/auth/AuthContext';
import { BOARDS, getGradesForBoard, getStreamsForGrade } from '../../lib/taxonomy';
import {
  calculateDiscountForMarks,
  DEFAULT_SCHOLARSHIP_TIERS,
  submitPublicScholarshipApplication,
  uploadScholarshipProofFile,
} from '../../lib/scholarshipService';
import { validatePakistaniPhoneNumber } from '../../lib/phoneValidation';

const PublicScholarshipPage: React.FC = () => {
  const { session, profile } = useAuth();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('+92 ');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [suggestedFix, setSuggestedFix] = useState<string | null>(null);

  const [boardId, setBoardId] = useState('fbise');
  const grades = useMemo(() => getGradesForBoard(boardId), [boardId]);
  const [grade, setGrade] = useState(() => getGradesForBoard('fbise')[0]?.grade || '10');
  const streams = useMemo(() => getStreamsForGrade(grade, boardId), [grade, boardId]);
  const [stream, setStream] = useState(() => {
    const initialStreams = getStreamsForGrade('10', 'fbise');
    return initialStreams[0]?.name || 'Science';
  });

  const [isImprovement, setIsImprovement] = useState(false);
  const [claimedMarks, setClaimedMarks] = useState('');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofUrl, setProofUrl] = useState('');
  const [uploadingProof, setUploadingProof] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [alreadyRegisteredError, setAlreadyRegisteredError] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);

  const handleBoardChange = (nextBoard: string) => {
    setBoardId(nextBoard);
    const nextGrades = getGradesForBoard(nextBoard);
    const nextGrade = nextGrades[0]?.grade || '';
    setGrade(nextGrade);
    const nextStreams = getStreamsForGrade(nextGrade, nextBoard);
    setStream(nextStreams[0]?.name || '');
  };

  const handleGradeChange = (nextGrade: string) => {
    setGrade(nextGrade);
    const nextStreams = getStreamsForGrade(nextGrade, boardId);
    setStream(nextStreams[0]?.name || '');
  };

  const marksNum = parseFloat(claimedMarks);
  const eligibility = useMemo(
    () =>
      calculateDiscountForMarks(
        isNaN(marksNum) ? 0 : marksNum,
        boardId,
        DEFAULT_SCHOLARSHIP_TIERS,
        isImprovement
      ),
    [marksNum, boardId, isImprovement]
  );

  const handleProofSelect = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setProofFile(file);
    setUploadingProof(true);
    try {
      const res = await uploadScholarshipProofFile(file);
      setProofUrl(res.url);
    } catch (err: any) {
      setError(err?.message || 'Could not upload marksheet document.');
      setProofFile(null);
      setProofUrl('');
    } finally {
      setUploadingProof(false);
    }
  };

  const handlePhoneChange = (val: string) => {
    setPhone(val);
    if (!val.trim()) {
      setPhoneError('WhatsApp phone number is required.');
      setSuggestedFix(null);
      return;
    }
    const res = validatePakistaniPhoneNumber(val, true);
    setPhoneError(res.isValid ? null : res.error);
    setSuggestedFix(res.suggestedFix || null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setAlreadyRegisteredError(false);

    if (!fullName.trim() || fullName.trim().length < 2) {
      setError('Please enter your full name.');
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    const phoneRes = validatePakistaniPhoneNumber(phone, true);
    if (!phoneRes.isValid) {
      setPhoneError(phoneRes.error);
      setSuggestedFix(phoneRes.suggestedFix || null);
      setError(phoneRes.error || 'Enter a valid Pakistani mobile number.');
      return;
    }

    if (!boardId || !grade) {
      setError('Please select your educational board and grade.');
      return;
    }

    if (!isImprovement && (isNaN(marksNum) || marksNum < 60 || marksNum > 100)) {
      setError('Please enter a valid marks percentage between 60% and 100%, or select Improvement Candidate.');
      return;
    }

    setSubmitting(true);
    try {
      let finalProofUrl = proofUrl;
      if (!finalProofUrl && proofFile) {
        const up = await uploadScholarshipProofFile(proofFile);
        finalProofUrl = up.url;
        setProofUrl(up.url);
      }

      const result = await submitPublicScholarshipApplication({
        applicant_name: fullName.trim(),
        applicant_email: cleanEmail,
        phone: phoneRes.normalized,
        board: boardId,
        class_grade: grade,
        stream: stream || undefined,
        claimed_marks_percentage: isNaN(marksNum) ? (isImprovement ? 75 : 0) : marksNum,
        is_improvement: isImprovement,
        proof_document_url: finalProofUrl || undefined,
      });

      setSubmittedEmail(result.email || cleanEmail);
    } catch (err: any) {
      const msg = err?.message || 'Could not submit your scholarship application.';
      setError(msg);
      if (msg.toLowerCase().includes('already registered')) {
        setAlreadyRegisteredError(true);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#0D0D0D] text-[#111111] dark:text-white flex flex-col">
      <header className="w-full border-b border-black/[0.06] dark:border-white/[0.08] bg-white/80 dark:bg-[#141416]/80 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/" aria-label="Scholario Home">
            <Logo size="sm" variant="full" />
          </Link>
          <div className="flex items-center gap-3">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#737373] hover:text-[#111111] dark:hover:text-white transition-colors"
            >
              <ArrowLeft size={14} />
              <span>Home</span>
            </Link>
            <Link
              to={session ? (profile?.role === 'student' ? '/student/scholarship' : '/') : '/login'}
              className="px-4 py-2 rounded-xl bg-[#F4C430] hover:bg-[#E5B520] text-[#111111] text-xs font-extrabold transition-colors"
            >
              {session ? 'Go to Dashboard' : 'Sign In'}
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-8">
        <div className="text-center space-y-3 max-w-2xl mx-auto">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-100 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs font-bold">
            <Award size={14} className="text-[#D4A017]" />
            <span>Scholario Merit Scholarship Program</span>
          </div>
          <h1 className="text-2xl sm:text-4xl font-black tracking-tight">
            Apply for a Merit Scholarship
          </h1>
          <p className="text-sm text-[#737373] dark:text-[#A3A3A3] leading-relaxed">
            Earn up to a 60% tuition waiver across FBISE, Punjab, Sindh, KPK, Balochistan, O/A Levels, and IELTS.
            After submitting, confirm your email address so our admissions team can review your application.
          </p>
        </div>

        {/* Tier Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: '90%+ Marks', waiver: '60% Waiver', note: 'High Distinction' },
            { label: '80% – 89%', waiver: '40% Waiver', note: 'Distinction' },
            { label: '70% – 79%', waiver: '20% Waiver', note: 'Merit Scholar' },
            { label: 'Improvement', waiver: '50% Waiver', note: 'Verified Result' },
          ].map((t) => (
            <div
              key={t.label}
              className="p-3.5 rounded-2xl bg-white dark:bg-[#141416] border border-black/[0.08] dark:border-white/[0.08] text-center"
            >
              <div className="text-xs font-bold text-[#737373] dark:text-[#A3A3A3]">{t.label}</div>
              <div className="text-base font-black text-[#D4A017] mt-0.5">{t.waiver}</div>
              <div className="text-[11px] text-[#737373] mt-0.5">{t.note}</div>
            </div>
          ))}
        </div>

        {session ? (
          <div className="rounded-3xl bg-white dark:bg-[#141416] border border-amber-300 dark:border-amber-800 p-6 sm:p-8 text-center space-y-4">
            <ShieldCheck size={32} className="mx-auto text-[#D4A017]" />
            <h2 className="text-lg font-black">You are signed in as a Scholario user</h2>
            <p className="text-sm text-[#737373] dark:text-[#A3A3A3] max-w-lg mx-auto">
              Existing students apply directly from their student dashboard so your scholarship stays linked to your classes, tuition invoice, and scheduled scholarship tests.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <Link
                to={profile?.role === 'student' ? '/student/scholarship' : '/'}
                className="px-5 py-3 rounded-xl bg-[#F4C430] hover:bg-[#E5B520] text-[#111111] text-sm font-extrabold inline-flex items-center gap-2"
              >
                <span>Open Scholarship Dashboard</span>
                <ArrowRight size={15} />
              </Link>
              <Link
                to="/student/profile"
                className="px-5 py-3 rounded-xl border border-black/15 dark:border-white/15 text-sm font-bold hover:bg-black/5 dark:hover:bg-white/5"
              >
                Apply from Profile
              </Link>
            </div>
          </div>
        ) : submittedEmail ? (
          <div className="rounded-3xl bg-white dark:bg-[#141416] border border-emerald-300 dark:border-emerald-800 p-6 sm:p-10 text-center space-y-4 shadow-sm">
            <div className="w-14 h-14 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center mx-auto">
              <Mail size={26} />
            </div>
            <h2 className="text-xl sm:text-2xl font-black">Check your email to confirm</h2>
            <p className="text-sm text-[#525252] dark:text-[#A3A3A3] max-w-lg mx-auto leading-relaxed">
              We sent a confirmation link to <strong className="text-[#111111] dark:text-white">{submittedEmail}</strong>.
              Please open that email and click the confirmation button to finalize your scholarship application.
            </p>
            <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-xs text-amber-900 dark:text-amber-200 max-w-md mx-auto">
              Your application is only forwarded to admissions after you confirm your email address.
            </div>
            <div className="pt-2">
              <Link
                to="/"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#111111] dark:bg-white text-white dark:text-[#111111] text-xs font-bold"
              >
                Return to Home
              </Link>
            </div>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="rounded-3xl bg-white dark:bg-[#141416] border border-black/[0.08] dark:border-white/[0.08] p-6 sm:p-8 space-y-6 shadow-sm"
          >
            {error && (
              <div
                role="alert"
                className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200 text-sm space-y-2"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle size={18} className="shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                  <span className="font-semibold">{error}</span>
                </div>
                {alreadyRegisteredError && (
                  <div className="pl-7">
                    <Link
                      to="/login"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#F4C430] text-[#111111] text-xs font-extrabold"
                    >
                      <span>Sign In to Apply</span>
                      <ArrowRight size={13} />
                    </Link>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="sch-name" className="block text-xs font-bold mb-1.5">
                  Full Name *
                </label>
                <input
                  id="sch-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Ayesha Khan"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#1A1A1D] text-sm"
                />
              </div>

              <div>
                <label htmlFor="sch-email" className="block text-xs font-bold mb-1.5">
                  Email Address *
                </label>
                <input
                  id="sch-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="student@example.com"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#1A1A1D] text-sm"
                />
              </div>

              <div>
                <label htmlFor="sch-phone" className="block text-xs font-bold mb-1.5">
                  WhatsApp Phone (+92) *
                </label>
                <input
                  id="sch-phone"
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => handlePhoneChange(e.target.value)}
                  placeholder="+92 3001234567"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#1A1A1D] text-sm"
                />
                {phoneError && (
                  <div className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                    <span>{phoneError}</span>
                    {suggestedFix && (
                      <button
                        type="button"
                        onClick={() => handlePhoneChange(suggestedFix)}
                        className="ml-2 font-bold underline text-amber-700 dark:text-amber-300"
                      >
                        Use {suggestedFix}
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="sch-board" className="block text-xs font-bold mb-1.5">
                  Educational Board *
                </label>
                <select
                  id="sch-board"
                  value={boardId}
                  onChange={(e) => handleBoardChange(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#1A1A1D] text-sm"
                >
                  {BOARDS.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="sch-grade" className="block text-xs font-bold mb-1.5">
                  Grade / Class *
                </label>
                <select
                  id="sch-grade"
                  value={grade}
                  onChange={(e) => handleGradeChange(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#1A1A1D] text-sm"
                >
                  {grades.map((g) => (
                    <option key={g.grade} value={g.grade}>
                      {g.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="sch-stream" className="block text-xs font-bold mb-1.5">
                  Academic Stream / Group
                </label>
                {streams.length > 0 ? (
                  <select
                    id="sch-stream"
                    value={stream}
                    onChange={(e) => setStream(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#1A1A1D] text-sm"
                  >
                    {streams.map((s) => (
                      <option key={s.name} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id="sch-stream"
                    type="text"
                    value={stream}
                    onChange={(e) => setStream(e.target.value)}
                    placeholder="e.g. Science / General"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#1A1A1D] text-sm"
                  />
                )}
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-[#FAFAFA] dark:bg-[#1A1A1D] border border-black/[0.06] dark:border-white/[0.08] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex-1">
                  <label htmlFor="sch-marks" className="block text-xs font-bold mb-1.5">
                    Previous Exam Marks Percentage (%) {isImprovement ? '(Optional for Improvement)' : '*'}
                  </label>
                  <input
                    id="sch-marks"
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    required={!isImprovement}
                    value={claimedMarks}
                    onChange={(e) => setClaimedMarks(e.target.value)}
                    placeholder="e.g. 88.5"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#141416] text-sm font-mono"
                  />
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-bold pt-4 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={isImprovement}
                    onChange={(e) => setIsImprovement(e.target.checked)}
                    className="rounded text-[#F4C430] focus:ring-[#F4C430]"
                  />
                  <span>Improvement Candidate (50% Tier)</span>
                </label>
              </div>

              {eligibility.eligible ? (
                <div className="flex items-center gap-2 text-xs font-bold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl px-3.5 py-2.5">
                  <Sparkles size={15} className="shrink-0" />
                  <span>
                    Estimated Tier: {eligibility.discountPercentage}% Merit Tuition Waiver upon verification
                  </span>
                </div>
              ) : claimedMarks ? (
                <p className="text-xs text-[#737373]">
                  Standard merit tiers start at 70%+. Applications above 60% may still be reviewed for special merit tests.
                </p>
              ) : null}
            </div>

            <div>
              <label className="block text-xs font-bold mb-1.5">
                Result Card / Marksheet Proof (Optional — PDF or Image)
              </label>
              <label className="flex items-center justify-between gap-3 p-4 rounded-2xl border border-dashed border-black/20 dark:border-white/20 hover:border-[#F4C430] cursor-pointer transition-colors">
                <div className="flex items-center gap-3 min-w-0">
                  {uploadingProof ? (
                    <Loader2 size={18} className="animate-spin text-[#D4A017] shrink-0" />
                  ) : proofUrl ? (
                    <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
                  ) : (
                    <Upload size={18} className="text-[#737373] shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">
                      {uploadingProof
                        ? 'Uploading result card…'
                        : proofFile
                          ? proofFile.name
                          : 'Click to attach board result card or marksheet'}
                    </div>
                    <div className="text-[11px] text-[#737373]">
                      PNG, JPG, WebP, or PDF up to 10 MB
                    </div>
                  </div>
                </div>
                {proofUrl && <FileText size={16} className="text-emerald-600 shrink-0" />}
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  className="hidden"
                  onChange={(e) => handleProofSelect(e.target.files?.[0] || null)}
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={submitting || uploadingProof}
              className="w-full min-h-[48px] py-3.5 px-6 rounded-2xl bg-[#F4C430] hover:bg-[#E5B520] text-[#111111] font-extrabold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 size={17} className="animate-spin" />
                  <span>Submitting Application…</span>
                </>
              ) : (
                <>
                  <Award size={17} />
                  <span>Submit Scholarship Application</span>
                </>
              )}
            </button>
          </form>
        )}
      </main>
    </div>
  );
};

export default PublicScholarshipPage;
