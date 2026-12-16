import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, CheckCircle2, Loader2 } from 'lucide-react';
import Logo from '../../components/ui/Logo';
import { confirmPublicScholarshipApplication } from '../../lib/scholarshipService';

const ScholarshipConfirmPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const startedRef = useRef<string | null>(null);

  const [status, setStatus] = useState<'loading' | 'success' | 'error'>(token ? 'loading' : 'error');
  const [message, setMessage] = useState<string>(
    token ? 'Confirming your scholarship application…' : 'Missing confirmation token.'
  );
  const [details, setDetails] = useState<{
    applicant_name: string;
    applicant_email: string;
    board: string;
    class_grade: string;
    stream?: string | null;
    claimed_marks_percentage?: number;
  } | null>(null);

  useEffect(() => {
    if (!token) {
      setStatus('error');
      setMessage('This confirmation link is incomplete or missing its token.');
      return;
    }

    if (startedRef.current === token) return;
    startedRef.current = token;

    let active = true;
    void confirmPublicScholarshipApplication(token)
      .then((res) => {
        if (!active) return;
        setStatus('success');
        setMessage(res.message || 'Application received.');
        if (res.application) {
          setDetails(res.application);
        }
      })
      .catch((err: any) => {
        if (!active) return;
        setStatus('error');
        setMessage(err?.message || 'This confirmation link is invalid or has expired.');
      });

    return () => {
      active = false;
    };
  }, [token]);

  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-4 py-12 bg-[#FAFAFA] dark:bg-[#0D0D0D] text-[#111111] dark:text-white">
      <Link to="/" aria-label="Scholario Home">
        <Logo size="md" variant="full" />
      </Link>

      <div className="w-full max-w-lg mt-6 p-6 sm:p-8 rounded-3xl bg-white dark:bg-[#141416] border border-black/[0.08] dark:border-white/[0.08] text-center space-y-5 shadow-sm">
        {status === 'loading' && (
          <div role="status" className="space-y-3 py-6">
            <Loader2 size={28} className="animate-spin mx-auto text-[#F4C430]" />
            <h1 className="text-xl font-black">Confirming your application…</h1>
            <p className="text-sm text-[#737373]">Please wait a moment while we verify your email link.</p>
          </div>
        )}

        {status === 'success' && (
          <div className="space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center mx-auto">
              <CheckCircle2 size={28} />
            </div>
            <h1 className="text-2xl font-black">Application Received</h1>
            <p className="text-sm text-[#525252] dark:text-[#A3A3A3] leading-relaxed">
              {message}
            </p>

            {details && (
              <div className="p-4 rounded-2xl bg-[#FAFAFA] dark:bg-[#1A1A1D] border border-black/[0.06] dark:border-white/[0.08] text-left text-xs space-y-1.5">
                <div className="flex justify-between gap-2">
                  <span className="text-[#737373]">Applicant</span>
                  <span className="font-bold">{details.applicant_name}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#737373]">Email</span>
                  <span className="font-bold">{details.applicant_email}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#737373]">Academic Track</span>
                  <span className="font-bold uppercase">
                    {details.board} • Grade {details.class_grade}
                    {details.stream ? ` (${details.stream})` : ''}
                  </span>
                </div>
              </div>
            )}

            <p className="text-xs text-[#737373] leading-relaxed">
              Our admissions team will review your scholarship application and email you your portal login details if approved.
            </p>

            <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
              <Link
                to="/"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#F4C430] hover:bg-[#E5B520] text-[#111111] text-xs font-extrabold"
              >
                <span>Back to Scholario</span>
                <ArrowRight size={14} />
              </Link>
              <Link
                to="/login"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl border border-black/15 dark:border-white/15 text-xs font-bold"
              >
                Sign In
              </Link>
            </div>
          </div>
        )}

        {status === 'error' && (
          <div className="space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 flex items-center justify-center mx-auto">
              <AlertCircle size={28} />
            </div>
            <h1 className="text-xl font-black">Could Not Confirm Link</h1>
            <p role="alert" className="text-sm text-[#525252] dark:text-[#A3A3A3]">
              {message}
            </p>
            <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
              <Link
                to="/scholarship/apply"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#F4C430] hover:bg-[#E5B520] text-[#111111] text-xs font-extrabold"
              >
                <span>Submit Scholarship Application</span>
                <ArrowRight size={14} />
              </Link>
              <Link
                to="/login"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl border border-black/15 dark:border-white/15 text-xs font-bold"
              >
                Sign In
              </Link>
            </div>
          </div>
        )}
      </div>
    </main>
  );
};

export default ScholarshipConfirmPage;
