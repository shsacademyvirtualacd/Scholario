import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import { Calendar, CheckCircle2, Clock, FileText, GraduationCap, Plus, Search, Upload, Users, AlertCircle } from 'lucide-react';
import {toast} from 'sonner';
import {getAllOfferings, getAllTeachers, getTaxonomy} from '../../lib/db';
import {normalizeBoardKey, BOARDS} from '../../lib/taxonomy';
import {importedExamBounds, isImportedExamOpen} from '../../lib/importedExamWindow';
import {getPKTTodayString} from '../../lib/testSessionService';
import {canPublishReadyFbiseEntry, canTeacherPrepareEntry, createFbiseEntry, deleteFbiseEntry,
  formatScheduleDateChip, formatScheduleTimeRangePKT, getFbiseScheduleSettings, listFbiseEntriesAdmin,
  listFbiseEntriesForTeacher, listFbiseEntriesForStudent, normalizeFbiseGrade, publishReadyFbiseEntry,
  scheduleClockMinutes, updateFbiseEntry, validateScheduleTiming, type FbiseScheduleEntry,
  type FbiseScheduleSettings, type FbiseEntryInput} from '../../lib/fbiseScheduleImportService';
import type {ClassOffering, TestPaper} from '../../types';
import TestSetupModal from './TestSetupModal';
import './assessment-centre.css';

type Role = 'admin'|'teacher'|'student';
import {assessmentStage,type AssessmentStage as Stage} from '../../lib/assessmentCentreState';
const statusLabel:Record<Stage,string>={draft:'Draft',prepare:'Paper required',ready:'Ready for release',awaiting:'Awaiting release',live:'Open now',completed:'Completed',missed:'Not released',invalid:'Needs correction'};
type NavItem = {key:string; label:string; detail:string; icon?:React.ElementType; id?:string};
export function AssessmentNavigation({role,active,onSelect,items,action}:{role:Role;active:string;onSelect:(id:string)=>void;items:NavItem[];action?:React.ReactNode}) {
  const subtitle=role==='admin'?'Plan examinations, assign examiners and oversee results.':role==='teacher'?'Prepare your assigned papers, release exams and mark submissions.':'Find your scheduled exams, submit answers and review feedback.';
  return <div className="ac-navigation">
    <header className="ac-hero"><div><span className="ac-eyebrow">SCHOLARIO · ACADEMIC ASSESSMENT</span><h1>Assessment Centre</h1><p>{subtitle}</p></div><GraduationCap className="ac-hero-icon" aria-hidden="true"/></header>
    <nav aria-label="Assessment Centre areas" className="ac-tabs">{items.map(({key,label,detail,icon:Icon,id})=><button id={id} key={key} type="button" aria-current={active===key?'page':undefined} className={active===key?'ac-tab ac-tab-active':'ac-tab'} onClick={()=>onSelect(key)}>{Icon&&<Icon size={19} aria-hidden="true"/>}<span><strong>{label}</strong><small>{detail}</small></span></button>)}</nav>
    {action&&<div className="ac-action">{action}</div>}
  </div>;
}

