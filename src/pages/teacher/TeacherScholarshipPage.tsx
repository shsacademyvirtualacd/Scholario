import { useEffect, useState } from 'react';
import { useAuth } from '../../features/auth/AuthContext';
import TeacherShell from '../../components/teacher/TeacherShell';

type ExamSummary = {
  title: string;
  opens: string | null;
  closes: string | null;
  seconds_per_question: number;
};

type TeacherEntry = {
  student_id: string;
  started_at: string;
  finished_at: string | null;
  reason?: string;
  score: number | null;
  winner: boolean;
  teacher_score: number | null;
  teacher_notes?: string | null;
  teacher_checked_at?: string | null;
  teacher_name?: string | null;
  review_status?: 'pending' | 'teacher_checked' | 'admin_approved';
  admin_review_note?: string | null;
  profiles?: { full_name: string };
};

type Track = { grade: string; stream_key: string; label: string };

type TeacherExamData = {
  tracks: Track[];
  stream: string;
  exam: ExamSummary | null;
  entries: TeacherEntry[];
  count: number;
  now: string;
  awardedAt?: string | null;
};

const endpoint = '/api/teacher/scholarship-exam';
const button =
  'min-h-11 rounded-xl bg-neutral-900 dark:bg-[#F4C430] px-4 py-2 text-sm font-bold text-white dark:text-neutral-950 disabled:opacity-40';
const field =
  'block w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 p-2.5 text-sm text-neutral-900 dark:text-neutral-100';

