import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import StudentShell from '../../components/student/StudentShell';
import { useAuth } from '../../features/auth/AuthContext';
import { useStudentSections } from '../../features/auth/StudentSectionsContext';
import { sendLiveExamLeave, supabase } from '../../lib/supabase';
import {
  getApprovedScholarshipTests,
  type ApprovedScholarshipTestsResponse,
} from '../../lib/scholarshipService';

type Exam = {
  state: 'unpublished' | 'upcoming' | 'ready' | 'running' | 'closed' | 'submitted';
  grade?: string;
  stream?: string;
  title?: string;
  opens?: string;
  closes?: string;
  now?: string;
  total?: number;
  seconds?: number;
  questionNo?: number;
  question?: string;
  answer?: string;
  deadline?: string;
  submittedAt?: string;
  reason?: 'left_exam' | 'second_session' | 'time' | 'student';
  score?: number | null;
  winner?: boolean;
};

type Action = 'status' | 'start' | 'save' | 'finish' | 'leave';

const pkTime = (value: string) =>
  new Date(value).toLocaleString('en-PK', {
    timeZone: 'Asia/Karachi',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

const box =
  'mx-auto max-w-3xl space-y-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 sm:p-8 text-neutral-900 dark:text-neutral-100';

const streamLabels: Record<string, string> = {
  'pre-medical': 'Pre-Medical',
  'pre-engineering': 'Pre-Engineering',
  ics: 'ICS',
  'computer-science': 'Computer Science',
  biology: 'Biology',
  general: 'General / Humanities',
  'general-science': 'General Science',
  commerce: 'Commerce (I.Com)',
  humanities: 'Humanities / Arts',
  statistics: 'Statistics',
  'ielts-academic': 'Academic',
  'ielts-general': 'General Training',
};

const button =
  'min-h-11 rounded-xl bg-neutral-900 dark:bg-[#F4C430] px-4 py-2 text-sm font-bold text-white dark:text-neutral-950 disabled:opacity-50';

export default function ScholarshipExamPage() {
  const { application, refresh } = useStudentSections();
  const { profile, session } = useAuth();
  const [motivation, setMotivation] = useState('');
  const [accept, setAccept] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState('');

  if (application?.status === 'approved') {
    return <LiveScholarshipExam key={profile?.id} />;
  }

  async function submit() {
    setSubmitting(true);
    setError('');
    try {
      if (!session?.access_token) throw new Error('Sign in to submit your application.');
      const response = await fetch('/api/scholarship/dashboard-application', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + session.access_token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ motivation, accept }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'This application could not be submitted.');
      setReceipt(
        data.emailAccepted
          ? 'Application submitted. Check your email for the receipt.'
          : 'Your application was saved, but the receipt could not be sent.'
      );
      setMotivation('');
      setAccept(false);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Try submitting again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <StudentShell>
      <section className={box}>
        <div className="text-xs font-bold uppercase tracking-widest text-amber-800 dark:text-amber-400">
          Scholario Scholarship
        </div>
        <h1 className="text-2xl font-black">Scholarship application</h1>
        <p className="text-sm text-neutral-700 dark:text-neutral-300">
          Apply for your grade and stream’s timed scholarship exam. The academy must approve your application before the test unlocks here. Applying does not buy tuition or booklets.
        </p>
        {application === undefined && <p role="status" className="text-sm">Checking your application…</p>}
        {application === null && (
          <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">
            Could not load your application. Refresh and try again.
          </p>
        )}
        {application?.grade && (
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 p-4 text-sm">
            <div>
              <dt className="font-bold">Applicant</dt>
              <dd>{profile?.full_name || 'Your student account'}</dd>
            </div>
            <div>
              <dt className="font-bold">Assigned paper</dt>
              <dd>
                {application.grade === 'IELTS' ? 'IELTS' : 'Grade ' + application.grade} · {application.stream}
              </dd>
            </div>
          </dl>
        )}
        {application?.status === 'pending' && (
          <p role="status" className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-4 text-sm text-amber-950 dark:text-amber-200">
            <strong>Application received.</strong> Your scholarship test unlocks after admissions approves you.
          </p>
        )}
        {application?.status === 'declined' && (
          <div role="status" className="rounded-xl bg-neutral-100 dark:bg-neutral-800 p-4 text-sm space-y-1">
            <strong>Application not approved.</strong>
            <p>{application.note || 'Contact the academy if you have questions about the decision.'}</p>
          </div>
        )}
        {application?.status === 'closed' && (
          <p className="text-sm text-neutral-700 dark:text-neutral-300">
            Applications for your assigned paper are closed or not open yet.
          </p>
        )}
        {application?.status === 'unassigned' && (
          <p className="text-sm text-neutral-700 dark:text-neutral-300">
            You need an assigned grade and stream before you can apply. Contact the academy if yours is missing.
          </p>
        )}
        {application?.status === 'ineligible' && (
          <p className="text-sm text-neutral-700 dark:text-neutral-300">
            Applications are only available to active Scholario students.
          </p>
        )}
        {application?.status === 'changed' && (
          <p className="text-sm text-neutral-700 dark:text-neutral-300">
            Your grade or stream changed. You need a new approval for the new paper.
          </p>
        )}
        {application?.canApply && (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <label className="block text-sm font-bold" htmlFor="sch-motivation">
              Why would you like to join the test session?
            </label>
            <textarea
              id="sch-motivation"
              required
              minLength={20}
              maxLength={600}
              rows={5}
              value={motivation}
              onChange={(event) => setMotivation(event.target.value)}
              className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 p-3 text-sm"
              aria-describedby="sch-app-hint"
            />
            <p id="sch-app-hint" className="text-xs text-neutral-600 dark:text-neutral-400">
              20–600 characters. Don’t include ID numbers or private financial information.
            </p>
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                required
                checked={accept}
                onChange={(event) => setAccept(event.target.checked)}
                className="mt-1 size-4 accent-[#F4C430]"
              />
              <span>
                I understand that approval is required, questions are timed, and leaving the exam can submit my attempt.
              </span>
            </label>
            <button
              className={button}
              disabled={submitting || !accept || motivation.trim().length < 20}
            >
              {submitting ? 'Submitting…' : 'Submit application'}
            </button>
          </form>
        )}
        {receipt && (
          <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">
            {receipt}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">
            {error}
          </p>
        )}
        <button
          type="button"
          className="min-h-11 text-sm font-semibold underline"
          onClick={() => void refresh()}
          disabled={submitting}
        >
          Refresh application status
        </button>
        <ScheduledMeritTestsNotice />
      </section>
    </StudentShell>
  );
}

function LiveScholarshipExam() {
  const seat = useRef(crypto.randomUUID()).current;
  const { session } = useAuth();
  const tokenRef = useRef(session?.access_token);
  tokenRef.current = session?.access_token;
  const { sections, refresh } = useStudentSections();
  const [exam, setExam] = useState<Exam>();
  const [answer, setAnswer] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [clock, setClock] = useState(Date.now);
  const offset = useRef(0);
  const current = useRef<{ exam?: Exam; answer: string }>({ answer: '' });
  const saved = useRef('');
  const cadence = useRef<number | undefined>(undefined);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const leaving = useRef(false);

  const request = useCallback(
    async (operation: Action) => {
      const snapshot = current.current;
      const canWrite = ['save', 'finish', 'leave'].includes(operation) && snapshot.exam?.state === 'running';
      // Serial requests prevent a delayed autosave response from overwriting a newer local answer.
      const run = async () => {
        if (operation === 'save' && snapshot.exam?.questionNo !== current.current.exam?.questionNo) return;
        const { data, error } = await (supabase as any)
          .rpc('sch_live_exam', {
            operation,
            seat_id: seat,
            question_no: canWrite ? snapshot.exam?.questionNo ?? null : null,
            answer_text: canWrite ? snapshot.answer : null,
          })
          .abortSignal(AbortSignal.timeout(5000));
        if (error) {
          throw new Error(error.code === 'PGRST202' ? 'The live scholarship test isn’t available yet.' : error.message);
        }
        const next: Exam = data;
        if (next.now) offset.current = Date.parse(next.now) - Date.now();
        const before = current.current;
        if (next.questionNo !== before.exam?.questionNo || next.state !== before.exam?.state) {
          before.answer = next.answer || '';
          saved.current = before.answer;
          setAnswer(before.answer);
        } else if (operation === 'save') {
          saved.current = snapshot.answer;
        }
        current.current = { exam: next, answer: before.answer };
        setClock(Date.now());
        setExam(next);
        if (operation === 'save' || operation === 'status') setNotice('');
        if (next.winner) void refresh();
      };
      const pending = queue.current.catch(() => {}).then(run);
      queue.current = pending;
      try {
        await pending;
      } catch (err) {
        setNotice(
          (err instanceof Error ? err.message : 'Could not connect.') +
            ' If you’re in the exam, the timer keeps running.'
        );
      }
    },
    [seat, refresh]
  );

  useEffect(() => {
    void request('status');
  }, [request]);

  useEffect(() => {
    if (exam?.state !== 'running') return;
    const id = window.setInterval(() => {
      setClock(Date.now());
      if (
        current.current.exam?.state === 'running' &&
        current.current.exam.deadline &&
        Date.now() + offset.current >= Date.parse(current.current.exam.deadline) &&
        !cadence.current
      ) {
        cadence.current = window.setTimeout(() => {
          cadence.current = undefined;
        }, 1100);
        void request('status');
      }
    }, 250);
    return () => clearInterval(id);
  }, [exam?.state, request]);

  useEffect(() => {
    if (exam?.state !== 'running' || answer === saved.current) return;
    const id = window.setTimeout(() => {
      void request('save');
    }, 350);
    return () => clearTimeout(id);
  }, [answer, exam?.questionNo, exam?.state, request]);

  useEffect(() => {
    if (exam?.state !== 'running') return;
    let blurTimer: number | undefined;
    function leave() {
      const token = tokenRef.current;
      if (!token || leaving.current || current.current.exam?.state !== 'running') return;
      leaving.current = true;
      const { exam: snapExam, answer: snapAnswer } = current.current;
      setNotice('You left the exam. Submitting your saved answers…');
      void sendLiveExamLeave(token, seat, snapExam?.questionNo, snapAnswer)
        .then((response) => {
          if (!response.ok) throw new Error();
          return request('status');
        })
        .catch(() => request('leave'))
        .finally(() => {
          leaving.current = false;
        });
    }
    const hidden = () => {
      if (document.visibilityState === 'hidden') leave();
    };
    const blur = () => {
      blurTimer = window.setTimeout(() => {
        if (!document.hasFocus()) leave();
      }, 700);
    };
    const focus = () => {
      clearTimeout(blurTimer);
      void request('status');
    };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', leave);
    window.addEventListener('blur', blur);
    window.addEventListener('focus', focus);
    return () => {
      clearTimeout(blurTimer);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('blur', blur);
      window.removeEventListener('focus', focus);
      const token = tokenRef.current;
      if (token && current.current.exam?.state === 'running' && !leaving.current) {
        const snapshot = current.current;
        void sendLiveExamLeave(token, seat, snapshot.exam?.questionNo, snapshot.answer).catch(() => {});
      }
    };
  }, [exam?.state, seat, request]);

  const remaining = exam?.deadline
    ? Math.max(0, Math.ceil((Date.parse(exam.deadline) - clock - offset.current) / 1000))
    : 0;
  const countdown = Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0');

  async function confirmed(action: 'start' | 'finish') {
    setBusy(true);
    try {
      await request(action);
    } finally {
      setBusy(false);
    }
  }

  return (
    <StudentShell>
      <section className={box}>
        <div className="text-xs font-bold uppercase tracking-widest text-amber-800 dark:text-amber-400">
          Live scholarship
          {exam?.grade ? ' · ' + (exam.grade === 'IELTS' ? exam.grade : 'Grade ' + exam.grade) : ''}
          {exam?.stream && streamLabels[exam.stream] ? ' · ' + streamLabels[exam.stream] : ''}
        </div>
        <h1 className="text-2xl font-black">{exam?.title || 'Scholarship test'}</h1>
        {exam?.state !== 'running' && (
          <p className="text-sm text-neutral-700 dark:text-neutral-300">
            The top 10 approved candidates earn free Testing Center access starting no earlier than Dec 20 (Pakistan time). Paid booklets and tuition remain separate.
          </p>
        )}
        {exam?.opens && exam.closes && exam.state !== 'running' && (
          <p className="text-sm font-semibold text-neutral-600 dark:text-neutral-400">
            {pkTime(exam.opens)} to {pkTime(exam.closes)} (Pakistan time)
          </p>
        )}
        {!exam && !notice && <p role="status" className="text-sm">Loading scholarship test…</p>}
        {exam?.state === 'unpublished' && (
          <p className="text-sm">
            {exam.stream
              ? 'No paper has been scheduled for your stream yet.'
              : 'A grade and stream must be assigned before you can take the scholarship test. Contact the academy if yours is missing.'}
          </p>
        )}
        {exam?.state === 'upcoming' && (
          <p className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-4 text-sm">
            The paper is locked until its scheduled opening time in Pakistan time.
          </p>
        )}
        {exam?.state === 'closed' && (
          <p className="text-sm">The paper is closed or there isn’t enough time left to start.</p>
        )}
        {exam?.state === 'ready' && (
          <div className="space-y-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-4 text-sm">
            <p>
              <strong>
                {exam.total} questions · {exam.seconds} seconds each.
              </strong>{' '}
              You can’t return to earlier questions. Once started, the timer won’t pause.
            </p>
            <p>
              Stay in this tab. Switching away, closing it, or opening a second exam session can submit your answers early.
            </p>
            <button
              type="button"
              className={button}
              disabled={busy}
              onClick={() => {
                if (window.confirm('Start the timed exam now?')) void confirmed('start');
              }}
            >
              Start live test
            </button>
          </div>
        )}
        {exam?.state === 'running' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-neutral-100 dark:bg-neutral-800 p-3">
              <strong>
                Question {exam.questionNo} of {exam.total}
              </strong>
              <strong
                className={remaining <= 15 ? 'text-rose-700 dark:text-rose-400 tabular-nums' : 'tabular-nums'}
                aria-label="Time left for this question"
              >
                {countdown}
              </strong>
            </div>
            <div className="whitespace-pre-wrap break-words rounded-xl bg-neutral-50 dark:bg-neutral-800/60 p-4 text-sm">
              {exam.question}
            </div>
            <label className="block font-bold text-sm" htmlFor="sch-answer">
              Your answer
            </label>
            <textarea
              id="sch-answer"
              value={answer}
              maxLength={2500}
              rows={6}
              disabled={!remaining || leaving.current}
              onChange={(event) => {
                current.current = { ...current.current, answer: event.target.value };
                setAnswer(event.target.value);
              }}
              className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 p-3 text-sm"
            />
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              {remaining
                ? 'Answers save while you type. The next question appears when the timer ends.'
                : 'Getting the next question…'}
            </p>
            {confirmFinish ? (
              <div className="flex flex-wrap items-center gap-3" role="group" aria-label="Confirm submission">
                <button
                  type="button"
                  className={button}
                  disabled={busy || leaving.current}
                  onClick={() => void confirmed('finish')}
                >
                  Submit now
                </button>
                <button
                  type="button"
                  className="min-h-11 underline text-sm font-semibold"
                  onClick={() => setConfirmFinish(false)}
                >
                  Keep answering
                </button>
              </div>
            ) : (
              <button type="button" className={button} onClick={() => setConfirmFinish(true)}>
                Finish and submit
              </button>
            )}
          </div>
        )}
        {exam?.state === 'submitted' && (
          <div
            role="status"
            className="space-y-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-4 text-sm text-emerald-900 dark:text-emerald-200"
          >
            <p>
              <strong>Exam submitted.</strong>{' '}
              {exam.reason === 'left_exam'
                ? 'You left the exam tab.'
                : exam.reason === 'second_session'
                  ? 'Another exam session opened.'
                  : exam.reason === 'time'
                    ? 'The timer ended.'
                    : ''}
            </p>
            {typeof exam.score === 'number' ? (
              <p className="font-bold">Official approved score: {exam.score} / 100</p>
            ) : (
              <p>Results will appear after teacher checking and admin approval.</p>
            )}
            {exam.winner && (
              <p className="font-bold">
                Congratulations — you qualified in the top 10 for free Testing Center access!
              </p>
            )}
            {sections.includes('tests') && (
              <Link className="inline-block underline font-bold" to="/student/tests?tab=timed">
                Open Testing Center
              </Link>
            )}
          </div>
        )}
        {notice && (
          <p role="status" className="text-sm text-rose-700 dark:text-rose-400">
            {notice}
          </p>
        )}
        {exam?.state !== 'running' && (
          <button
            className="min-h-11 text-sm font-semibold underline"
            type="button"
            disabled={busy}
            onClick={() => void request('status')}
          >
            Refresh test status
          </button>
        )}
        {exam?.state !== 'running' && <ScheduledMeritTestsNotice />}
      </section>
    </StudentShell>
  );
}

function ScheduledMeritTestsNotice() {
  const [data, setData] = useState<ApprovedScholarshipTestsResponse | null>(null);

  useEffect(() => {
    let active = true;
    void getApprovedScholarshipTests()
      .then((res) => {
        if (active && res.eligible) setData(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!data || (!data.tests.length && !data.writtenTests.length && data.upcomingCount === 0)) {
    return null;
  }

  return (
    <div className="mt-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 p-4 space-y-2 text-xs">
      <div className="font-bold uppercase tracking-wider text-neutral-600 dark:text-neutral-300">
        Scheduled Scholarship Papers ({data.serverNowPkt})
      </div>
      {data.upcomingCount > 0 && (
        <p className="text-amber-800 dark:text-amber-300">
          {data.upcomingCount} scheduled paper{data.upcomingCount > 1 ? 's' : ''} locked until{' '}
          <strong>{data.nextUnlockPkt}</strong>.
        </p>
      )}
      {data.tests.map((test) => (
        <div key={test.id} className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="font-semibold">{test.title}</span>
          <Link to="/student/tests" className="font-bold underline">
            Open in Testing Center
          </Link>
        </div>
      ))}
      {data.writtenTests.map((wt) => (
        <div key={wt.id} className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="font-semibold">{wt.title}</span>
          <Link to="/student/tests" className="font-bold underline">
            Open Written Assessment
          </Link>
        </div>
      ))}
    </div>
  );
}