interface OfferingChoice {id:string; board:string; grade:string; subject:string;stream:string;teacherId:string;teacherUser:string|null;teacherName:string}
const boardLabel=(id:string)=>BOARDS.find(b=>b.id===normalizeBoardKey(id))?.shortName||id;
const stageRank:Record<Stage,number>={live:0,awaiting:1,prepare:2,ready:2,draft:3,invalid:4,missed:4,completed:4};
const basicForm=()=>({board:'',grade:'',offering:'',examiner:'',title:'',date:getPKTTodayString(),start:'21:00',end:'21:30',marks:'30',syllabus:'',instructions:''});
interface Props {role:Role; userId?:string|null; availableTests?:TestPaper[]; onOpenLinkedTest?:(id:string)=>void|Promise<void>; onImport?:()=>void}
export default function AssessmentCentre({role,userId,availableTests=[],onOpenLinkedTest,onImport}:Props) {
  // Account/role changes invalidate this entire component at the route boundary.
  const [rows,setRows]=useState<FbiseScheduleEntry[]>([]),[error,setError]=useState<string|null>(null),[loading,setLoading]=useState(true);
  const [now,setNow]=useState(Date.now()),[settings,setSettings]=useState<FbiseScheduleSettings|null>(null);
  const [scopeError,setScopeError]=useState<string|null>(null),[choices,setChoices]=useState<OfferingChoice[]>([]),[examinerList,setExaminerList]=useState<Array<{id:string;user_id:string;name:string}>>([]),[configLoading,setConfigLoading]=useState(role==='admin');
  const [query,setQuery]=useState(''),[scope,setScope]=useState<'all'|'live'|'upcoming'|'history'|'draft'>('all');
  const [form,setForm]=useState(basicForm),[editing,setEditing]=useState<FbiseScheduleEntry|null>(null),[formOpen,setFormOpen]=useState(false);
  const [formError,setFormError]=useState<string|null>(null),[busy,setBusy]=useState(false),[setup,setSetup]=useState<FbiseScheduleEntry|null>(null);
  const [confirm,setConfirm]=useState<{entry:FbiseScheduleEntry;kind:'cancel'|'delete'}|null>(null);
  const [page,setPage]=useState(1);
  const request=useRef(0),mutating=useRef(false),lastLoad=useRef(false);
  const refresh=useCallback(async(quiet=false)=>{
    if(!userId){setRows([]);setLoading(false);setError('Please sign in again.');return;}
    if(lastLoad.current&&quiet)return;
    const version=++request.current;lastLoad.current=true;
    if(!quiet)setLoading(true);
    try{
      const data=await (role==='admin'?listFbiseEntriesAdmin():role==='teacher'?listFbiseEntriesForTeacher(userId):listFbiseEntriesForStudent({}));
      if(version===request.current){setNow(Date.now());setRows(data);setError(null);}
    }catch(e){if(version===request.current){setError(e instanceof Error?e.message:'Could not load assessments.');setRows([]);}}
    finally{if(version===request.current){setLoading(false);lastLoad.current=false;}}
  },[role,userId]);
  useEffect(()=>{
    request.current++;lastLoad.current=false;setRows([]);setError(null);setSetup(null);setConfirm(null);void refresh();
    const tick=()=>{
      if(document.visibilityState==='visible'){setNow(Date.now());void refresh(true);}
    };
    const interval=window.setInterval(tick,role==='admin'?30000:10000);
    window.addEventListener('focus',tick);
    document.addEventListener('visibilitychange',tick);
    return()=>{
      request.current++;lastLoad.current=false;
      window.clearInterval(interval);
      window.removeEventListener('focus',tick);
      document.removeEventListener('visibilitychange',tick);
    };
  },[refresh,role]);
  useEffect(()=>{
    let alive=true;
    if(role==='teacher')getFbiseScheduleSettings().then(s=>{if(alive)setSettings(s);}).catch(()=>{if(alive)setScopeError('Paper preparation settings unavailable.');});
    if(role==='admin'){
      setConfigLoading(true);
      Promise.all([getAllOfferings(),getTaxonomy(),getAllTeachers()]).then(([offerings,taxonomy,teachers])=>{
        const streams=new Map(taxonomy.streams.map(s=>[s.id,s.name]));
        const mapped=offerings.flatMap((o:ClassOffering)=>{
          const t=o.teacher,board=normalizeBoardKey(o.class?.board_id||o.board_id),grade=normalizeFbiseGrade(o.class?.grade||o.grade);
          const subject=String(o.subject_name||o.subject?.name||'').trim(),stream=o.stream_id?streams.get(o.stream_id):'General';
          if(!o.id||!board||!grade||!subject||!stream)return [];
          // IELTS practice remains separate. Scheduled school and Cambridge assessments use actual offerings.
          if(board==='ielts')return [];
          return [{id:o.id,board,grade,subject,stream,teacherId:o.teacher_id||'',teacherUser:t?.user_id||null,teacherName:t?.full_name||''}];
        });
        if(alive){setChoices(mapped);setExaminerList(teachers.filter(t=>t.is_active&&!t.directory_archived_at&&!!t.user_id).map(t=>({id:t.id,user_id:t.user_id!,name:t.full_name})));setScopeError(null);}
      }).catch(()=>{if(alive){setChoices([]);setScopeError('Class offerings could not be verified. Do not create an exam until they load.');}}).finally(()=>{if(alive)setConfigLoading(false);});
    }
    return()=>{alive=false;};
  },[role,userId]);
  const boards=useMemo(()=>Array.from(new Set(choices.map(c=>c.board))).sort(),[choices]);
  const grades=useMemo(()=>Array.from(new Set(choices.filter(c=>c.board===form.board).map(c=>c.grade)))
    .sort((a,b)=>a.localeCompare(b,'en',{numeric:true})),[choices,form.board]);
  const subjects=useMemo(()=>choices.filter(c=>c.board===form.board&&c.grade===form.grade),[choices,form.board,form.grade]);
  const formRef=useRef<HTMLFormElement>(null);
  const confirmRef=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    if(formOpen){
      formRef.current?.scrollIntoView({block:'start'});
      formRef.current?.querySelector('select')?.focus({preventScroll:true});
    }
  },[formOpen,editing]);
  useEffect(()=>{
    const modal=confirmRef.current;
    if(confirm&&modal&&!modal.open)modal.showModal();
    return ()=>modal?.close();
  },[confirm]);

  // Recompute stages on a boundary or data change. No full-list sorting every second.
  const entries=useMemo(()=>rows.map(entry=>({entry,stage:assessmentStage(entry,now)}))
    .sort((a,b)=>{
      const order=stageRank[a.stage]-stageRank[b.stage];
      if(order)return order;
      const dateOrder=(a.entry.test_date||'').localeCompare(b.entry.test_date||'')||
        (a.entry.start_time||'').localeCompare(b.entry.start_time||'');
      return stageRank[a.stage]===4?-dateOrder:dateOrder;
    }),[rows,now]);
  useEffect(()=>{
    const clock=Date.now();
    let next=clock+60000;
    for(const row of rows){
      const windowBounds=importedExamBounds(row);
      if(!windowBounds)continue;
      for(const at of [windowBounds.start,windowBounds.end+1]){
        if(at>now&&at<next)next=at;
      }
    }
    const id=window.setTimeout(()=>setNow(Date.now()),Math.max(1,next-clock));
    return ()=>window.clearTimeout(id);
  },[rows,now]);
  const counts=useMemo(()=>({live:entries.filter(x=>x.stage==='live').length,upcoming:entries.filter(x=>['prepare','ready','awaiting'].includes(x.stage)).length,
    history:entries.filter(x=>['completed','missed','invalid'].includes(x.stage)).length,draft:entries.filter(x=>x.stage==='draft').length}),[entries]);
  const matching=entries.filter(({entry,stage})=>{
    const q=query.trim().toLowerCase();
    return (scope==='all'||scope==='live'&&stage==='live'||scope==='upcoming'&&['prepare','ready','awaiting'].includes(stage)||scope==='history'&&['completed','missed','invalid'].includes(stage)||scope==='draft'&&stage==='draft')&&
    (!q||[entry.subject,entry.grade,entry.stream,entry.board_id,entry.session_name,entry.teacher_name,entry.test_date].some(v=>String(v||'').toLowerCase().includes(q)));
  });
  const visible=matching.slice(0,page*20);
  const assigned=(e:FbiseScheduleEntry)=>e.teacher_user_id===userId||(!e.teacher_user_id&&e.teacher_id===userId);
  const allowSetup=(e:FbiseScheduleEntry)=>role==='admin'?e.status==='published'&&Boolean(importedExamBounds(e)&&now<importedExamBounds(e)!.start):role==='teacher'&&assigned(e)&&canTeacherPrepareEntry(e,settings,now);
  const allowPublish=(e:FbiseScheduleEntry)=>role!=='student'&&(role==='admin'||assigned(e))&&canPublishReadyFbiseEntry(e,now);
  const withMutation=async(action:()=>Promise<void>)=>{
    if(mutating.current)return;mutating.current=true;setBusy(true);setFormError(null);
    try{await action();await refresh();}catch(e){const msg=e instanceof Error?e.message:'Operation not confirmed. Reload before trying again.';setFormError(msg);toast.error(msg);}
    finally{setBusy(false);mutating.current=false;}
  };
  const create=(entry?:FbiseScheduleEntry)=>{
    if(role!=='admin')return;setFormError(null);setEditing(entry||null);
    if(entry){const matched=choices.find(c=>c.board===normalizeBoardKey(entry.board_id)&&c.grade===normalizeFbiseGrade(entry.grade)&&c.subject===entry.subject&&String(c.stream).toLowerCase()===String(entry.stream||'General').toLowerCase());
      setForm({board:matched?.board||'',grade:matched?.grade||'',offering:matched?.id||'',examiner:entry.teacher_id||'',title:entry.session_name||'',date:entry.test_date,start:entry.start_time?.slice(0,5)||'',end:entry.end_time?.slice(0,5)||'',marks:String(entry.total_marks||''),syllabus:entry.syllabus||'',instructions:entry.instructions||''});
    }else setForm(basicForm());
    setFormOpen(true);
  };
  const save=(publish:boolean)=>void withMutation(async()=>{
    const c=subjects.find(o=>o.id===form.offering);
    const examiner=examinerList.find(t=>t.id===form.examiner);
    if(!c||!examiner||!form.title.trim())throw Error('Select a class offering and active examiner, and enter the assessment name.');
    const duration=scheduleClockMinutes(form.end)-scheduleClockMinutes(form.start);
    const data:FbiseEntryInput={board_id:c.board,grade:c.grade,stream:c.stream,subject:c.subject,teacher_id:examiner.id,teacher_user_id:examiner.user_id,teacher_name:examiner.name,
      session_name:form.title.trim(),test_date:form.date,start_time:form.start,end_time:form.end,duration_minutes:duration,total_marks:Number(form.marks),
      phase:editing?.phase||'custom',phase_label:editing?.phase_label||'Scheduled assessment',syllabus:form.syllabus.trim(),instructions:form.instructions.trim(),status:publish?'published':'draft'};
    const issues=validateScheduleTiming(data,true);
    if(Number(form.marks)>10000)throw Error('Total marks cannot exceed 10,000.');
    if(issues.length)throw Error('Check '+issues.join(', '));
    if(Date.parse(form.date+'T'+form.start+':00+05:00')<=Date.now())throw Error('Choose a future start time in Pakistan time.');
    // No separate timetable row or second publish state: one authoritative schedule entry.
    const saved=editing?await updateFbiseEntry(editing.id,data,userId||'',editing.updated_at):await createFbiseEntry(data,userId||'');
    if(!saved.id)throw Error('Exam save not confirmed.');
    setFormOpen(false);setEditing(null);setPage(1);setQuery('');setScope(publish?'upcoming':'draft');toast.success(publish?'Exam scheduled. Prepare the paper before the start time.':'Draft saved.');
  });
  const openStudent=async(e:FbiseScheduleEntry)=>{
    if(role!=='student'||!isImportedExamOpen(e,Date.now())){toast.error('This assessment is not open.');return;}
    if(e.linked_test_id&&onOpenLinkedTest){await onOpenLinkedTest(e.linked_test_id);return;}
    if(e.test_url&&/^https:\/\//i.test(e.test_url)){window.open(e.test_url,'_blank','noopener,noreferrer');return;}
    toast.error('Paper is not available. Ask your examiner to verify release.');
  };
  return <section className="ac-workspace" aria-label="Assessment schedule">
    {role==='admin'&&<div className="ac-admin-actions"><div><span className="ac-eyebrow ac-dark">EXAM OPERATIONS</span><h2>Schedule &amp; release</h2><p>Choose the exact class offering and assigned examiner, then prepare the paper.</p></div><div className="ac-button-row">{onImport&&<button type="button" className="ac-secondary" onClick={onImport}><Upload size={16}/> Import timetable</button>}<button type="button" className="ac-primary" disabled={configLoading||!choices.length||!examinerList.length||busy||formOpen} onClick={()=>create()}><Plus size={18}/> Schedule exam</button></div></div>}
    <div className="ac-metrics">{([{id:'live',label:'Open now',icon:Clock},{id:'upcoming',label:'Scheduled',icon:Calendar},{id:'history',label:'History',icon:CheckCircle2},...(role==='admin'?[{id:'draft',label:'Drafts',icon:FileText}]:[])] as const).map(metric=><button key={metric.id} type="button" aria-pressed={scope===metric.id} className={'ac-metric '+(scope===metric.id?'ac-metric-active':'')} onClick={()=>{setScope(metric.id as typeof scope);setPage(1);}}><metric.icon size={19}/><strong>{loading||error?'—':counts[metric.id as keyof typeof counts]}</strong><span>{metric.label}</span></button>)}</div>
    {scopeError&&<div className="ac-error" role="alert">{scopeError}</div>}
    {role==='admin'&&!configLoading&&!scopeError&&(!choices.length||!examinerList.length)&&<div className="ac-error" role="alert">No class offering or linked active examiner is available. Configure the class and teacher directory first.</div>}
    {formOpen&&role==='admin'&&<form ref={formRef} className="ac-form" onSubmit={e=>{e.preventDefault();save(true);}}><div className="ac-section-head"><h3>{editing?'Edit assessment':'New assessment'}</h3><button className="ac-secondary" type="button" disabled={busy} onClick={()=>setFormOpen(false)}>Cancel</button></div>
      <div className="ac-form-grid">
        <label>Board
          <select required value={form.board} onChange={event=>{
            const board=event.currentTarget.value;
            setForm(f=>({...f,board,grade:'',offering:'',examiner:''}));
          }}>
            <option value="">Choose board</option>
            {boards.map(board=><option key={board} value={board}>{boardLabel(board)}</option>)}
          </select>
        </label>
        <label>Grade
          <select required disabled={!form.board} value={form.grade} onChange={event=>{
            const grade=event.currentTarget.value;
            setForm(f=>({...f,grade,offering:'',examiner:''}));
          }}>
            <option value="">Choose grade</option>
            {grades.map(grade=><option key={grade} value={grade}>{grade}</option>)}
          </select>
        </label>
        <label className="ac-wide">Subject and stream
          <select required disabled={!form.grade} value={form.offering} onChange={event=>{
            const offering=event.currentTarget.value;
            const teacher=subjects.find(c=>c.id===offering)?.teacherId;
            const examiner=examinerList.find(t=>t.id===teacher)?.id||'';
            setForm(f=>({...f,offering,examiner}));
          }}>
            <option value="">Choose subject</option>
            {subjects.map(c=><option key={c.id} value={c.id}>{c.subject} · {c.stream}{c.teacherName?' · '+c.teacherName:''}</option>)}
          </select>
        </label>
      <label className="ac-wide">Assigned examiner<select required value={form.examiner} onChange={e=>setForm(f=>({...f,examiner:e.target.value}))}><option value="">Choose an active linked teacher</option>{examinerList.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      <label className="ac-wide">Assessment name<input required maxLength={100} value={form.title} placeholder="e.g. Revision Test 1" onChange={e=>setForm(f=>({...f,title:e.target.value}))}/></label><label>Exam date<input required type="date" min={getPKTTodayString()} value={form.date} onChange={e=>setForm(f=>({...f,date:e.target.value}))}/></label><fieldset className="ac-wide min-w-0"><legend className="mb-2 text-xs font-bold">Evening slots (PKT)</legend>
          <div className="ac-button-row">{[['21:00','21:30','9:00 – 9:30 PM'],['21:30','22:00','9:30 – 10:00 PM']].map(([start,end,label])=>(
            <button key={start} className="ac-secondary" type="button" aria-pressed={form.start===start&&form.end===end}
              onClick={()=>setForm(f=>({...f,start,end}))}>
              {form.start===start&&form.end===end&&<CheckCircle2 aria-hidden="true" size={16}/>}{label}
            </button>
          ))}</div>
          <p className="ac-note mt-2">Choose a slot or set your own opening and closing times below.</p>
        </fieldset>
        <label>Opening time (PKT)<input required type="time" value={form.start} onChange={e=>setForm(f=>({...f,start:e.target.value}))}/></label><label>Closing time (PKT)<input required type="time" value={form.end} onChange={e=>setForm(f=>({...f,end:e.target.value}))}/></label><label>Total marks<input required type="number" min="1" max="10000" step="1" value={form.marks} onChange={e=>setForm(f=>({...f,marks:e.target.value}))}/></label><label className="ac-wide">Syllabus<textarea rows={2} value={form.syllabus} onChange={e=>setForm(f=>({...f,syllabus:e.target.value}))}/></label><label className="ac-wide">Instructions<textarea rows={2} value={form.instructions} onChange={e=>setForm(f=>({...f,instructions:e.target.value}))}/></label></div>
      {formError&&<p className="ac-error" role="alert">{formError}</p>}<div className="ac-button-row"><button className="ac-secondary" type="button" disabled={busy} onClick={()=>save(false)}>Save draft</button><button className="ac-primary" type="submit" disabled={busy}>{busy?'Saving…':'Confirm schedule'}</button></div></form>}
    <div className="ac-section-head"><h3>{role==='student'?'Your assessments':'Assessment schedule'}</h3><button className="ac-secondary" type="button" onClick={()=>{setScope('all');setQuery('');setPage(1);}}>All assessments</button></div>
    <div className="ac-search"><Search size={17}/><input aria-label="Search assessments" value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}} placeholder="Find subject, class, exam or date"/></div>
    {loading?<div className="ac-empty" role="status">Loading verified assessments…</div>:error?<div className="ac-empty" role="alert"><AlertCircle size={24}/><h3>Schedule unavailable</h3><p>{error}</p><button className="ac-secondary" type="button" onClick={()=>void refresh()}>Try again</button></div>:visible.length===0?<div className="ac-empty"><Calendar size={30}/><h3>{query?'No matching assessments':'No assessments here yet'}</h3><p>{role==='admin'?'Schedule a new exam or import a timetable.':role==='teacher'?'Your assigned examinations will appear when the administrator schedules them.':'Your scheduled exams will appear when assigned to your class.'}</p></div>:<div className="ac-list">{visible.map(({entry:e,stage})=><article className="ac-card" key={e.id}><div className="ac-card-top"><span className={'ac-status ac-'+stage}>{role==='student'&&['prepare','ready'].includes(stage)?'Scheduled':statusLabel[stage]}</span><span>{formatScheduleDateChip(e.test_date)}</span></div><h3>{e.subject}</h3><p className="ac-title">{e.session_name||e.phase_label}</p><div className="ac-meta"><span>{boardLabel(e.board_id)} · {e.grade} · {e.stream||'General'}</span><span><Clock size={15}/>{formatScheduleTimeRangePKT(e.start_time,e.end_time)}</span><span><FileText size={15}/>{e.total_marks??'—'} marks</span>{role!=='student'&&<span><Users size={15}/>{e.teacher_name||'No examiner assigned'}</span>}</div>{e.syllabus&&<p className="ac-syllabus"><strong>Syllabus</strong><br/>{e.syllabus}</p>}
      {e.instructions&&(role!=='student'||stage==='live')&&<p className="ac-syllabus"><strong>Instructions</strong><br/>{e.instructions}</p>}
      {stage==='completed'&&e.result_summary&&<p className="ac-syllabus"><strong>Results</strong><br/>{e.result_summary}</p>}
      {role==='student'?<div className="ac-card-actions">{stage==='live'?<button type="button" className="ac-primary" onClick={()=>void openStudent(e)}>Open assessment</button>:<span className="ac-note">{stage==='completed'?'Review submitted work in My work.':stage==='awaiting'?'Wait for your examiner to release the paper.':stage==='missed'?'The assessment was not released during its window.':stage==='invalid'?'Schedule needs correction.': 'Paper unlocks when released during the scheduled window.'}</span>}</div>:<div className="ac-card-actions">
      {allowSetup(e)&&<button type="button" className="ac-primary" onClick={()=>setSetup(e)}>{e.setup_status==='ready'?'Review prepared paper':'Prepare paper'}</button>}
      {allowPublish(e)&&<button type="button" className="ac-primary" disabled={busy} onClick={()=>void withMutation(async()=>{await publishReadyFbiseEntry(e);toast.success('Paper released for eligible students.');})}>Release to students</button>}
      {role==='admin'&&['draft','prepare','ready','awaiting','invalid'].includes(stage)&&e.setup_status!=='ready'&&!e.linked_test_id&&!e.paper_file_path&&!e.test_url&&<button className="ac-secondary" type="button" disabled={busy||formOpen} onClick={()=>create(e)}>{e.status==='draft'?'Edit and schedule':'Edit details'}</button>}
      {role==='admin'&&e.status==='draft'&&<button className="ac-secondary" type="button" disabled={busy||formOpen} onClick={()=>{setFormError(null);setConfirm({entry:e,kind:'delete'});}}>Delete draft</button>}
      {role==='admin'&&e.status!=='draft'&&e.status!=='closed'&&<button className="ac-secondary" type="button" disabled={busy||formOpen} onClick={()=>{setFormError(null);setConfirm({entry:e,kind:'cancel'});}}>Close exam</button>}
      {role==='teacher'&&!assigned(e)&&<span className="ac-note">View only. An administrator must assign you.</span>}
      </div>}</article>)}</div>}
    {visible.length<matching.length&&<button className="ac-secondary" type="button" onClick={()=>setPage(p=>p+1)}>Show more ({matching.length-visible.length} remaining)</button>}
    {confirm&&<dialog ref={confirmRef} className="ac-dialog" aria-labelledby="ac-confirm-title"
      onCancel={event=>{event.preventDefault();if(!busy)setConfirm(null);}}>
      <div className="ac-form">
        <h3 id="ac-confirm-title">{confirm.kind==='delete'?'Delete this draft?':'Close this assessment?'}</h3>
        <p><strong>{confirm.entry.subject} · {confirm.entry.session_name}</strong><br/>
          {boardLabel(confirm.entry.board_id)} · {confirm.entry.grade} · {formatScheduleDateChip(confirm.entry.test_date)}<br/>
          {formatScheduleTimeRangePKT(confirm.entry.start_time,confirm.entry.end_time)}</p>
        <p>{confirm.kind==='cancel'?'Students will no longer be able to start or submit this assessment. Existing submissions will remain.':'This draft will be permanently deleted.'}</p>
        {formError&&<p role="alert" className="ac-error">{formError}</p>}
        <div className="ac-button-row">
          <button className="ac-secondary" type="button" disabled={busy} onClick={()=>setConfirm(null)}>Go back</button>
          <button className="ac-primary" type="button" disabled={busy} onClick={()=>void withMutation(async()=>{
            if(confirm.kind==='delete')await deleteFbiseEntry(confirm.entry.id,confirm.entry.updated_at);
            else await updateFbiseEntry(confirm.entry.id,{status:'closed'},userId||'',confirm.entry.updated_at);
            setConfirm(null);
            toast.success(confirm.kind==='delete'?'Draft deleted.':'Assessment closed.');
          })}>{busy?'Saving…':confirm.kind==='delete'?'Delete draft':'Close exam'}</button>
        </div>
      </div>
    </dialog>}
    {setup&&<TestSetupModal open={true} entry={setup} actorUserId={userId||''} availableTests={availableTests} actorCanPublish={role==='admin'} teacherCanPublishReady={role==='teacher'&&assigned(setup)} teacherSettings={settings} onClose={()=>setSetup(null)} onSaved={()=>refresh()}/>}
  </section>;
}
