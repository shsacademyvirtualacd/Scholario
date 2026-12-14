import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import StudentShell from '../../components/student/StudentShell';
import { useStudentSections } from '../../features/auth/StudentSectionsContext';
import { supabase } from '../../lib/supabase';

type Exam = {
  state: 'unpublished' | 'upcoming' | 'open' | 'closed' | 'awarded';
  title?: string;
  opens?: string;
  closes?: string;
  paper?: string;
  submittedAt?: string;
  score?: number | null;
  winner?: boolean;
};
const pkTime = (value: string) => new Date(value).toLocaleString('en-PK', {
  timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short',
});
const box = 'mx-auto max-w-3xl space-y-4 rounded-2xl border border-neutral-200 bg-white p-5 sm:p-8';
const button = 'min-h-11 rounded-xl bg-neutral-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50';

export default function ScholarshipExamPage() {
  const [exam, setExam] = useState<Exam>();
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const { sections, refresh } = useStudentSections();

  async function load(finalAnswer?: string) {
    setBusy(true);
    setNotice('');
    try {
      const { data, error } = await (supabase as any).rpc('sch_scholarship_student',
        finalAnswer === undefined ? {} : { answer_text: finalAnswer });
      if (error) throw new Error(error.code === 'PGRST202' ? 'The scholarship test isn’t available yet.' : error.message);
      setExam(data);
      if (data.submittedAt) setAnswer('');
      if (data.winner) void refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not connect. Try again.');
    } finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, []);

  return <StudentShell>
    <section className={box}>
      <div className="text-xs font-bold uppercase tracking-widest text-amber-800">Scholario scholarship</div>
      <h1 className="text-2xl font-black">{exam?.title || 'Scholarship test'}</h1>
      <p className="text-sm text-neutral-700">The top 10 scores earn free Testing Center access starting Dec 20. Earlier submissions break tied scores. This does not include paid booklets, classes, or a tuition discount.</p>
      {exam?.opens && exam.closes && <p className="text-sm text-neutral-600">{pkTime(exam.opens)} to {pkTime(exam.closes)} (Pakistan time)</p>}
      {!exam && busy && <p role="status">Loading scholarship test…</p>}
      {exam?.state === 'unpublished' && <p>The paper hasn’t been published yet.</p>}
      {exam?.state === 'upcoming' && <p>The questions will appear when the test opens.</p>}
      {exam?.state === 'closed' && !exam.submittedAt && <p>The submission window has closed.</p>}
      {exam?.submittedAt && <div role="status" className="rounded-xl bg-emerald-50 p-4 text-emerald-900">
        <strong>Submission received.</strong> {pkTime(exam.submittedAt)} (PKT).
        {exam.state !== 'awarded' && <p>Results will appear here after grading.</p>}
      </div>}
      {exam?.state === 'awarded' && <div className="space-y-2">
        {typeof exam.score === 'number' && <p>Your score: <strong>{exam.score} / 100</strong></p>}
        {exam.winner ? <p>You qualified in the top 10.</p> : <p>The top 10 have been awarded access.</p>}
        {sections.includes('tests') && <Link className="inline-block underline font-bold" to="/student/tests?tab=timed">Open Testing Center</Link>}
      </div>}
      {exam?.state === 'open' && !exam.submittedAt && !!exam.paper && <form className="space-y-3"
        onSubmit={event => {
          event.preventDefault();
          if (answer.trim() && window.confirm('Submit this answer? You won’t be able to edit it afterward.'))
            void load(answer.trim());
        }}>
        <div className="whitespace-pre-wrap break-words rounded-xl bg-neutral-50 p-4">{exam.paper}</div>
        <label className="block font-bold" htmlFor="sch-answer">Your answers</label>
        <textarea id="sch-answer" required value={answer} maxLength={20000} rows={8}
          onChange={e => setAnswer(e.target.value)} className="w-full rounded-xl border border-neutral-300 p-3" />
        <button className={button} disabled={busy || !answer.trim()}>Submit scholarship test</button>
      </form>}
      {notice && <p role="alert" className="text-sm text-rose-700">{notice}</p>}
      <button className="min-h-11 text-sm font-semibold underline" type="button" disabled={busy} onClick={() => void load()}>Refresh test status</button>
    </section>
  </StudentShell>;
}
