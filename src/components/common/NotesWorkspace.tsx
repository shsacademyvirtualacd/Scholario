import React, { useMemo, useState } from 'react';
import { BookOpen, FileText, Image as ImageIcon, Download, Loader2, ChevronRight, Upload, Search, Bot, MessageSquare, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import type { Note } from '../../types';
import { MathText } from './MathText';
import { downloadNoteBlob } from '../../lib/db';
import { formatStandardDate } from '../../utils/studentFormatting';
import './notes-workspace.css';

import { noteSubject, noteTitle, noteFormat, noteMonth, sortNotes } from './noteWorkspaceModel';
export { noteSubject } from './noteWorkspaceModel';
type FilterOption={value:string;label:string};
export const NotesFilter:React.FC<{label:string;value:string;onChange:(v:string)=>void;options:FilterOption[]}>=({label,value,onChange,options})=>(
  <label className="sch-notes-filter"><span>{label}</span><select value={value} onChange={e=>onChange(e.target.value)}>{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
);
function NoteRow({note,onView,onDelete,deleting,blocked}:{note:Note;onView:(n:Note)=>void;onDelete?:(id:string)=>void;deleting?:boolean;blocked?:boolean}){
  const [busy,setBusy]=useState(false),[progress,setProgress]=useState(0);
  const format=noteFormat(note);
  const Icon=/^(IMAGE|PNG|JPG|JPEG|WEBP|GIF)$/.test(format)?ImageIcon:FileText;
  const grade=note.offering?.grade || note.offering?.class?.grade;
  const handleDownload=async()=>{
    if(busy||blocked||deleting)return;
    setBusy(true);setProgress(0);
    try{await downloadNoteBlob(note,setProgress);}
    catch{toast.error('Could not download this document. Please try again.');}
    finally{setBusy(false);setProgress(0);}
  };
  return <article className="sch-note-row" aria-busy={busy||deleting}>
    <span className="sch-note-file-icon" aria-hidden="true"><Icon size={21}/></span>
    <div className="sch-note-copy">
      <button className="sch-note-title" type="button" disabled={blocked||deleting} onClick={()=>onView(note)}><MathText text={noteTitle(note)}/></button>
      {note.title&&note.title!==noteTitle(note)&&<p className="sch-note-subtitle"><MathText text={note.title}/></p>}
      <p>{noteSubject(note)}{grade? ' · '+(/^\d+$/.test(String(grade))?'Grade '+grade:String(grade)):''} · {format}</p>
      <p className="sch-note-date">{formatStandardDate(note.created_at)}</p>
    </div>
    <div className="sch-note-actions">
      <button type="button" disabled={blocked||deleting} onClick={()=>onView(note)} aria-label={'Preview '+noteTitle(note)}>Open <ChevronRight size={15}/></button>
      <button type="button" disabled={blocked||busy||deleting} onClick={handleDownload} aria-label={'Download '+noteTitle(note)}>{busy?<><Loader2 className="animate-spin" size={16}/>{progress>0?progress+'%':'Wait'}</>:<Download size={18}/>}</button>
      {onDelete&&<button type="button" className="sch-note-danger" disabled={blocked||deleting} onClick={()=>onDelete(note.id)} aria-label={'Delete '+noteTitle(note)}><Trash2 size={17}/></button>}
    </div>
  </article>;
}
export function NotesWorkspace({role,search,onSearch,filters,onClear,notes,loading,unavailable,onRetry,onView,onUpload,onDelete,deletingId,badge,retryLabel}:{
  role:'student'|'teacher'|'admin';search:string;onSearch:(v:string)=>void;filters:React.ReactNode;onClear:()=>void;
  notes:Note[];loading:boolean;unavailable?:boolean;onRetry:()=>void;onView:(n:Note)=>void;onUpload?:()=>void;onDelete?:(id:string)=>void;deletingId?:string|null;badge?:string;retryLabel?:string;
}){
  const [sort,setSort]=useState<'newest'|'oldest'|'title'>('newest');
  const [month,setMonth]=useState('all');
  const [recentId,setRecentId]=useState<string|null>(null);
  const months=useMemo(()=>Array.from(new Set([...notes.map(n=>noteMonth(n.created_at)).filter(Boolean),...(month==='all'?[]:[month])])).sort().reverse(),[notes,month]);
  const rows=useMemo(()=>sortNotes(notes,sort,month),[notes,sort,month]);
  const recent=role==='student'&&recentId?rows.find(n=>n.id===recentId):undefined;
  const featured=recent||sortNotes(rows,'newest')[0];
  const open=(n:Note)=>{if(unavailable||loading)return;if(role==='student')setRecentId(n.id);onView(n);};
  const clear=()=>{setMonth('all');onClear();};
  return <section className="sch-notes-workspace">
    <header className="sch-notes-heading">
      <div><p>ACADEMIC WORKSPACE</p><h1>{role==='student'?'Class notes':'Manage notes'}{badge&&<small className="sch-notes-version">{badge}</small>}</h1><span>{role==='student'?'Revision notes and documents for your enrolled subjects.':role==='teacher'?'Resources for your assigned classes.':'Publish and organize academic resources for enrolled classes.'}</span></div>
      {onUpload&&<button type="button" className="sch-notes-upload" disabled={loading||unavailable} onClick={onUpload}><Upload size={17}/> Upload notes</button>}
    </header>
    <div className="sch-notes-columns">
      <div className="sch-notes-main">
        <section className="sch-notes-panel sch-notes-search">
          <label className="sch-notes-searchbox"><Search size={18}/><span className="sr-only">Find a title or keyword</span><input value={search} onChange={e=>onSearch(e.target.value)} placeholder="Find a title or keyword"/></label>
          <div className="sch-notes-filters">{filters}
            <NotesFilter label="Month" value={month} onChange={setMonth} options={[{value:'all',label:'All months'},...months.map(m=>({value:m,label:new Intl.DateTimeFormat('en',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(m+'-01T00:00:00Z'))}))]}/>
            <button type="button" className="sch-notes-clear" onClick={clear}>Clear filters</button>
          </div>
        </section>
        {unavailable&&<div className="sch-notes-error" role="alert"><span>Documents could not be verified. Previously loaded results may be outdated.</span><button type="button" onClick={onRetry}>{retryLabel||'Try again'}</button></div>}
        <section className="sch-notes-panel sch-notes-documents" aria-busy={loading}>
          <div className="sch-notes-list-heading"><div><h2>Documents</h2><p>{loading?'Loading documents…':unavailable?'Last loaded results':rows.length+' '+(rows.length===1?'document':'documents')}</p></div><NotesFilter label="Sort" value={sort} onChange={v=>setSort(v as typeof sort)} options={[{value:'newest',label:'Latest first'},{value:'oldest',label:'Oldest first'},{value:'title',label:'Title A–Z'}]}/></div>
          {loading?<div className="sch-notes-loading" aria-label="Loading documents">{[0,1,2].map(i=><span key={i}/>)}</div>:rows.length?rows.map(note=><NoteRow key={note.id} note={note} onView={open} onDelete={onDelete} deleting={deletingId===note.id} blocked={unavailable}/>):<div className="sch-notes-empty"><BookOpen size={30}/><h3>{unavailable?'Notes unavailable':'No matching documents'}</h3><p>{unavailable?'Try again to verify the current library.':'Try another subject, month or keyword.'}</p>{!unavailable&&<button type="button" onClick={clear}>Clear filters</button>}</div>}
        </section>
      </div>
      <aside className="sch-notes-side">
        <section className="sch-notes-panel sch-notes-feature">
          <h2>{recent?'Recently opened':role==='student'?'Latest resource':'Latest upload'}</h2>
          {featured&&!unavailable&&!loading?<><div className="sch-notes-feature-art"><span>{noteSubject(featured)} · {noteFormat(featured)}</span><BookOpen size={38} aria-hidden="true"/><h3><MathText text={noteTitle(featured)}/></h3></div><div className="sch-notes-feature-footer"><span>{formatStandardDate(featured.created_at)}</span><button type="button" onClick={()=>open(featured)}>Open <ChevronRight size={16}/></button></div></>:<p className="sch-notes-muted">{loading?'Checking for documents…':unavailable?'Please verify the library first.':'No documents in this selection.'}</p>}
        </section>
        <section className="sch-notes-panel sch-notes-tools">
          <h2>{role==='admin'?'Publishing':'Study tools'}</h2>
          {onUpload?<button disabled={loading||unavailable} type="button" onClick={onUpload}><Upload size={20}/><span><strong>Upload a document</strong><small>Select its class offering</small></span><ChevronRight size={17}/></button>:<Link to={role==='student'?'/student/sage':'/teacher/sage'}><Bot size={20}/><span><strong>Ask Sage</strong><small>Discuss a topic or question</small></span><ChevronRight size={17}/></Link>}
          {role==='student'?<Link to="/student/chat"><MessageSquare size={20}/><span><strong>Message your teacher</strong><small>Ask about class resources</small></span><ChevronRight size={17}/></Link>:role==='teacher'?<Link to="/teacher/schedule"><BookOpen size={20}/><span><strong>My classes</strong><small>Review assigned lessons</small></span><ChevronRight size={17}/></Link>:<p className="sch-notes-muted">Access follows each document’s existing class offering.</p>}
        </section>
      </aside>
    </div>
  </section>;
}
