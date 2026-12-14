import ScholarshipPublicQueue from './ScholarshipPublicQueue';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../features/auth/AuthContext';
import AdminShell from '../../components/admin/AdminShell';

type Exam = { title: string; questions: string[]; seconds_per_question: number; opens: string | null; closes: string | null };
type Entry = { student_id: string; started_at: string; reason?: string; score: number | null; winner: boolean; profiles?: { full_name: string } };
type Track = { grade: string; stream_key: string; label: string };
type Data = { tracks: Track[]; stream: string; exam: Exam | null; entries: Entry[]; count: number; now: string; awardedAt?: string };
const endpoint = '/api/admin/scholarship-exam';
const button = 'min-h-11 rounded-xl bg-neutral-900 px-4 py-2 font-bold text-white disabled:opacity-40';
const field = 'block w-full rounded-xl border border-neutral-300 p-2.5 text-sm';
const toPKField = (value: string) => new Date(Date.parse(value) + 5 * 3600_000).toISOString().slice(0, 16);

export default function ScholarshipExamAdminPage() {
  const [params]=useSearchParams();
  const viewingApplications=params.get('view')==='applications';
  const viewingPublic=params.get('view')==='public-applications';
  return <AdminShell>
    <div className="mx-auto mb-5 flex max-w-4xl flex-wrap gap-3" aria-label="Scholarship navigation">
      <Link className="rounded-xl border border-neutral-200 bg-white px-4 py-2 text-sm font-semibold" aria-current={!viewingApplications&&!viewingPublic?'page':undefined}
        to="/admin/scholarship-test">Exam papers and grading</Link>
      <Link className="rounded-xl border border-neutral-200 bg-white px-4 py-2 text-sm font-semibold" aria-current={viewingApplications?'page':undefined}
        to="/admin/scholarship-test?view=applications">Dashboard applications</Link>
      <Link className="rounded-xl border border-neutral-200 bg-white px-4 py-2 text-sm font-semibold" aria-current={viewingPublic?'page':undefined}
        to="/admin/scholarship-test?view=public-applications">Front-page applications</Link>
    </div>
    {viewingPublic ? <ScholarshipPublicQueue /> : viewingApplications ? <ApplicationQueue /> : <ExamAdminWorkspace />}
  </AdminShell>;
}

