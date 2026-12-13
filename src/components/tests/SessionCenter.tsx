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
        ? 'Online papers are not enabled yet. The schedule is available above.'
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
    r.readAsDataURL(file);
  });
}

export default function SessionCenter({ grade }: { grade?: string }) {
  const { user } = useAuth();
  const [show, setShow] = useState(false);
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-extrabold">Revision &amp; Test Session</h2>
        <button
          className={btn}
          aria-expanded={show}
          onClick={() => setShow(!show)}
        >
          {show ? 'Hide session' : 'Open session'}
        </button>
      </div>
      {show && user ? (
        <Workspace grade={grade} key={user.id} />
      ) : (
        <SessionCalendar grade={grade} />
      )}
    </section>
  );
}
function Workspace({ grade }: { grade?: string }) {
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
    const timer = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  function create(date = '', title = '') {
    setEditor({ date, title });
    setActive(undefined);
    setNotice('');
  }
  return (
    <>
      <SessionCalendar
        grade={grade}
        choose={list?.staff ? create : undefined}
      />
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <strong>Online papers · Pakistan time</strong>
          <button className="underline" onClick={() => run(refresh)}>
            Refresh
          </button>
          {list?.staff && (
            <button className={btn} onClick={() => create()}>
              Add test
            </button>
          )}
        </div>
        {list && !Object.keys(list.courses).length && (
          <p>No assigned FBISE courses for Classes 9–11.</p>
        )}
        {editor && list?.staff && (
          <form
            key={editor.date + editor.title}
            className="grid gap-3 rounded-xl bg-slate-50 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(async () => {
                await request('publish', {
                  course: f.get('course'),
                  title: f.get('title'),
                  opens: f.get('opens') + ':00+05:00',
                  closes: f.get('closes') + ':00+05:00',
                  body: f.get('body'),
                  pdf: await attachment(f),
                });
                setEditor(undefined);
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
                      editor.date ? editor.date + (i ? 'T10:00' : 'T09:00') : ''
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
                required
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
            <div>
              <button className={btn}>Publish test</button>{' '}
              <button type="button" onClick={() => setEditor(undefined)}>
                Discard
              </button>
            </div>
          </form>
        )}
        {list && !list.papers.length && <p>No published papers yet.</p>}
        {list?.papers.map((p) => {
          const early = now < Date.parse(p.opens),
            left = Math.ceil((Date.parse(p.closes) - now) / 1000),
            closed = left <= 0;
          const done = p.final || (closed && !!p.saved);
          const detail = active?.id === p.id ? active.detail : undefined;
          return (
            <article
              key={p.id}
              className="space-y-2 break-words rounded-xl border border-slate-200 p-3"
            >
              <p className="text-xs font-semibold text-slate-600">
                {list.courses[p.course]}
              </p>
              <h3 className="font-bold">{p.title}</h3>
              <p>
                {format(p.opens)} – {format(p.closes)}
              </p>
              <p className="font-bold text-teal-800">
                {done
                  ? 'Submitted'
                  : early
                    ? 'Upcoming'
                    : closed
                      ? 'Closed'
                      : Math.floor(left / 60) +
                        'm ' +
                        (left % 60) +
                        's remaining'}
              </p>
              {p.saved && <p>Saved {format(p.saved)}</p>}
              {p.feedback && (
                <p className="whitespace-pre-wrap">
                  Teacher feedback · {p.feedback}
                </p>
              )}
              {(list.staff || (!early && !closed && !done)) && (
                <>
                  <button
                    className={btn}
                    onClick={() =>
                      detail
                        ? setActive(undefined)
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
                        : 'Open test'}
                  </button>
                  {list.staff && early && (
                    <button
                      className="ml-3 text-red-700"
                      onClick={() => {
                        if (confirm('Cancel this scheduled paper?'))
                          void run(async () => {
                            await request('cancel', { id: p.id });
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
                          <strong>{detail.answers.length} submissions</strong>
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
                                      const link = document.createElement('a');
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
                              ).submitter?.getAttribute('value') === 'submit';
                            if (
                              final &&
                              !confirm('Submit now? This locks your answers.')
                            )
                              return;
                            void run(async () => {
                              await request(final ? 'submit' : 'save', {
                                id: p.id,
                                answer: f.get('answer'),
                                pdf: await attachment(f),
                              });
                              if (final) setActive(undefined);
                              await refresh();
                              setNotice(
                                final ? 'Test submitted.' : 'Draft saved.',
                              );
                            });
                          }}
                        >
                          <p>
                            Save regularly. At closing time your last saved
                            draft becomes final. Unsaved changes will be lost.
                          </p>
                          <textarea
                            className={input}
                            name="answer"
                            aria-label="Your answers"
                            dir="auto"
                            placeholder="Type answers or describe your attached answer sheet"
                            required
                            maxLength={50000}
                            rows={8}
                            defaultValue={detail.answers[0]?.answer}
                          />
                          {detail.answers[0]?.attached && (
                            <p>
                              Answer PDF saved. Choose a new file to replace it.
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