const pkTime = (value: string) =>
  new Date(value).toLocaleString('en-PK', {
    timeZone: 'Asia/Karachi',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

export default function TeacherScholarshipPage() {
  const { session } = useAuth();
  const token = session?.access_token;
  const [grade, setGrade] = useState('9');
  const [stream, setStream] = useState('');
  const [tracks, setTracks] = useState<Track[]>([]);
  const [data, setData] = useState<TeacherExamData>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [offset, setOffset] = useState(0);
  const [checking, setChecking] = useState<{
    student: string;
    answer: string;
    score: string;
    notes: string;
  }>();

  async function request(path: string, body?: Record<string, unknown>) {
    const query =
      '?grade=' +
      encodeURIComponent(grade) +
      (stream || data?.stream ? '&stream=' + encodeURIComponent(stream || data?.stream || '') : '') +
      (path ? '&' + path.slice(1) : '');
    const response = await fetch(endpoint + query, {
      method: body ? 'PUT' : 'GET',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not load scholarship submissions.');
    return result;
  }

  async function refresh(page = offset) {
    const next = (await request('?offset=' + page)) as TeacherExamData;
    setData(next);
    setTracks(Array.isArray(next.tracks) ? next.tracks : []);
    setOffset(page);
  }

  async function perform(task: () => Promise<void>) {
    setBusy(true);
    setNotice('');
    try {
      await task();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Request failed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (token) void perform(() => refresh(0));
  }, [token, grade, stream]);

  const closed = !!data?.exam?.closes && Date.parse(data.now) >= Date.parse(data.exam.closes);
  const checkedCount = (data?.entries || []).filter((e) => e.teacher_score !== null).length;
  const approvedCount = (data?.entries || []).filter((e) => e.review_status === 'admin_approved').length;

  return (
    <TeacherShell>
      <div className="mx-auto max-w-4xl space-y-6 text-neutral-900 dark:text-neutral-100">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-amber-700 dark:text-amber-400">
              Teacher Checking Workspace
            </p>
            <h1 className="text-2xl font-black">Scholarship Test Checking</h1>
            <p className="max-w-2xl text-sm text-neutral-700 dark:text-neutral-300 mt-1">
              Review closed student submissions, enter your checking score (0–100) and remarks. Final results and the top 10 Testing Center awards only take effect after Admin review and approval.
            </p>
          </div>
          <button
            type="button"
            className="min-h-11 text-sm font-semibold underline"
            disabled={busy}
            onClick={() => void perform(() => refresh(offset))}
          >
            Refresh
          </button>
        </header>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-bold">
            Grade or program
            <select
              className={field + ' mt-1'}
              value={grade}
              disabled={busy}
              onChange={(event) => {
                setData(undefined);
                setChecking(undefined);
                setStream('');
                setGrade(event.target.value);
              }}
            >
              {[...new Set(tracks.length ? tracks.map((t) => t.grade) : ['9', '10', '11', '12', 'IELTS'])]
                .sort((a, b) =>
                  Number.isNaN(Number(a)) ? 1 : Number.isNaN(Number(b)) ? -1 : Number(a) - Number(b)
                )
                .map((g) => (
                  <option key={g} value={g}>
                    {g === 'IELTS' ? g : 'Grade ' + g}
                  </option>
                ))}
            </select>
          </label>
          <label className="block text-sm font-bold">
            Stream
            <select
              className={field + ' mt-1'}
              value={stream || data?.stream || ''}
              disabled={busy || !data}
              onChange={(event) => {
                setData(undefined);
                setChecking(undefined);
                setStream(event.target.value);
              }}
            >
              {!data && <option value="">Loading streams…</option>}
              {tracks
                .filter((track) => track.grade === grade)
                .map((track) => (
                  <option key={track.stream_key} value={track.stream_key}>
                    {track.label}
                  </option>
                ))}
            </select>
          </label>
        </div>

        {notice && (
          <p role="status" className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 text-sm">
            {notice}
          </p>
        )}

        {!data && busy && <p role="status" className="text-sm">Loading scholarship paper…</p>}

        {data && !data.exam?.opens && (
          <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 text-sm">
            No scheduled live scholarship paper has been published for this grade and stream yet.
          </div>
        )}

        {data?.exam?.opens && (
          <section className="space-y-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold">{data.exam.title}</h2>
                {data.exam.opens && data.exam.closes && (
                  <p className="text-xs text-neutral-600 dark:text-neutral-400">
                    {pkTime(data.exam.opens)} to {pkTime(data.exam.closes)} (Pakistan time)
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2 text-xs font-bold">
                <span className="rounded-lg bg-neutral-100 dark:bg-neutral-800 px-2.5 py-1">
                  Submissions: {data.count}
                </span>
                <span className="rounded-lg bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-300 px-2.5 py-1">
                  Checked on page: {checkedCount}
                </span>
                <span className="rounded-lg bg-emerald-100 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-300 px-2.5 py-1">
                  Admin approved on page: {approvedCount}
                </span>
              </div>
            </div>

            {!closed && (
              <p className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-3 text-sm">
                Answer checking unlocks once the scheduled Pakistan Time exam window closes.
              </p>
            )}

            {data.awardedAt && (
              <p className="rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 p-3 text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                Admin has finalized and awarded Top 10 scholarships for this cycle. Teacher scores are locked.
              </p>
            )}

            {closed && data.entries.length === 0 && (
              <p className="text-sm text-neutral-600 dark:text-neutral-400">No student submissions found for this paper.</p>
            )}

            {data.entries.map((entry) => {
              const isLocked = entry.review_status === 'admin_approved' || !!data.awardedAt;
              return (
                <div
                  key={entry.student_id}
                  className="space-y-3 rounded-xl border border-neutral-200 dark:border-neutral-800 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-bold text-sm">{entry.profiles?.full_name || 'Student'}</span>
                      <div className="text-xs text-neutral-600 dark:text-neutral-400 flex flex-wrap gap-2 mt-0.5">
                        <span>
                          {entry.review_status === 'admin_approved'
                            ? `Admin Approved (${entry.score ?? '—'} / 100)`
                            : entry.teacher_score !== null
                              ? `Teacher Checked: ${entry.teacher_score} / 100`
                              : 'Pending Teacher Check'}
                        </span>
                        {entry.teacher_name && <span>· Checker: {entry.teacher_name}</span>}
                        {entry.reason === 'second_session' && <span>· Second session</span>}
                        {entry.reason === 'left_exam' && <span>· Left exam</span>}
                        {entry.winner && <span className="font-bold text-emerald-700 dark:text-emerald-400">· Top 10 Winner</span>}
                      </div>
                    </div>

                    <button
                      type="button"
                      className="min-h-11 px-3 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-bold"
                      disabled={!closed || busy}
                      onClick={() =>
                        void perform(async () => {
                          const { answer } = await request('?student=' + entry.student_id);
                          setChecking({
                            student: entry.student_id,
                            answer: answer || '',
                            score: entry.teacher_score === null ? '' : String(entry.teacher_score),
                            notes: entry.teacher_notes || '',
                          });
                        })
                      }
                    >
                      {checking?.student === entry.student_id ? 'Reload Answers' : isLocked ? 'View Answers' : 'Check Answers'}
                    </button>
                  </div>

                  {checking?.student === entry.student_id && (
                    <form
                      className="space-y-3 pt-2 border-t border-neutral-200 dark:border-neutral-800"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void perform(async () => {
                          await request('', {
                            action: 'check',
                            student: entry.student_id,
                            score: Number(checking.score),
                            notes: checking.notes,
                          });
                          setChecking(undefined);
                          await refresh();
                          setNotice('Teacher checking score saved and queued for Admin review.');
                        });
                      }}
                    >
                      <div className="whitespace-pre-wrap break-words rounded-xl bg-neutral-50 dark:bg-neutral-800/60 p-3 text-xs leading-relaxed">
                        {checking.answer}
                      </div>

                      {entry.admin_review_note && (
                        <p className="rounded-lg bg-neutral-100 dark:bg-neutral-800 p-2.5 text-xs">
                          <strong>Admin review note:</strong> {entry.admin_review_note}
                        </p>
                      )}

                      {isLocked ? (
                        <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                          Locked: This submission has already been approved by Admin.
                        </p>
                      ) : (
                        <>
                          <label className="block text-xs font-bold">
                            Teacher checking score (0 to 100)
                            <input
                              type="number"
                              className={field + ' mt-1'}
                              required
                              min={0}
                              max={100}
                              step={1}
                              value={checking.score}
                              onChange={(event) => setChecking({ ...checking, score: event.target.value })}
                            />
                          </label>
                          <label className="block text-xs font-bold">
                            Checking remarks for Admin review (optional, max 500 characters)
                            <textarea
                              className={field + ' mt-1'}
                              rows={3}
                              maxLength={500}
                              value={checking.notes}
                              onChange={(event) => setChecking({ ...checking, notes: event.target.value })}
                              placeholder="Highlight reasoning quality, step marks, or anything Admin should verify…"
                            />
                          </label>
                          <div className="flex flex-wrap gap-3">
                            <button className={button} disabled={busy || checking.score === ''}>
                              Save Checking Score
                            </button>
                            <button
                              type="button"
                              className="min-h-11 px-3 text-xs font-semibold underline"
                              onClick={() => setChecking(undefined)}
                            >
                              Close
                            </button>
                          </div>
                        </>
                      )}
                    </form>
                  )}
                </div>
              );
            })}

            {data.count > 25 && (
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={busy || offset === 0}
                  className={button}
                  onClick={() =>
                    void perform(async () => {
                      setChecking(undefined);
                      await refresh(Math.max(0, offset - 25));
                    })
                  }
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={busy || offset + 25 >= data.count}
                  className={button}
                  onClick={() =>
                    void perform(async () => {
                      setChecking(undefined);
                      await refresh(offset + 25);
                    })
                  }
                >
                  Next
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </TeacherShell>
  );
}
