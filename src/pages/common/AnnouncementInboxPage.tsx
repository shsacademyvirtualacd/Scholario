import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {Link,useNavigate} from 'react-router-dom';
import {AlertCircle,ArrowLeft,Bell,BookOpen,CheckCheck,ChevronRight,Clock,FileText,Loader2,Megaphone,Search,Settings2,Wallet} from 'lucide-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {toast} from 'sonner';
import {useAuth} from '../../features/auth/AuthContext';
import {type NoticeInbox,noticeInboxService,noticeDateLabel,noticeActionTarget,isLiveNotice} from '../../lib/noticeInbox';
import {supabase,isSupabaseConfigured} from '../../lib/supabase';
import type {Announcement} from '../../types';
import StudentShell from '../../components/student/StudentShell';
import TeacherShell from '../../components/teacher/TeacherShell';
import {MathText} from '../../components/common/MathText';
import './announcement-inbox.css';

type ViewerRole='student'|'teacher';
type Tab='all'|'unread'|'read';
type Category='all'|'classes'|'tests'|'fees'|'general';
const category=(row:Announcement):Exclude<Category,'all'>=>{
 const text=(row.title+' '+row.body).toLowerCase();
 return /\b(test|exam|quiz|assessment|paper)\b/.test(text)?'tests':/\b(class|lecture|timing|schedule|timetable|session)\b/.test(text)?'classes':/\b(fee|tuition|due|dues|payment|receipt)\b/.test(text)?'fees':'general';
};
const categoryLabel:Record<Exclude<Category,'all'>,string>={classes:'Class update',tests:'Tests & exams',fees:'Tuition',general:'Academy notice'};
const glyph=(row:Announcement)=>category(row)==='tests'?FileText:category(row)==='classes'?Clock:category(row)==='fees'?Wallet:Megaphone;
function previewText(row:Announcement){
 return row.body.replace(/!\[[^\]]*\]\([^)]*\)/g,'').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/[*#`_]/g,'').trim();
}