function ExamAdminWorkspace() {
  const { session } = useAuth();
  const token = session?.access_token;
  const [grade, setGrade] = useState('9');
  const [stream, setStream] = useState('');
  const [tracks, setTracks] = useState<Track[]>([]);
  const [data, setData] = useState<Data>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [offset, setOffset] = useState(0);
  const [draft, setDraft] = useState({ title: 'December Scholarship Test', paper: '', seconds: '120', opens: '', closes: '' });
  const [grading, setGrading] = useState<{ student: string; answer: string; score: string }>();

  async function request(path: string, body?: Record<string, unknown>) {
    const response = await fetch(endpoint + '?grade=' + encodeURIComponent(grade) + ((stream || data?.stream) ? '&stream=' + encodeURIComponent(stream || data?.stream || '') : '') + (path ? '&' + path.slice(1) : ''), {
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
    setTracks(next.tracks);
    setOffset(page);
    if (loadDraft) {
      const exam = next.exam;
      setDraft(exam ? { title: exam.title, paper: exam.questions.join('\n---\n'), seconds: String(exam.seconds_per_question),
        opens: exam.opens ? toPKField(exam.opens) : '', closes: exam.closes ? toPKField(exam.closes) : '' }
        : { title: (grade === 'IELTS' ? 'IELTS' : 'Grade ' + grade) + ' · ' + (next.tracks.find(track=>track.grade===grade&&track.stream_key===next.stream)?.label || 'Stream') + ' Scholarship Test', paper: '', seconds: '120', opens: '', closes: '' });
    }
  }
  async function perform(task: () => Promise<void>) {
    setBusy(true);
    setNotice('');
    try { await task(); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Try again.'); }
    finally { setBusy(false); }
  }
  useEffect(() => { if (token) void perform(() => refresh(true, 0)); }, [token, grade, stream]);
  const canEdit = !!data && !data.awardedAt && (!data.exam?.opens || Date.parse(data.now) < Date.parse(data.exam.opens));
  const closed = !!data?.exam?.closes && Date.parse(data.now) >= Date.parse(data.exam.closes);

  return <div className="mx-auto max-w-4xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black">Scholarship test</h1>
          <p className="max-w-2xl text-sm text-neutral-700">
            Schedule a distinct live paper for each grade and stream. Grade each submission out of 100, then award the top 10 overall.
            Faster completion breaks tied scores. Awards unlock Testing Center only, from Dec 20.
          </p>
        </div>
        <button type="button" className="min-h-11 text-sm font-semibold underline" disabled={busy}
          onClick={() => void perform(() => refresh(true))}>Refresh</button>
      </header>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-bold">Grade or program
          <select className={field} value={grade} disabled={busy} onChange={event => {
            setData(undefined); setGrading(undefined); setStream(''); setGrade(event.target.value);
          }}>{[...new Set(tracks.length ? tracks.map(track=>track.grade) : ['9','10','11','12','IELTS'])]
            .sort((a,b)=>Number.isNaN(Number(a)) ? 1 : Number.isNaN(Number(b)) ? -1 : Number(a)-Number(b))
            .map(g=><option key={g} value={g}>{g==='IELTS' ? g : 'Grade ' + g}</option>)}</select>
        </label>
        <label className="block text-sm font-bold">Stream
          <select className={field} value={stream || data?.stream || ''} disabled={busy || !data} onChange={event => {
            setData(undefined); setGrading(undefined); setStream(event.target.value);
          }}>{!data && <option value="">Loading streams…</option>}
            {tracks.filter(track=>track.grade===grade).map(track=>
              <option key={track.stream_key} value={track.stream_key}>{track.label}</option>)}</select>
        </label>
      </div>
      {notice && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">{notice}</p>}
      {!data && busy && <p role="status">Loading scholarship test…</p>}
      {data?.exam && !data.exam.opens && <p className="rounded-xl bg-amber-50 p-3 text-sm font-semibold">Private draft. Students cannot see these questions until the scheduled opening time.</p>}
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
        <button className={button} disabled={busy}>{data?.exam?.opens ? 'Update scheduled paper' : 'Schedule scholarship test'}</button>
      </form>}
      {data?.exam?.opens && <section className="space-y-4 rounded-2xl border border-neutral-200 bg-white p-5">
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
    </div>;
}

type Decision = 'approved' | 'declined';
type Applicant = {
  student_id: string; grade: string; stream_key: string; motivation: string;
  status: 'pending' | Decision; submitted_at: string; review_note?: string | null;
  profiles?: { full_name?: string };
};

function ApplicationQueue() {
  const { session }=useAuth();
  const token=session?.access_token;
  const [entries,setEntries]=useState<Applicant[]>([]);
  const [count,setCount]=useState(0);
  const [offset,setOffset]=useState(0);
  const [status,setStatus]=useState<'pending'|Decision>('pending');
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [choice,setChoice]=useState<{ student:string; decision:Decision; note:string }>();
  const base=endpoint+'?applications=1';

  async function fetchQueue(page=offset, signal?:AbortSignal) {
    const result=await fetch(base+'&status='+status+'&offset='+page,{
      headers:{Authorization:'Bearer '+token},signal,
    });
    const data=await result.json();
    if (!result.ok) throw new Error(data.error || 'Could not load applications.');
    if (!signal?.aborted) { setEntries(data.applications); setCount(data.count); setOffset(page); }
  }
  async function refresh(page=offset) {
    setBusy(true);
    setNotice('');
    try { await fetchQueue(page); }
    catch(error) { setNotice(error instanceof Error ? error.message : 'Could not load applications.'); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    if (!token) return;
    const controller=new AbortController();
    setBusy(true);
    setNotice('');
    void fetchQueue(0,controller.signal).catch(error=>{
      if (!controller.signal.aborted) setNotice(error instanceof Error ? error.message : 'Could not load applications.');
    }).finally(()=>{ if (!controller.signal.aborted) setBusy(false); });
    return ()=>controller.abort();
  },[status,token]);

  async function decide(entry:Applicant) {
    if (!choice) return;
    setBusy(true);
    setNotice('');
    try {
      const result=await fetch(base,{
        method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify({student:entry.student_id,decision:choice.decision,note:choice.note,submittedAt:entry.submitted_at}),
      });
      const data=await result.json();
      if (!result.ok) throw new Error(data.error || 'Could not save the decision.');
      await fetchQueue(entries.length===1 ? Math.max(0,offset-25) : offset);
      setNotice((choice.decision==='approved' ? 'Approved. The student can now see the Scholarship Test.' : 'Application declined.') +
        (data.emailAccepted ? ' Student email accepted for delivery.' : ' Student email could not be sent.') +
        (data.adminEmailAccepted ? '' : ' Admin email could not be sent.'));
      setChoice(undefined);
    } catch(error) { setNotice(error instanceof Error ? error.message : 'Could not save the decision.'); }
    finally { setBusy(false); }
  }

  return <section className="mx-auto max-w-4xl space-y-4 rounded-2xl border border-neutral-200 bg-white p-5">
    <h1 className="text-2xl font-black">Scholarship applications</h1>
    <p className="text-sm text-neutral-700">Review applicants before they can enter their assigned exam. Approval does not change tuition, booklet purchases, or awards.</p>
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex items-center gap-2 text-sm font-bold">Status
        <select className={field} aria-label="Application status" value={status} disabled={busy} onChange={event=>{
          setEntries([]);setChoice(undefined);setStatus(event.target.value as typeof status);
        }}>
          <option value="pending">Pending</option><option value="approved">Approved</option><option value="declined">Declined</option>
        </select>
      </label>
      <button type="button" className="min-h-11 text-sm font-semibold underline" disabled={busy} onClick={()=>void refresh()}>Refresh</button>
    </div>
    {notice && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm">{notice}</p>}
    {busy && entries.length===0 && <p role="status">Loading applications…</p>}
    {!busy && entries.length===0 && !notice && <p>No {status} applications.</p>}
    {entries.map(entry=><article key={entry.student_id} className="space-y-3 rounded-xl border border-neutral-200 p-4">
      <div>
        <h2 className="font-bold">{entry.profiles?.full_name || 'Student'}</h2>
        <p className="text-sm text-neutral-700">{entry.grade==='IELTS'?'IELTS':'Grade '+entry.grade} · {entry.stream_key.replace(/-/g,' ')} · {entry.status}</p>
      </div>
      <p className="whitespace-pre-wrap break-words text-sm">{entry.motivation}</p>
      {entry.review_note && <p className="rounded-lg bg-neutral-50 p-2 text-sm">Previous note: {entry.review_note}</p>}
      {choice?.student===entry.student_id ? <form className="space-y-3" onSubmit={event=>{event.preventDefault(); void decide(entry);}}>
        {choice.decision==='declined' && <label className="block text-sm">Reason shown to the student (optional)
          <input className={field} value={choice.note} maxLength={240} onChange={event=>setChoice({...choice,note:event.target.value})}/>
        </label>}
        <p className="text-sm">{choice.decision==='approved'?'Allow this student to take their assigned scholarship test?':'Decline this application? If the student has already started, the decision will not change.'}</p>
        <button className={button} disabled={busy}>{choice.decision==='approved'?'Confirm approval':'Confirm decline'}</button>
        <button type="button" className="ml-3 min-h-11 underline" onClick={()=>setChoice(undefined)} disabled={busy}>Cancel</button>
      </form> : <div className="flex flex-wrap gap-2">
        {entry.status!=='approved' && <button type="button" className={button} disabled={busy}
          onClick={()=>setChoice({student:entry.student_id,decision:'approved',note:''})}>Approve</button>}
        {entry.status!=='declined' && <button type="button" className="min-h-11 rounded-xl border border-neutral-300 px-4 text-sm font-semibold" disabled={busy}
          onClick={()=>setChoice({student:entry.student_id,decision:'declined',note:''})}>Decline</button>}
      </div>}
    </article>)}
    {count>25 && <div className="flex gap-3">
      <button type="button" className={button} disabled={busy||offset===0} onClick={()=>void refresh(Math.max(0,offset-25))}>Previous</button>
      <button type="button" className={button} disabled={busy||offset+25>=count} onClick={()=>void refresh(offset+25)}>Next</button>
    </div>}
  </section>;
}
