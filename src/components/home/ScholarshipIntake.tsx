import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../features/auth/AuthContext';

type Track = {
  class_id: string;
  board: string;
  grade: string;
  stream_key: string;
  label: string;
};

const boards: Record<string, string> = {
  fbise: 'Federal (FBISE)',
  punjab: 'Punjab',
  sindh: 'Sindh',
  kpk: 'Khyber Pakhtunkhwa',
  balochistan: 'Balochistan',
  ielts: 'IELTS',
};

const field =
  'mt-1 block min-h-11 w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-2.5 text-neutral-950 dark:text-neutral-100';
const button =
  'min-h-11 rounded-xl bg-neutral-950 dark:bg-[#F4C430] px-5 py-2.5 font-semibold text-white dark:text-neutral-950 disabled:opacity-50';
const endpoint = '/api/scholarship/apply';

export default function ScholarshipIntake({ standalone = false }: { standalone?: boolean }) {
  const { session, profile } = useAuth();
  const [open, setOpen] = useState(standalone);
  const [verification] = useState(() => {
    if (!standalone || typeof window === 'undefined') return null;
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const id = hash.get('id');
    const token = hash.get('token');
    return id && token ? { id, token } : null;
  });
  const [tracks, setTracks] = useState<Track[]>([]);
  const [loadError, setLoadError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [board, setBoard] = useState('');
  const [grade, setGrade] = useState('');
  const [track, setTrack] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [alreadyRegistered, setAlreadyRegistered] = useState(false);
  const [done, setDone] = useState('');

  useEffect(() => {
    if (!open || verification || session) return;
    const controller = new AbortController();
    void fetch(endpoint, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const data = await res.json();
        setTracks(Array.isArray(data.tracks) ? data.tracks : []);
        setLoaded(true);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLoadError('Could not load the available exams. Refresh this page and try again.');
        }
      });
    return () => controller.abort();
  }, [open, verification, session]);

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setError('');
    setAlreadyRegistered(false);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        if (
          res.status === 409 &&
          typeof data?.error === 'string' &&
          data.error.toLowerCase().includes('already registered')
        ) {
          setAlreadyRegistered(true);
        }
        throw new Error(data.error || 'Could not submit.');
      }
      if (verification) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
        setDone(
          data.emailAccepted
            ? 'Application received! Check your email for the receipt, then wait for the academy’s approval decision and login credentials.'
            : 'Application submitted. The academy can review it, but the confirmation receipt email could not be sent.'
        );
      } else {
        setDone(
          'Check your inbox and spam folder for the confirmation link. After confirming, your application will be reviewed by our admissions team.'
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not submit. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const visible = tracks.filter((t) => t.board === board && t.grade === grade);

  return (
    <section
      id="scholarship-application"
      aria-labelledby="scholarship-intake-title"
      className={
        'mx-auto my-8 max-w-4xl rounded-3xl border border-amber-200 dark:border-amber-900/60 bg-white dark:bg-neutral-950 p-5 shadow-sm sm:p-8 ' +
        (standalone ? '' : 'w-[calc(100%-2rem)]')
      }
    >
      <p className="mb-2 text-xs font-bold uppercase tracking-widest text-amber-800 dark:text-amber-400">
        SHS Virtual Academy · Scholario
      </p>
      <h1 id="scholarship-intake-title" className="text-2xl font-black text-neutral-950 dark:text-white">
        {verification ? 'Confirm your application' : 'Apply for the scholarship test'}
      </h1>
      <p className="mt-2 text-sm text-neutral-700 dark:text-neutral-300">
        Apply for the scholarship exam for your grade and stream. Top 10 performers after admin review receive a free Testing Center pass.
      </p>

      {done ? (
        <p role="status" className="mt-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 p-4 text-sm text-emerald-900 dark:text-emerald-200">
          {done}
        </p>
      ) : verification ? (
        <button
          className={button + ' mt-4'}
          disabled={busy}
          onClick={() => void send({ action: 'verify', ...verification })}
        >
          {busy ? 'Confirming…' : 'Confirm and submit'}
        </button>
      ) : session ? (
        <Link
          className="mt-4 inline-block font-semibold underline text-neutral-900 dark:text-amber-300"
          to={profile?.role === 'student' ? '/student/scholarship-test' : '/'}
        >
          Go to your dashboard
        </Link>
      ) : !open ? (
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <button className={button} onClick={() => setOpen(true)} aria-expanded={open}>
            Apply now
          </button>
          <Link to="/scholarship/apply" className="text-sm font-semibold underline text-neutral-900 dark:text-neutral-200">
            Open full application page
          </Link>
          <Link to="/login" className="text-sm font-semibold underline text-neutral-700 dark:text-neutral-300">
            Already a student? Sign in
          </Link>
        </div>
      ) : (
        <form
          className="mt-4 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            const chosen = visible.find((item) => item.class_id + '/' + item.stream_key === track);
            if (!chosen) {
              setError('Choose an available paper.');
              return;
            }
            const form = new FormData(event.currentTarget);
            void send({
              action: 'apply',
              name: form.get('name'),
              email: form.get('email'),
              motivation: form.get('motivation'),
              accept: form.get('rules') === 'on',
              classId: chosen.class_id,
              stream: chosen.stream_key,
            });
          }}
        >
          <Link to="/login" className="text-sm font-semibold underline text-neutral-800 dark:text-amber-300">
            Already a student? Apply from your dashboard
          </Link>
          {!loaded && !loadError && <p role="status" className="text-sm text-neutral-600 dark:text-neutral-400">Loading available exams…</p>}
          {loadError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">{loadError}</p>}
          {loaded && tracks.length === 0 && (
            <p className="text-sm text-neutral-700 dark:text-neutral-300">Applications are currently closed.</p>
          )}
          {tracks.length > 0 && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                  Full name
                  <input className={field} name="name" autoComplete="name" required minLength={2} maxLength={100} />
                </label>
                <label className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                  Email address
                  <input className={field} name="email" type="email" autoComplete="email" required maxLength={254} />
                </label>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <label className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                  Board or programme
                  <select
                    className={field}
                    value={board}
                    required
                    onChange={(e) => {
                      setBoard(e.target.value);
                      setGrade(e.target.value === 'ielts' ? 'IELTS' : '');
                      setTrack('');
                    }}
                  >
                    <option value="">Select</option>
                    {[...new Set(tracks.map((t) => t.board))].map((b) => (
                      <option key={b} value={b}>
                        {boards[b] || b}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                  Grade
                  <select
                    className={field}
                    value={grade}
                    required
                    disabled={!board}
                    onChange={(e) => {
                      setGrade(e.target.value);
                      setTrack('');
                    }}
                  >
                    <option value="">Select</option>
                    {[...new Set(tracks.filter((t) => t.board === board).map((t) => t.grade))]
                      .sort((a, b) => Number(a) - Number(b))
                      .map((g) => (
                        <option key={g} value={g}>
                          {g === 'IELTS' ? g : 'Grade ' + g}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                  Stream
                  <select
                    className={field}
                    value={track}
                    required
                    disabled={!grade}
                    onChange={(e) => setTrack(e.target.value)}
                  >
                    <option value="">Select</option>
                    {visible.map((t) => (
                      <option key={t.class_id + '/' + t.stream_key} value={t.class_id + '/' + t.stream_key}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                Why would you like to join the test session?
                <textarea
                  name="motivation"
                  className={field}
                  rows={4}
                  required
                  minLength={20}
                  maxLength={600}
                  aria-describedby="sch-intake-help"
                />
              </label>
              <p id="sch-intake-help" className="text-xs text-neutral-700 dark:text-neutral-400">
                20–600 characters. Don’t include ID numbers or private financial information.
              </p>
              <label className="flex gap-3 text-sm text-neutral-800 dark:text-neutral-200">
                <input className="mt-0.5 size-4 flex-none accent-[#F4C430]" name="rules" type="checkbox" required />
                <span>
                  I understand that approval is required, questions are timed, and leaving the exam can submit my attempt.
                </span>
              </label>
              <p className="text-xs text-neutral-700 dark:text-neutral-400">
                We use these details to review your application and email you about it.{' '}
                <Link to="/privacy" className="underline">
                  Privacy policy
                </Link>
              </p>
              <button className={button} disabled={busy}>
                {busy ? 'Sending…' : 'Send confirmation link'}
              </button>
            </>
          )}
        </form>
      )}

      {error && (
        <div role="alert" className="mt-3 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-sm text-rose-800 dark:text-rose-200 space-y-1.5">
          <p>{error}</p>
          {alreadyRegistered && (
            <p>
              <Link to="/login" className="font-bold underline">
                Sign in to your account
              </Link>{' '}
              and apply from the Scholarship section inside your dashboard.
            </p>
          )}
        </div>
      )}

      {standalone && (
        <Link to="/" className="mt-4 inline-block text-sm font-semibold underline text-neutral-800 dark:text-neutral-200">
          Back to Scholario
        </Link>
      )}
    </section>
  );
}