export const AnnouncementInboxPage:React.FC<{role:ViewerRole;versionBadge?:string}>=({role,versionBadge})=>{
 const {user,profile}=useAuth();
 const owner=user?.id&&profile?.id===user.id&&profile.role===role?user.id:'';
 return <NoticeArchive key={owner+'|'+role} owner={owner} role={role} versionBadge={versionBadge}/>;
};
const NoticeArchive:React.FC<{owner:string;role:ViewerRole;versionBadge?:string}>=({owner,role,versionBadge})=>{
 const navigate=useNavigate();
 const [result,setResult]=useState<NoticeInbox|null>(null),[error,setError]=useState(false),[loading,setLoading]=useState(true);
 const [tab,setTab]=useState<Tab>('all'),[filter,setFilter]=useState<Category>('all'),[search,setSearch]=useState(''),[selected,setSelected]=useState<string|null>(null);
 const [busy,setBusy]=useState(false),[now,setNow]=useState(Date.now);
 const generation=useRef(0),mounted=useRef(true),working=useRef(false);
 const refresh=useCallback(async()=>{
   const request=++generation.current;setLoading(true);
   try{
     const inbox=await noticeInboxService.load(owner,role);
     if(mounted.current&&request===generation.current){setResult(inbox);setError(false);if(!inbox.readStateVerified)setTab('all');}
   }catch{
     if(mounted.current&&request===generation.current){setResult(null);setSelected(null);setError(true);}
   }finally{if(mounted.current&&request===generation.current)setLoading(false);}
 },[owner,role]);
 useEffect(()=>{
   mounted.current=true;if(owner)void refresh();else{setError(true);setLoading(false);}
   let timer:ReturnType<typeof setTimeout>|undefined;
   const deferred=()=>{if(!mounted.current)return;generation.current++;if(timer)clearTimeout(timer);timer=setTimeout(()=>{if(mounted.current)void refresh();},400);};
   const channel=owner&&isSupabaseConfigured?supabase.channel('notice-archive-'+owner)
     .on('postgres_changes',{event:'*',schema:'public',table:'announcement_dismissals',filter:'user_id=eq.'+owner},deferred)
     .on('postgres_changes',{event:'*',schema:'public',table:'announcements'},deferred).subscribe():null;
   const visible=()=>{if(document.visibilityState==='visible'&&owner){setNow(Date.now());deferred();}};
   document.addEventListener('visibilitychange',visible);
   const minute=setInterval(()=>setNow(Date.now()),60000);
   return()=>{mounted.current=false;generation.current++;if(timer)clearTimeout(timer);clearInterval(minute);document.removeEventListener('visibilitychange',visible);if(channel)void supabase.removeChannel(channel);};
 },[owner,refresh]);
 const readSet=useMemo(()=>new Set(result?.readIds||[]),[result]);
 const rows=useMemo(()=>(result?.notices||[]).filter(row=>isLiveNotice(row,now)||readSet.has(row.id)),[result,readSet,now]);
 const unread=rows.filter(row=>!readSet.has(row.id)&&isLiveNotice(row,now));
 const selectedRow=rows.find(row=>row.id===selected);
 const verified=result?.readStateVerified===true&&!loading&&!error;
 const displayed=rows.filter(row=>{
   if(tab!=='all'&&result?.readStateVerified&&(tab==='read')!==readSet.has(row.id))return false;
   if(filter!=='all'&&category(row)!==filter)return false;
   const query=search.toLowerCase().trim();return !query||(row.title+' '+row.body).toLowerCase().includes(query);
 });
 const confirmRead=async(ids:string[])=>{
   if(working.current||!verified||!ids.length)return false;
   working.current=true;setBusy(true);generation.current++;
   try{
     const confirmed=await noticeInboxService.acknowledge(owner,role,ids);
     if(!mounted.current)return false;
     setResult(prev=>prev?{...prev,readIds:[...new Set([...prev.readIds,...confirmed])]}:null);
     toast.success(confirmed.length===1?'Notice marked as read':'Notices marked as read');
     return true;
   }catch(e){
     if(mounted.current)toast.error(e instanceof Error?e.message:'Read status was not confirmed.');
     return false;
   }finally{
     working.current=false;
     if(mounted.current){setBusy(false);void refresh();}
   }
 };
 const openAction=(row:Announcement)=>{
   const target=noticeActionTarget(row.action_url,role);
   if(!target)return;
   // External browser tabs need the user's original click. Reading is a
   // separate explicit account action, not fabricated by navigation.
   if(target.kind==='external')window.open(target.url,'_blank','noopener,noreferrer');
   else navigate(target.url);
 };
 const stateLabel=(row:Announcement)=>!result?.readStateVerified?'Read status unverified':readSet.has(row.id)?'Read':'New';
 const rowLabel=(row:Announcement)=>categoryLabel[category(row)];
 const detailArticle=selectedRow&&selected?selectedRow:null;
 const layout=<div className="sch-notice">
   <header className="sch-notice-heading">
    <div>{detailArticle&&<button className="sch-notice-back" onClick={()=>setSelected(null)}><ArrowLeft size={16}/> Back to announcements</button>}
     <span className="sch-notice-eyebrow">Academy updates{versionBadge?' · '+versionBadge:''}</span><h1>{detailArticle?detailArticle.title:'Announcements'}</h1>
     <p>{detailArticle?'Notice details':'Notices currently available to your account.'}{result?.limited?' Showing latest 200.':''}</p>
    </div>
    {!detailArticle&&<button className="sch-notice-subtle" disabled={!verified||busy||!unread.length} onClick={()=>void confirmRead(unread.map(row=>row.id))}><CheckCheck size={16}/> Mark all read</button>}
   </header>
   {(error||result?.scopeLimited||result&&!result.readStateVerified)&&<div className="sch-notice-warning" role="alert"><AlertCircle size={19}/><span>{error?'Announcements could not be verified.':result?.scopeLimited?'Class assignments could not be verified. Only school-wide notices are available.':'Account read status is unavailable. Notices will not be treated as unread until it can be verified.'}</span><button type="button" disabled={loading||busy} onClick={()=>void refresh()}>Try again</button></div>}
   <div className="sch-notice-layout">
    <div className="sch-notice-main">
     {detailArticle?<article className="sch-notice-card sch-notice-article">
       <div className="sch-notice-meta"><span className="sch-notice-icon"><BookOpen size={20}/></span><div><strong>{detailArticle.scope==='class'?'Class announcement':'Academic office'}</strong><small>{noticeDateLabel(detailArticle.starts_at||detailArticle.created_at)} · PKT</small></div><span className="sch-notice-chip" data-read={readSet.has(detailArticle.id)}>{stateLabel(detailArticle)}</span></div>
       <div className="sch-notice-body"><Markdown remarkPlugins={[remarkGfm]} components={{
         a:({href,children})=>{const target=noticeActionTarget(href,role);return target?<a href={target.url} target={target.kind==='external'?'_blank':undefined} rel={target.kind==='external'?'noopener noreferrer':undefined}>{children}</a>:<span>{children}</span>;},
         img:({alt})=><span>{alt||'Image attachment'}</span>
       }}>{detailArticle.body}</Markdown></div>
       <dl className="sch-notice-facts"><div><dt>Category</dt><dd>{rowLabel(detailArticle)}</dd></div><div><dt>Starts</dt><dd>{noticeDateLabel(detailArticle.starts_at)}</dd></div>{detailArticle.ends_at&&<div><dt>Ends</dt><dd>{noticeDateLabel(detailArticle.ends_at)}</dd></div>}</dl>
       <div className="sch-notice-actions">
        {noticeActionTarget(detailArticle.action_url,role)&&<button className="sch-notice-primary" onClick={()=>openAction(detailArticle)}>{detailArticle.action_label||'Open details'} <ChevronRight size={15}/></button>}
        <button className="sch-notice-subtle" disabled={!verified||busy||readSet.has(detailArticle.id)||!isLiveNotice(detailArticle,now)} onClick={()=>void confirmRead([detailArticle.id])}><CheckCheck size={16}/>{readSet.has(detailArticle.id)?'Read':'Mark as read'}</button>
       </div>
      </article>:<>
       <div className="sch-notice-toolbar">
        <div role="group" aria-label="Notice read filter" className="sch-notice-tabs">{(['all','unread','read'] as Tab[]).map(t=><button type="button" key={t} aria-pressed={tab===t} disabled={t!=='all'&&!result?.readStateVerified} onClick={()=>setTab(t)}>{t==='all'?'All':t==='read'?'Read':'Unread'+(result?.readStateVerified?' · '+unread.length:'')}</button>)}</div>
        <div className="sch-notice-search"><Search size={17}/><input aria-label="Search announcements" placeholder="Search notices" value={search} onChange={e=>setSearch(e.target.value)}/></div>
        <select aria-label="Notice category" className="sch-notice-select" value={filter} onChange={e=>setFilter(e.target.value as Category)}><option value="all">All categories</option><option value="classes">Classes</option><option value="tests">Tests & exams</option><option value="fees">Tuition</option><option value="general">General</option></select>
       </div>
       {loading&&!result?<div className="sch-notice-card sch-notice-empty" role="status"><Loader2 size={25} className="animate-spin"/> Loading announcements…</div>:
        displayed.length===0?<div className="sch-notice-card sch-notice-empty"><Megaphone size={26}/><h2>{error?'Announcements unavailable':'No matching notices'}</h2><p>{error?'Try again when your connection is available.':'New updates will appear here when they are available to your account.'}</p></div>:<>
        {displayed.filter(row=>!readSet.has(row.id)).map(row=>{
          const Icon=glyph(row);
          return <article className="sch-notice-card sch-notice-prominent" key={row.id}>
           <div className="sch-notice-meta"><span className="sch-notice-icon" data-kind={category(row)}><Icon size={20}/></span><div><strong>{row.scope==='class'?'Class announcement':'Academic office'}</strong><small>{noticeDateLabel(row.starts_at||row.created_at)} · PKT</small></div><span className="sch-notice-chip">{stateLabel(row)}</span></div>
           <h2>{row.title}</h2><p className="sch-notice-excerpt"><MathText text={previewText(row)}/></p>
           {row.severity==='crucial'&&<span className="sch-notice-important">Important</span>}
           <div className="sch-notice-actions"><button className="sch-notice-primary" onClick={()=>setSelected(row.id)}><BookOpen size={16}/> View notice</button><button className="sch-notice-subtle" disabled={!verified||busy} onClick={()=>void confirmRead([row.id])}><CheckCheck size={16}/> Mark as read</button></div>
          </article>;
        })}
        {displayed.some(row=>readSet.has(row.id))&&<section className="sch-notice-card sch-notice-history"><h2>Earlier / read</h2>{displayed.filter(row=>readSet.has(row.id)).map(row=>{const Icon=glyph(row);return <button className="sch-notice-row" key={row.id} onClick={()=>setSelected(row.id)}><span className="sch-notice-icon" data-kind={category(row)}><Icon size={19}/></span><span className="sch-notice-rowtext"><strong>{row.title}</strong><small>{noticeDateLabel(row.starts_at||row.created_at)} · {rowLabel(row)}</small></span><span className="sch-notice-chip" data-read="true">Read</span><ChevronRight size={16}/></button>;})}</section>}
       </>}
      </>}
    </div>
    <aside className="sch-notice-rail">
     <section className="sch-notice-card sch-notice-guide"><span className="sch-notice-icon" data-kind="classes"><Bell size={20}/></span><h2>Read once</h2><p>After a notice is confirmed read on your account, it will not interrupt your next visit unless administration explicitly resets its acknowledgement. Earlier notices remain visible while available to your account.</p></section>
     <Link className="sch-notice-preferences" to={'/'+role+'/profile'}><Settings2 size={17}/> Notification preferences <ChevronRight size={16}/></Link>
    </aside>
   </div>
 </div>;
 return role==='student'?<StudentShell>{layout}</StudentShell>:<TeacherShell>{layout}</TeacherShell>;
};
