import React, { useEffect, useRef, useState } from 'react';
import { FilePlus2 } from 'lucide-react';
import { useAuth } from '../../features/auth/AuthContext';
import { getAllOfferings, getOfferingsForTeacher, getTaxonomy, uploadTestPaperToR2 } from '../../lib/db';
import { normalizeBoardKey, normalizeGradeKey } from '../../lib/taxonomy';
import { parseAssessmentWindow } from '../../lib/testDeadline';
import { assessmentExaminer } from '../../lib/assessmentExaminer';
import type { TestPaper } from '../../types';

type Choice = { id:string; board:string; grade:string; subject:string; stream:string; teacherId:string|null; teacher:string; examinerReady:boolean };
const distinct = (values:string[]) => Array.from(new Set(values)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
const datePKT = (ms:number) => new Date(ms + 5 * 3600000).toISOString().slice(0,10);

export default function AddTest({admin, onSuccess, onCancel, onOnline}:{
  admin:boolean; onSuccess:(paper:TestPaper)=>void; onCancel:()=>void; onOnline:()=>void;
}) {
  const {profile}=useAuth();
  const [options,setOptions]=useState<Choice[]>([]);
  const [loading,setLoading]=useState(true), [retry,setRetry]=useState(0);
  const [board,setBoard]=useState(''), [grade,setGrade]=useState(''), [choice,setChoice]=useState('');
  const [title,setTitle]=useState(''), [instructions,setInstructions]=useState('');
  const [marks,setMarks]=useState('30'), [date,setDate]=useState(()=>datePKT(Date.now()+86400000)), [startTime,setStartTime]=useState('21:00'), [time,setTime]=useState('21:30');
  const [file,setFile]=useState<File|null>(null), [error,setError]=useState('');
  const [progress,setProgress]=useState<number|null>(null), lock=useRef(false);
  const busy=progress!==null;
  const requestKey=useRef<string|null>(null);
  useEffect(()=>{
    if(!profile?.id)return;
    let alive=true;
    setLoading(true);setError('');
    Promise.all([admin?getAllOfferings():getOfferingsForTeacher(profile.id),getTaxonomy()]).then(([rows,tax])=>{
      if(!alive)return;
      const streams=new Map(tax.streams.map(s=>[s.id,s.name]));
      const choices:Choice[]=rows.flatMap(o=>{
        const board=normalizeBoardKey(o.class?.board_id||o.board_id), grade=normalizeGradeKey(o.class?.grade||o.grade);
        const subject=String(o.subject?.name||o.subject_name||'').trim(), stream=o.stream_id?streams.get(o.stream_id):'all';
        if(!o.id||!board||board==='ielts'||!grade||!subject||!stream)return [];
        const examiner=assessmentExaminer(o,admin,profile.id);
        if(!examiner)return [];
        return [{id:o.id,board,grade,subject,stream,...examiner}];
      });
      setOptions(choices);
      const boards=distinct(choices.map(c=>c.board));
      setBoard(boards.includes('fbise')?'fbise':boards[0]||'');
    }).catch(()=>{if(alive)setError('Could not load your classes. Please retry.');}).finally(()=>{if(alive)setLoading(false);});
    return ()=>{alive=false;};
  },[admin,profile?.id,profile?.full_name,retry]);
  const classes=options.filter(c=>c.board===board);
  const subjects=classes.filter(c=>c.grade===grade);
  const selected=subjects.find(c=>c.id===choice);
  async function submit(event:React.FormEvent){
    event.preventDefault();
    if(lock.current)return;
    const start=date+'T'+startTime+':00+05:00', due=date+'T'+time+':00+05:00';
    if(!profile?.id||!selected||!title.trim()||!file)return setError('Select a class and add a title and question paper.');
    if(!selected.examinerReady)return setError('The assigned teacher account needs verification before publishing. Check the Faculty directory.');
    if(!Number.isInteger(Number(marks))||Number(marks)<1||Number(marks)>10000)return setError('Enter whole marks between 1 and 10,000.');
    if(!parseAssessmentWindow(start,due))return setError('Choose a future start and a later closing time (PKT).');
    if(!file.size||file.size>25*1024*1024||!/[.](pdf|png|jpe?g)$/i.test(file.name))return setError('Choose a PDF, JPG or PNG up to 25 MB.');
    lock.current=true;setProgress(0);setError('');
    if(!requestKey.current)requestKey.current=crypto.randomUUID();
    try {
      const receipt=await uploadTestPaperToR2(file,{
        title:title.trim(),instructions:instructions.trim()||undefined,board:selected.board,grade:selected.grade,
        subject:selected.subject,stream:selected.stream,total_marks:Number(marks),starts_at:start,due_date:due,
        teacher_id:selected.teacherId,teacher_name:selected.teacher,request_id:requestKey.current,file_type:/[.]pdf$/i.test(file.name)?'pdf':'image',
      },setProgress);
      if(receipt?.success!==true||!receipt.test?.id||receipt.test.status!=='published')throw Error('Publication was not confirmed. Refresh your tests before retrying.');
      onSuccess(receipt.test);
    } catch(err){setError(err instanceof Error?err.message:'Could not publish this test. Check your connection.');}
    finally{lock.current=false;setProgress(null);}
  }
  return <form onSubmit={submit} className="at-compose">
    <div className="at-line"><h2>Add Test</h2>{admin&&<button type="button" disabled={busy} className="at-link" onClick={onOnline}>Write questions online</button>}</div>
    {loading?<p role="status">Loading classes…</p>:!options.length?<p>{error?'':'No eligible subjects are assigned to this account.'} <button type="button" className="at-link" onClick={()=>setRetry(x=>x+1)}>Retry</button></p>:
    <fieldset disabled={busy} className="at-fields">
      <label>Board<select required value={board} onChange={e=>{setBoard(e.target.value);setGrade('');setChoice('');}}>{distinct(options.map(c=>c.board)).map(b=><option value={b} key={b}>{b.toUpperCase()}</option>)}</select></label>
      <label>Grade<select required value={grade} onChange={e=>{setGrade(e.target.value);setChoice('');}}><option value="">Select grade</option>{distinct(classes.map(c=>c.grade)).map(g=><option key={g}>{g}</option>)}</select></label>
      <label className="at-wide">Subject<select required value={choice} onChange={e=>setChoice(e.target.value)}><option value="">Select subject</option>{subjects.map(s=><option key={s.id} value={s.id}>{s.subject}{s.stream!=='all'?' / '+s.stream:''} — {s.teacher}</option>)}</select></label>
      <label className="at-wide">Test title<input required maxLength={160} value={title} onChange={e=>setTitle(e.target.value)} placeholder="e.g. Chapter 3 — Atomic Structure" /></label>
      <label>Total marks<input type="number" min={1} max={10000} step={1} required value={marks} onChange={e=>setMarks(e.target.value)}/></label>
      <div className="at-grader">Grading<strong>{selected?.teacher||'Choose a subject'}</strong>{selected&&!selected.examinerReady&&<small role="status">The assigned teacher must have a verified active account. Refresh classes after the link is corrected.</small>}{selected&&!selected.examinerReady&&<button type="button" className="at-link" onClick={()=>setRetry(x=>x+1)}>Refresh classes</button>}</div>
      <label className="at-wide">Test date (PKT)<input type="date" min={datePKT(Date.now())} required value={date} onChange={e=>setDate(e.target.value)}/></label>
      <label>Start time (PKT)<input type="time" required value={startTime} onChange={e=>setStartTime(e.target.value)}/></label>
      <label>Closing time (PKT)<input type="time" required value={time} onChange={e=>setTime(e.target.value)}/></label>
      <label className="at-wide at-file"><span><FilePlus2 size={18}/>Question paper</span><small>PDF, JPG or PNG up to 25 MB</small><input type="file" required accept=".pdf,.jpg,.jpeg,.png" onChange={e=>{requestKey.current=null;setFile(e.target.files?.[0]||null);}}/></label>
      <label className="at-wide">Instructions (optional)<textarea rows={2} maxLength={3000} value={instructions} onChange={e=>setInstructions(e.target.value)} placeholder="What should students submit?"/></label>
    </fieldset>}
    {error&&<p role="alert" className="at-error">{error}</p>}
    <p>Publishing announces the test. The paper and answer submission unlock automatically at the start and close at the closing time.</p>
    <div className="at-actions"><button className="at-btn" type="button" disabled={busy} onClick={onCancel}>Cancel</button><button type="submit" disabled={busy||!options.length||!!(selected&&!selected.examinerReady)} className="at-btn at-main">{busy?progress===100?'Saving…':'Uploading '+progress+'%':'Publish test'}</button></div>
  </form>;
}
