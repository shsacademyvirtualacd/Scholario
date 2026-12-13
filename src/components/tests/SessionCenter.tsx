import {
  CalendarDays,
  Files,
  Timer,
  Clock3,
  CheckCheck,
  RefreshCw,
  Plus,
  FileText,
  CalendarClock,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../features/auth/AuthContext';
import SessionCalendar from './SessionCalendar';

type Paper = {
  id: string;
  course: string;
  title: string;
  opens: string;
  closes: string;
  saved?: string;
  final: boolean;
  feedback?: string;
};
type Listing = {
  now: string;
  staff: boolean;
  courses: Record<string, string>;
  papers: Paper[];
};
type Detail = {
  body: string;
  pdf?: string;
  answers: {
    student: string;
    name: string;
    answer: string;
    attached: boolean;
    feedback?: string;
    saved: string;
  }[];
};
const format = (s: string) =>
  new Date(s).toLocaleString('en-GB', {
    timeZone: 'Asia/Karachi',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
const btn =
  'rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50';
const input =
  'block w-full min-w-0 rounded-xl border border-slate-300 bg-white p-2 text-sm';
async function request<T>(
  action: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const { data, error } = await (supabase as any).rpc('session_center', {
    action,
    args,
  });
  if (error)
    throw new Error(
      error.code === 'PGRST202'
        ? 'Online papers are not enabled yet. Open Schedule to view dates.'
        : error.message,
    );
  return data;
}
async function attachment(form: FormData) {
  const file = form.get('pdf');
  if (!(file instanceof File) || !file.size) return;
  if (file.size > 3145728 || (await file.slice(0, 5).text()) !== '%PDF-')
    throw new Error('Choose a PDF up to 3 MB.');
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Cannot read PDF'));
    r.readAsDataURL(file.slice(0, file.size, 'application/pdf'));
  });
}

type ViewProps = {
  grade?: string;
  view?: string;
  onLive?: (n: number) => void;
  navigate?: (key: string) => void;
};
export default function SessionCenter(props: ViewProps) {
  const { user } = useAuth();
  return user ? <Workspace key={user.id} {...props} /> : null;
}
function Workspace({ grade, view = 'timed', onLive, navigate }: ViewProps) {
  const { profile } = useAuth();
  const staff = profile?.role === 'teacher' || profile?.role === 'admin';
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [list, setList] = useState<Listing>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [editor, setEditor] = useState<{ date: string; title: string }>();
  const [active, setActive] = useState<{ id: string; detail: Detail }>();
  const [offset, setOffset] = useState(0);
  const [tick, setTick] = useState(Date.now);
  const now = tick + offset;
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setNotice('');
    try {
      await task();
    } catch (e) {
      setNotice(
        e instanceof Error ? e.message : 'Unable to connect. Please retry.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    const data = await request<Listing>('list');
    setList(data);
    setTick(Date.now());
    setOffset(Date.parse(data.now) - Date.now());
  }
  useEffect(() => {
    void run(refresh);
  }, []);
  useEffect(() => {
    setTick(Date.now());
    const timer = setInterval(() => setTick(Date.now()), view==='timed'?1000:30000);
    return () => clearInterval(timer);
  }, [view]);
  useEffect(() => {
    if (active || editor || busy) return;
    const check = () => {
      if (document.visibilityState === 'visible')
        void refresh().catch(() =>
          setNotice('Could not refresh timed tests. Please retry.'),
        );
    };
    const timer = setInterval(check, 60000);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [active, editor, busy]);
  function create(date = '', title = '') {
    if (
      (editor || active) &&
      !confirm('Discard any unsaved edits and prepare a new test?')
    )
      return;
    navigate?.('timed');
    setEditor({ date, title });
    requestAnimationFrame(() =>
      document.querySelector('.tc-tools')?.scrollIntoView({ block: 'nearest' }),
    );
    setActive(undefined);
    setNotice('');
  }
  function state(p: Paper) {
    if (p.final || (p.saved && now >= Date.parse(p.closes))) return 'submitted';
    return now < Date.parse(p.opens)
      ? 'upcoming'
      : now >= Date.parse(p.closes)
        ? 'closed'
        : 'open';
  }
  const papers = list?.papers ?? [];
  const live = papers.filter((p) => state(p) === 'open').length;
  useEffect(() => {
    onLive?.(live);
  }, [live, onLive]);
  const stats = [
    { key: 'all', icon: Files, label: 'All tests', count: papers.length },
    { key: 'open', icon: Timer, label: 'Open now', count: live },
    {
      key: 'upcoming',
      icon: CalendarDays,
      label: 'Upcoming',
      count: papers.filter((p) => state(p) === 'upcoming').length,
    },
    {
      key: 'history',
      icon: CheckCheck,
      label: list?.staff ? 'Closed' : 'Past & submitted',
      count: papers.filter((p) => ['closed', 'submitted'].includes(state(p)))
        .length,
    },
  ];
  const rank = (p: Paper) =>
    state(p) === 'open' ? 0 : state(p) === 'upcoming' ? 1 : 2;
  const visible = papers
    .filter((p) =>
      active
        ? active.id === p.id
        : !editor &&
          (filter === 'all' ||
            state(p) === filter ||
            (filter === 'history' && rank(p) === 2)) &&
          [p.title, list?.courses[p.course]]
            .join(' ')
            .toLowerCase()
            .includes(query.toLowerCase().trim()),
    )
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (rank(a) === 2 ? -1 : 1) * (Date.parse(a.opens) - Date.parse(b.opens)),
    );
  const home = () => {
    setActive(undefined);
    setEditor(undefined);
    setNotice('');
    setFilter('all');
    setQuery('');
  };
  const close = () => {
    if (
      !active ||
      list?.staff ||
      confirm('Close this test? Only saved answers will be kept.')
    )
      home();
  };
  return (
    <>
      {view === 'class-test' && (
        <section className="tc-launch" aria-label="Tests and submissions">
          <div>
            <h2>{staff ? 'Set a test for your class' : live ? live + (live === 1 ? ' test open now' : ' tests open now') : 'Tests & submissions'}</h2>
            <p>{!list && notice ? notice : staff
              ? list && !Object.keys(list.courses).length
                ? 'No eligible courses. Check your class and subject assignments.'
                : 'Type questions or upload a PDF, set the time and review student work.'
              : 'Open a paper, save a draft or submit your answers before the deadline.'}</p>
          </div>
          <div className="tc-quick">
            {staff && list?.staff && !editor && !active && (
              <button className="tc-publish" disabled={busy || !Object.keys(list.courses).length}
                onClick={() => create()}><Plus size={17}/> Add test</button>
            )}
            <button className={staff ? 'tc-secondary' : 'tc-publish'}
              onClick={() => navigate?.('timed')}>
              {editor ? 'Continue editing' : active ? 'Return to test' : staff ? 'View submissions' : 'View tests & submit'}
            </button>
          </div>
        </section>
      )}
      {view === 'schedule' && (
        <SessionCalendar
          expanded
          grade={grade}
          choose={list?.staff ? create : undefined}
        />
      )}
      <section hidden={view !== 'timed'} className="tc-timed">
        <div className="tc-tools">
          <div>
            <h2>
              {editor
                ? 'Add test'
                : active
                  ? 'Test workspace'
                  : 'Tests & submissions'}
            </h2>
            <p className="tc-sub">FBISE · Classes 9–11 · Pakistan time</p>
          </div>
          {active || editor ? (
            <button
              disabled={busy}
              onClick={() => {
                if (!editor || confirm('Discard this unpublished test?'))
                  close();
              }}
            >
              Back to tests
            </button>
          ) : (
            <>
              <button
                aria-label="Refresh tests"
                disabled={busy}
                onClick={() => run(refresh)}
              >
                <RefreshCw size={17} className={busy ? 'animate-spin' : ''} />
              </button>
              {list?.staff && (
                <button
                  className="tc-publish"
                  disabled={busy || !Object.keys(list.courses).length}
                  onClick={() => create()}
                >
                  <Plus size={17} />
                  Add test
                </button>
              )}
            </>
          )}
        </div>
        {!active && !editor && list && (
          <>
            <div className="tc-metrics">
              {stats.map(({ key, icon: Icon, label, count }) => (
                <button
                  key={key}
                  aria-pressed={key === filter}
                  onClick={() => setFilter(key)}
                >
                  <Icon />
                  <span>
                    <strong>{count}</strong>
                    <small>{label}</small>
                  </span>
                </button>
              ))}
            </div>
            {!!papers.length && (
              <input
                type="search"
                aria-label="Search timed tests"
                placeholder="Search by title, class or subject"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="w-full px-4"
              />
            )}
            {!visible.length && (
              <div className="tc-empty">
                <CalendarClock size={36} />
                <h3>
                  {papers.length
                    ? 'No matching tests'
                    : !Object.keys(list.courses).length
                      ? 'No assigned courses'
                      : 'No timed tests yet'}
                </h3>
                <p>
                  {papers.length
                    ? 'Try another status or search term.'
                    : list.staff
                      ? 'Choose a syllabus entry to start a paper with its date and title.'
                      : 'Check the revision schedule for upcoming topics. Published tests will appear here.'}
                </p>
                <button
                  onClick={() =>
                    papers.length ? home() : navigate?.('schedule')
                  }
                >
                  {papers.length ? 'Show all tests' : 'View schedule →'}
                </button>
              </div>
            )}
          </>
        )}
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          {editor && list?.staff && (
            <form
              key={editor.date + editor.title}
              className="tc-editor"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void run(async () => {
                  const opens = f.get('opens') + ':00+05:00';
                  const closes = f.get('closes') + ':00+05:00';
                  if (!(Date.parse(opens) > Date.now() + offset))
                    throw Error('Choose a future start time in Pakistan time.');
                  if (!(Date.parse(closes) > Date.parse(opens)))
                    throw Error('The deadline must be after the start time.');
                  const pdf = await attachment(f);
                  const body = String(f.get('body') || '').trim();
                  if (!body && !pdf) throw Error('Type questions or attach a PDF paper.');
                  if (!String(f.get('title') || '').trim()) throw Error('Enter a test title.');
                  await request('publish', {
                    course: f.get('course'),
                    title: f.get('title'),
                    opens, closes, pdf,
                    body: body || 'Download the attached question paper and submit your answers here.',
                  });
                  home();
                  await refresh();
                  setNotice(
                    'Published. Students can open the paper only during its window.',
                  );
                });
              }}
            >
              <label>
                Assigned course
                <select className={input} name="course" required>
                  <option value="">Choose class and subject</option>
                  {Object.entries(list.courses).map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Test title
                <input
                  className={input}
                  name="title"
                  defaultValue={editor.title}
                  required
                  maxLength={150}
                />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                {['opens', 'closes'].map((k, i) => (
                  <label className="min-w-0" key={k}>
                    {i ? 'Closes' : 'Opens'} (PKT)
                    <input
                      className={input}
                      required
                      name={k}
                      type="datetime-local"
                      defaultValue={
                        editor.date
                          ? editor.date + (i ? 'T10:00' : 'T09:00')
                          : ''
                      }
                    />
                  </label>
                ))}
              </div>
              <label>
                Questions and instructions
                <textarea
                  dir="auto"
                  className={input}
                  placeholder="Type your questions or attach a PDF below"
                  maxLength={50000}
                  rows={6}
                  name="body"
                />
              </label>
              <Upload />
              <p>
                Confirm both times before publishing. You can cancel only before
                opening.
              </p>
              <div className="flex gap-4">
                <button className="tc-publish">Publish test</button>{' '}
                <button
                  type="button"
                  onClick={() => {
                    if (confirm('Discard this unpublished test?')) home();
                  }}
                >
                  Discard
                </button>
              </div>
            </form>
          )}
          {list &&
            visible.map((p) => {
              const early = now < Date.parse(p.opens),
                left = Math.ceil((Date.parse(p.closes) - now) / 1000),
                closed = left <= 0;
              const done = p.final || (closed && !!p.saved);
              const detail = active?.id === p.id ? active.detail : undefined;
              return (
                <article
                  key={p.id}
                  data-open={!!detail}
                  className="tc-paper space-y-4"
                >
                  <div className="tc-row">
                    <FileText />
                    <div>
                      <small>{list.courses[p.course]}</small>
                      <h3>{p.title}</h3>
                    </div>
                    <span className="tc-status" data-state={state(p)}>
                      {done
                        ? 'Submitted'
                        : early
                          ? 'Upcoming'
                          : closed
                            ? 'Closed'
                            : Math.floor(left / 60) +
                              'm ' +
                              String(left % 60).padStart(2, '0') +
                              's left'}
                    </span>
                  </div>
                  <p className="tc-due">
                    <Clock3 size={15} />
                    {format(p.opens)} – {format(p.closes)} · PKT
                  </p>
                  {detail && !list.staff && closed && (
                    <p>
                      Time is up.{' '}
                      {done
                        ? 'Your saved answers were submitted.'
                        : 'No saved answers were received.'}
                    </p>
                  )}
                  {p.saved && <p>Saved {format(p.saved)}</p>}
                  {p.feedback && (
                    <p className="tc-feedback">
                      Teacher feedback · {p.feedback}
                    </p>
                  )}
                  {(list.staff || (!early && !closed && !done)) && (
                    <>
                      <button
                        className={btn}
                        onClick={() =>
                          detail
                            ? close()
                            : run(async () => {
                                setActive({
                                  id: p.id,
                                  detail: await request<Detail>('read', {
                                    id: p.id,
                                  }),
                                });
                                setEditor(undefined);
                              })
                        }
                      >
                        {detail
                          ? 'Close paper'
                          : list.staff
                            ? 'Paper & submissions'
                            : p.saved ? 'Resume draft' : 'Start test'}
                      </button>
                      {list.staff && early && (
                        <button
                          className="ml-3 text-red-700"
                          onClick={() => {
                            if (confirm('Cancel this scheduled paper?'))
                              void run(async () => {
                                await request('cancel', { id: p.id });
                                home();
                                await refresh();
                              });
                          }}
                        >
                          Cancel test
                        </button>
                      )}
                      {detail && (
                        <div className="space-y-3">
                          <div
                            dir="auto"
                            className="whitespace-pre-wrap rounded-xl bg-slate-50 p-3"
                          >
                            {detail.body}
                          </div>
                          {detail.pdf && (
                            <a
                              className="block underline"
                              download="paper.pdf"
                              href={detail.pdf}
                            >
                              Download paper and materials
                            </a>
                          )}
                          {list.staff ? (
                            <>
                              <strong>
                                {detail.answers.length} submissions
                              </strong>
                              {detail.answers.map((a) => (
                                <form
                                  key={a.student}
                                  className="space-y-2 border-t py-3"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    const feedback = new FormData(
                                      e.currentTarget,
                                    ).get('feedback');
                                    void run(async () => {
                                      await request('review', {
                                        id: p.id,
                                        student: a.student,
                                        feedback,
                                      });
                                      setNotice('Feedback saved.');
                                    });
                                  }}
                                >
                                  <b>
                                    {a.name} · {format(a.saved)}
                                  </b>
                                  <p className="whitespace-pre-wrap" dir="auto">
                                    {a.answer}
                                  </p>
                                  {a.attached && (
                                    <button
                                      type="button"
                                      className="underline"
                                      onClick={() =>
                                        run(async () => {
                                          const link =
                                            document.createElement('a');
                                          link.href = await request<string>(
                                            'download',
                                            { id: p.id, student: a.student },
                                          );
                                          link.download = 'answer.pdf';
                                          link.click();
                                        })
                                      }
                                    >
                                      Download answer PDF
                                    </button>
                                  )}
                                  <textarea
                                    name="feedback"
                                    aria-label="Marks and feedback"
                                    className={input}
                                    maxLength={2000}
                                    required
                                    placeholder="Marks and feedback"
                                    defaultValue={a.feedback}
                                  />
                                  <button className={btn}>Send feedback</button>
                                </form>
                              ))}
                            </>
                          ) : (
                            <form
                              className="space-y-3"
                              onSubmit={(e) => {
                                e.preventDefault();
                                const f = new FormData(e.currentTarget);
                                const final =
                                  (
                                    e.nativeEvent as SubmitEvent
                                  ).submitter?.getAttribute('value') ===
                                  'submit';
                                if (
                                  final &&
                                  !confirm(
                                    'Submit now? This locks your answers.',
                                  )
                                )
                                  return;
                                void run(async () => {
                                  const pdf = await attachment(f);
                                  const answer = String(f.get('answer') || '').trim();
                                  if (!answer && !pdf && !detail.answers[0]?.attached)
                                    throw Error('Type your answers or attach a PDF answer sheet.');
                                  await request(final ? 'submit' : 'save', {
                                    id: p.id,
                                    answer: answer || 'See attached answer sheet.',
                                    pdf,
                                  });
                                  if (final) home();
                                  else if (pdf) setActive({ id: p.id, detail: await request<Detail>('read', {id:p.id}) });
                                  try { await refresh(); } catch {
                                    setNotice(final ? 'Submitted successfully. Refresh to update the list.' : 'Draft saved. Refresh to update the list.');
                                    return;
                                  }
                                  setNotice(
                                    final ? 'Test submitted.' : 'Draft saved.',
                                  );
                                });
                              }}
                            >
                              <p>
                                Save regularly. At closing time your last saved
                                draft becomes final. Unsaved changes will be
                                lost.
                              </p>
                              <textarea
                                className={input}
                                name="answer"
                                aria-label="Your answers"
                                dir="auto"
                                placeholder="Type answers or describe your attached answer sheet"
                                maxLength={50000}
                                rows={8}
                                defaultValue={detail.answers[0]?.answer}
                              />
                              {detail.answers[0]?.attached && (
                                <p>
                                  Answer PDF saved. Choose a new file to replace
                                  it.
                                </p>
                              )}
                              <Upload />
                              <button
                                className="mr-4 font-bold underline"
                                value="save"
                              >
                                Save draft
                              </button>
                              <button className={btn} value="submit">
                                Submit test
                              </button>
                            </form>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </article>
              );
            })}
        </fieldset>
        {(busy || notice) && (
          <p
            role="status"
            className="sticky bottom-20 mt-3 rounded-xl bg-amber-100 p-3 font-semibold"
          >
            {busy ? 'Working…' : notice}
          </p>
        )}
      </section>
    </>
  );
}
function Upload() {
  return (
    <label className="block">
      Optional PDF · up to 3 MB
      <input
        className={input}
        type="file"
        name="pdf"
        accept="application/pdf"
      />
    </label>
  );
}
