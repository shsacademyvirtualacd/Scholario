import { useEffect, useState } from 'react';
import { useAuth } from '../../features/auth/AuthContext';
import AdminShell from '../../components/admin/AdminShell';

type Exam = { title: string; questions: string[]; seconds_per_question: number; opens: string; closes: string };
type Entry = { student_id: string; started_at: string; reason?: string; score: number | null; winner: boolean; profiles?: { full_name: string } };
type Data = { exam: Exam | null; entries: Entry[]; count: number; now: string; awardedAt?: string };
const endpoint = '/api/admin/scholarship-exam';
const button = 'min-h-11 rounded-xl bg-neutral-900 px-4 py-2 font-bold text-white disabled:opacity-40';
const field = 'block w-full rounded-xl border border-neutral-300 p-2.5 text-sm';
const toPKField = (value: string) => new Date(Date.parse(value) + 5 * 3600_000).toISOString().slice(0, 16);

export default function ScholarshipExamAdminPage() {
  const { session } = useAuth();
  const token = session?.access_token;
  const [grade, setGrade] = useState('9');
  const [data, setData] = useState<Data>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [offset, setOffset] = useState(0);
  const [draft, setDraft] = useState({ title: 'December Scholarship Test', paper: '', seconds: '120', opens: '', closes: '' });
  const [grading, setGrading] = useState<{ student: string; answer: string; score: string }>();

  async function request(path: string, body?: Record<string, unknown>) {
    const response = await fetch(endpoint + '?grade=' + grade + (path ? '&' + path.slice(1) : ''), {
      method: body ? 'PUT' : 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'The scholarship request failed.');
    return result;
  }
  async function refresh(loadDraft = false, page = offset) {
    const next = await request('?offset=' + page) as Data;
    setData(next);
    setOffset(page);
    if (loadDraft) {
      const exam = next.exam;
      setDraft(exam ? { title: exam.title, paper: exam.questions.join('\n---\n'), seconds: String(exam.seconds_per_question),
        opens: toPKField(exam.opens), closes: toPKField(exam.closes) }
        : { title: 'Grade ' + grade + ' Scholarship Test', paper: '', seconds: '120', opens: '', closes: '' });
    }
  }
  async function perform(task: () => Promise<void>) {
    setBusy(true);
    setNotice('');
    try { await task(); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Try again.'); }
    finally { setBusy(false); }
  }
  useEffect(() => { if (token) void perform(() => refresh(true, 0)); }, [token, grade]);
  const canEdit = !!data && !data.awardedAt && (!data.exam || Date.parse(data.now) < Date.parse(data.exam.opens));
  const closed = !!data?.exam && Date.parse(data.now) >= Date.parse(data.exam.closes);

  return <AdminShell>
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black">Scholarship test</h1>
          <p className="max-w-2xl text-sm text-neutral-700">
            Schedule a live paper for each grade. Grade each submission out of 100, then award the top 10 overall.
            Faster completion breaks tied scores. Awards unlock Testing Center only, from Dec 20.
          </p>
        </div>
        <button type="button" className="min-h-11 text-sm font-semibold underline" disabled={busy}
          onClick={() => void perform(() => refresh(true))}>Refresh</button>
      </header>
      <label className="block max-w-xs text-sm font-bold">Grade
        <select className={field} value={grade} disabled={busy} onChange={event => {
          setData(undefined); setGrading(undefined); setGrade(event.target.value);
        }}>{['9','10','11','12'].map(g=><option key={g} value={g}>Grade {g}</option>)}</select>
      </label>
      {notice && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">{notice}</p>}
      {!data && busy && <p role="status">Loading scholarship test…</p>}
      {canEdit && <form className="space-y-4 rounded-2xl border border-neutral-200 bg-white p-5"
        onSubmit={event => {
          event.preventDefault();
          if (!window.confirm('Publish this paper for students at the scheduled time?')) return;
          void perform(async () => {
            const { title, paper, opens, closes } = draft;
            const questions = paper.split(/^---\s*$/m).map(q=>q.trim()).filter(Boolean);
            await request('', { action: 'publish', title, questions, seconds: Number(draft.seconds), opens: opens + ':00+05:00', closes: closes + ':00+05:00' });
            await refresh(true);
            setNotice('Scholarship paper scheduled.');
          });
        }}>
        <label className="block text-sm font-bold">Title
          <input className={field} required maxLength={120} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} />
        </label>
        <label className="block text-sm font-bold">Questions (write --- on its own line between questions)
          <textarea className={field} required rows={9} maxLength={32000} value={draft.paper}
            onChange={e => setDraft({ ...draft, paper: e.target.value })} />
        </label>
        <label className="text-sm font-bold">Seconds per question
          <input type="number" min={30} max={900} step={1} className={field} required value={draft.seconds}
            onChange={e => setDraft({ ...draft, seconds: e.target.value })} />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-bold">Opens (Pakistan time)
            <input type="datetime-local" className={field} required value={draft.opens} onChange={e => setDraft({ ...draft, opens: e.target.value })} />
          </label>
          <label className="text-sm font-bold">Closes (Pakistan time)
            <input type="datetime-local" className={field} required value={draft.closes} onChange={e => setDraft({ ...draft, closes: e.target.value })} />
          </label>
        </div>
        <button className={button} disabled={busy}>{data?.exam ? 'Update scheduled paper' : 'Schedule scholarship test'}</button>
      </form>}
      {data?.exam && <section className="space-y-4 rounded-2xl border border-neutral-200 bg-white p-5">
        <h2 className="text-lg font-bold">Submissions · {data.count}</h2>
        {!closed && <p className="text-sm">Grading opens when the exam closes.</p>}
        {data.awardedAt && <p className="text-sm font-bold text-emerald-800">Awards finalized.</p>}
        {data.entries.map(entry => <div key={entry.student_id} className="space-y-2 rounded-xl border border-neutral-200 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">{entry.profiles?.full_name || 'Student'}</span>
            <span className="text-sm">{entry.winner ? 'Winner · ' : ''}{entry.score === null ? 'Not graded' : entry.score + ' / 100'}{entry.reason === 'second_session' ? ' · Second session' : entry.reason === 'left_exam' ? ' · Left exam' : ''}</span>
            <button type="button" className="min-h-11 px-2 text-sm font-semibold underline" disabled={!closed || busy}
              onClick={() => void perform(async () => {
                const { answer } = await request('?student=' + entry.student_id);
                setGrading({ student: entry.student_id, answer, score: entry.score === null ? '' : String(entry.score) });
              })}>Read answers</button>
          </div>
          {grading?.student === entry.student_id && <form className="space-y-3" onSubmit={event => {
            event.preventDefault();
            void perform(async () => {
              await request('', { action: 'score', student: entry.student_id, score: Number(grading.score) });
              setGrading(undefined);
              await refresh();
              setNotice('Score saved.');
            });
          }}>
            <div className="whitespace-pre-wrap break-words rounded-xl bg-neutral-50 p-3">{grading.answer}</div>
            {!data.awardedAt && <>
              <label className="block text-sm font-bold">Score out of 100
                <input type="number" className={field} required min={0} max={100} step={1}
                  value={grading.score} onChange={event => setGrading({ ...grading, score: event.target.value })} />
              </label>
              <button className={button} disabled={busy || grading.score === ''}>Save score</button>
            </>}
          </form>}
        </div>)}
        {data.count > 25 && <div className="flex flex-wrap gap-3">
          <button type="button" disabled={busy || offset === 0} className={button}
            onClick={() => void perform(async () => { setGrading(undefined); await refresh(false, Math.max(0, offset - 25)); })}>Previous</button>
          <button type="button" disabled={busy || offset + 25 >= data.count} className={button}
            onClick={() => void perform(async () => { setGrading(undefined); await refresh(false, offset + 25); })}>Next</button>
        </div>}
        {closed && !data.awardedAt && <button type="button" className={button} disabled={busy || !data.count}
          onClick={() => {
            if (!window.confirm('Finalize grades and award the top 10 eligible students? This locks the rankings.')) return;
            void perform(async () => {
              const { awarded } = await request('', { action: 'award' });
              await refresh();
              setNotice('Testing Center access awarded to ' + awarded + (awarded === 1 ? ' student.' : ' students.'));
            });
          }}>Finalize and award top 10</button>}
      </section>}
    </div>
  </AdminShell>;
}
