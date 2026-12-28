import React,{useState,useEffect,useRef} from 'react';
import {Link} from 'react-router-dom';
import {Megaphone,Plus,ChevronRight,Calendar,Users,CheckCircle2,MessageSquare,FileText,Eye} from 'lucide-react';
import {toast} from 'sonner';
import AdminShell from '../../components/admin/AdminShell';
import ConfirmModal from '../../components/admin/ConfirmModal';
import {AnnouncementBannerItem,TYPE_STYLES} from '../../components/common/AnnouncementBanner';
import {useAuth} from '../../features/auth/AuthContext';
import {supabase,isSupabaseConfigured} from '../../lib/supabase';
import {listAllSiteAnnouncements,createSiteAnnouncement,updateSiteAnnouncement,deleteSiteAnnouncement} from '../../lib/db';
import {blankBanner,bannerDraft,bannerPayload,bannerStatus,bannerTypes,bannerRoles,type BannerDraft} from '../../lib/siteBanners';
import {noticeDateLabel} from '../../lib/noticeInbox';
import type {SiteAnnouncement,SiteAnnouncementType,SiteAnnouncementAudience} from '../../types';
import '../common/announcement-inbox.css';
import './admin-notices.css';
import './site-banner-manager.css';

const QUICK_TEMPLATES: Array<{
  name: string;
  title: string;
  message: string;
  type: SiteAnnouncementType;
  audience: SiteAnnouncementAudience[];
}> = [
  {
    name: 'Issues Resolved',
    title: 'Issues resolved!',
    message: 'Please check every part of your dashboard. If you find any issue, contact +923222314436.',
    type: 'success',
    audience: ['student', 'teacher', 'admin'],
  },
  {
    name: 'System Maintenance Notice',
    title: 'Scheduled Maintenance',
    message: 'We will be performing a brief system upgrade tonight at 11:00 PM PKT. The platform will remain accessible.',
    type: 'warning',
    audience: ['student', 'teacher', 'admin'],
  },
  {
    name: 'Class Timetable & Links Refreshed',
    title: 'Class Link Update',
    message: 'Important: Class links for today have been refreshed. Please check your schedule tab to join.',
    type: 'urgent',
    audience: ['student', 'teacher'],
  },
  {
    name: 'Monthly Fee Slip Verification',
    title: 'Fee Verification Notice',
    message: 'Fee slips for the current month are now being reviewed. For payment queries, contact support at +923222314436.',
    type: 'info',
    audience: ['student'],
  },
  {
    name: 'Assessment Centre Exam Schedule',
    title: 'Test Series Timetable',
    message: 'The upcoming monthly test schedule has been posted in the Assessment Centre. Review your syllabus now.',
    type: 'info',
    audience: ['student', 'teacher'],
  },
];

export const SiteAnnouncementsPage:React.FC=()=>{
 const {user,profile}=useAuth();
 const owner=user?.id===profile?.id&&profile?.role==='admin'?user?.id:null;
 return <AdminShell>{owner?<BannerWorkspace key={owner} owner={owner}/>:<div className="sch-notice-warning">Administrator account could not be verified.</div>}</AdminShell>;
};
function BannerWorkspace({owner}:{owner:string}){
 const [rows,setRows]=useState<SiteAnnouncement[]>([]),[selected,setSelected]=useState<string|null>(null);
 const [loading,setLoading]=useState(true),[failed,setFailed]=useState(false),[tab,setTab]=useState<'current'|'archive'|'all'>('current');
 const [draft,setDraft]=useState<BannerDraft|null>(null),[editing,setEditing]=useState<string|null>(null);
 const [working,setWorking]=useState(false),[deleteTarget,setDeleteTarget]=useState<string|null>(null);
 const [now,setNow]=useState(Date.now());
 const generation=useRef(0),busy=useRef(false),mounted=useRef(true);
 const formTop=useRef<HTMLDivElement>(null);
 const fetchRows=async(force=false)=>{
   if(!mounted.current||(busy.current&&!force))return;
   const request=++generation.current;
   try{const data=await listAllSiteAnnouncements(owner);if(mounted.current&&request===generation.current){setRows(data);setFailed(false);setSelected(id=>id&&data.some(r=>r.id===id)?id:null);}}
   catch{if(mounted.current&&request===generation.current)setFailed(true);}
   finally{if(mounted.current&&request===generation.current)setLoading(false);}
 };
 useEffect(()=>{
   mounted.current=true;let debounce:ReturnType<typeof setTimeout>|undefined;
   const refresh=()=>{clearTimeout(debounce);debounce=setTimeout(()=>void fetchRows(),300);};
   void fetchRows();
   const channel=isSupabaseConfigured?supabase.channel('admin-site-banners-'+owner).on('postgres_changes',{event:'*',schema:'public',table:'site_announcements'},refresh).subscribe():null;
   const interval=setInterval(()=>{setNow(Date.now());void fetchRows();},30000);
   return()=>{mounted.current=false;generation.current++;clearTimeout(debounce);clearInterval(interval);if(channel)void supabase.removeChannel(channel);};
 },[owner]);
 useEffect(()=>{if(draft)formTop.current?.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});},[editing,!!draft]);
 const visible=rows.filter(row=>tab==='all'||(tab==='current'?['Live','Scheduled'].includes(bannerStatus(row,now)):!['Live','Scheduled'].includes(bannerStatus(row,now))));
 const current=visible.find(row=>row.id===selected)||visible[0];
 const counts=rows.reduce((acc,row)=>{const state=bannerStatus(row,now);acc[state]=(acc[state]||0)+1;return acc;},{} as Record<string,number>);
 function openNew(){setDraft(blankBanner());setEditing(null);}
 function openEdit(row:SiteAnnouncement){setDraft(bannerDraft(row));setEditing(row.id);}
 function patch<K extends keyof BannerDraft>(key:K,value:BannerDraft[K]){setDraft(previous=>previous?{...previous,[key]:value}:null);}
 async function mutate(action:()=>Promise<void>){
  if(busy.current||failed)return;
  busy.current=true;generation.current++;setWorking(true);
  try{await action();}
  catch(err){if(mounted.current)toast.error(err instanceof Error?err.message:'Banner change could not be confirmed.');}
  finally{if(mounted.current)await fetchRows(true);busy.current=false;if(mounted.current)setWorking(false);}
 }
 async function save(event:React.FormEvent){event.preventDefault();if(!draft)return;
  let payload:ReturnType<typeof bannerPayload>;try{payload=bannerPayload(draft);}catch(err){toast.error((err as Error).message);return;}
  await mutate(async()=>{
   const saved=editing?await updateSiteAnnouncement(editing,payload,owner):await createSiteAnnouncement(payload,owner);
   if(!mounted.current)return;
   setSelected(saved.id);setTab('all');setDraft(null);setEditing(null);toast.success(editing?'Banner changes saved':'Banner created');
  });
 }
 function toggle(row:SiteAnnouncement){void mutate(async()=>{await updateSiteAnnouncement(row.id,{is_active:!row.is_active},owner);if(mounted.current)toast.success(row.is_active?'Banner paused':'Banner activated');});}
 function remove(){const id=deleteTarget;if(!id)return;void mutate(async()=>{await deleteSiteAnnouncement(id,owner);if(mounted.current){setDeleteTarget(null);if(selected===id)setSelected(null);toast.success('Banner deleted');}});}
 let preview:SiteAnnouncement|null=null;
 if(draft){try{const payload=bannerPayload(draft);preview={...payload,id:'draft',created_at:payload.start_at,updated_at:payload.start_at};}catch{/* display clear draft guidance instead */}}
 return <div className="sch-notice sch-admin-notice sch-site-banners">
  <header className="sch-notice-heading"><div><span className="sch-notice-eyebrow">Communication centre</span><h1>Announcement banners</h1><p>Manage dashboard-wide messages and time-sensitive updates.</p></div><button type="button" className="sch-notice-primary" disabled={loading||failed||working} onClick={openNew}><Plus size={17}/> New banner</button></header>
  {failed&&<div className="sch-notice-warning" role="alert"><span>Banner data could not be verified. Changes are paused; previous results may be outdated.</span><button type="button" onClick={()=>void fetchRows()}>Try again</button></div>}
  {rows.length===200&&<p className="text-xs text-slate-600">Counts below cover the latest 200 records only.</p>}
  <div className="sch-banner-stats">{[['Live',counts.Live],['Scheduled',counts.Scheduled],['Archive',(counts.Inactive||0)+(counts.Expired||0)+(counts['Invalid schedule']||0)]].map(([label,count])=><div key={label}><span>{label}</span><strong>{loading||failed?'—':count||0}</strong></div>)}</div>
  <div className="sch-notice-layout">
   <main className="sch-notice-main">
    <section className="sch-notice-card">
     <div className="sch-admin-list-title"><h2>Banners</h2><span>{rows.length===200?'Latest 200 banners':loading||failed?'Checking records':rows.length+' recorded'}</span></div>
     <div className="sch-notice-tabs">{(['current','archive','all'] as const).map(t=><button key={t} type="button" aria-pressed={tab===t} onClick={()=>{setTab(t);setSelected(null);}}>{t==='current'?'Live & scheduled':t==='archive'?'Archive':'All'}</button>)}</div>
     {loading?<div className="sch-notice-empty">Checking banners…</div>:!visible.length?<div className="sch-notice-empty"><Megaphone size={27}/><h2>{failed?'Banners unavailable':'No '+(tab==='current'?'current ':tab==='archive'?'archived ':'')+'banners'}</h2><p>{failed?'Try again when you have a connection.':'Publish or schedule a banner when you have news to share.'}</p></div>:visible.map(row=>{
      const {IconComponent}=TYPE_STYLES[row.type]||TYPE_STYLES.info;const status=bannerStatus(row,now);
      return <button key={row.id} type="button" className="sch-admin-notice-row" aria-pressed={current?.id===row.id} onClick={()=>setSelected(row.id)}><span className="sch-notice-icon"><IconComponent size={19}/></span><span className="sch-notice-rowtext"><strong>{row.title||'Announcement'}</strong><small>{row.audience.join(' · ')} · {noticeDateLabel(row.start_at)} PKT</small><span className="sch-notice-excerpt">{row.message}</span></span><span className="sch-admin-status" data-state={status}>{status}</span><ChevronRight size={15}/></button>;
     })}
    </section>
    {draft&&<div ref={formTop} className="sch-notice-card sch-banner-editor"><div className="sch-admin-list-title"><h2>{editing?'Edit banner':'Create banner'}</h2><button type="button" className="sch-notice-subtle" disabled={working} onClick={()=>setDraft(null)}>Cancel</button></div>
     <form onSubmit={save} className="sch-banner-form">
      {!editing&&<label>Optional message template<select defaultValue="" onChange={e=>{const tpl=QUICK_TEMPLATES.find(t=>t.name===e.target.value);if(tpl)setDraft(previous=>previous?{...previous,title:tpl.title,message:tpl.message,type:tpl.type,audience:[...tpl.audience]}:null);}}><option value="">Write your own message</option>{QUICK_TEMPLATES.map(t=><option key={t.name} value={t.name}>{t.name}</option>)}</select><small>Review and verify all template details before publishing.</small></label>}
      <label>Title (optional)<input value={draft.title} maxLength={100} onChange={e=>patch('title',e.target.value)} placeholder="Announcement title"/></label>
      <label>Message <small>{draft.message.length}/300</small><textarea required maxLength={300} value={draft.message} onChange={e=>patch('message',e.target.value)} placeholder="Write what your audience needs to know."/></label>
      <fieldset><legend>Banner style</legend><div className="sch-banner-choices">{bannerTypes.map(type=><button type="button" key={type} aria-pressed={draft.type===type} onClick={()=>patch('type',type)}>{TYPE_STYLES[type].label}</button>)}</div></fieldset>
      <fieldset><legend>Audience</legend><div className="sch-banner-choices">{bannerRoles.map(role=><button type="button" key={role} aria-pressed={draft.audience.includes(role)} onClick={()=>patch('audience',draft.audience.includes(role)?draft.audience.filter(r=>r!==role):[...draft.audience,role])}>{role}</button>)}</div></fieldset>
      <div className="sch-banner-dates"><label>Starts (Pakistan time)<input type="datetime-local" required value={draft.start} onChange={e=>patch('start',e.target.value)}/></label>{!draft.noExpiry&&<label>Ends (Pakistan time)<input type="datetime-local" required value={draft.end} onChange={e=>patch('end',e.target.value)}/></label>}</div>
      <label className="sch-banner-check"><input type="checkbox" checked={draft.noExpiry} onChange={e=>patch('noExpiry',e.target.checked)}/> No expiry</label>
      <label className="sch-banner-check"><input type="checkbox" checked={draft.active} onChange={e=>patch('active',e.target.checked)}/> Publish when scheduled</label>
      <label className="sch-banner-check"><input type="checkbox" checked={draft.dismissible} onChange={e=>patch('dismissible',e.target.checked)}/> Allow users to dismiss</label>
      <div className="sch-banner-preview"><h2><Eye size={16}/> Draft preview</h2>{preview?<AnnouncementBannerItem announcement={preview}/>:<p>Complete the message, audience and schedule to preview your banner.</p>}</div>
      <div className="sch-notice-actions"><button type="submit" className="sch-notice-primary" disabled={working||failed||!preview}>{working?'Saving…':editing?'Save changes':'Create banner'}</button><button type="button" className="sch-notice-subtle" disabled={working} onClick={()=>setDraft(null)}>Cancel</button></div>
     </form>
    </div>}
   </main>
   <aside className="sch-notice-rail">
    {current&&<section className="sch-notice-card sch-admin-detail"><h2>Selected banner</h2><AnnouncementBannerItem announcement={current}/><dl className="sch-notice-facts"><div><dt>Status</dt><dd>{bannerStatus(current,now)}</dd></div><div><dt><Users size={14}/> Audience</dt><dd>{current.audience.join(', ')}</dd></div><div><dt><Calendar size={14}/> Starts</dt><dd>{noticeDateLabel(current.start_at)} PKT</dd></div><div><dt>Ends</dt><dd>{current.end_at?noticeDateLabel(current.end_at)+' PKT':'No expiry'}</dd></div><div><dt>Dismissal</dt><dd>{current.is_dismissible?'Allowed':'Persistent'}</dd></div></dl><div className="sch-notice-actions"><button className="sch-notice-primary" disabled={working||failed} onClick={()=>openEdit(current)}>Edit banner</button><button className="sch-notice-subtle" disabled={working||failed} onClick={()=>toggle(current)}>{current.is_active?'Pause banner':'Activate banner'}</button><button className="sch-notice-subtle sch-admin-delete" disabled={working||failed} onClick={()=>setDeleteTarget(current.id)}>Delete</button></div></section>}
    <section className="sch-notice-card sch-notice-guide"><h2>Communication tools</h2><Link className="sch-notice-preferences" to="/admin/notices"><FileText size={17}/> Dashboard notices <ChevronRight size={15}/></Link><Link className="sch-notice-preferences" to="/admin/comments"><MessageSquare size={17}/> Comments <ChevronRight size={15}/></Link></section>
    <section className="sch-notice-card sch-notice-guide"><h2><CheckCircle2 size={18}/> Audience guidance</h2><p>Banners appear in selected dashboards during their active schedule. Dismissible banners stay dismissed for that account in this browser, including ordinary edits. A new banner creates a new message.</p><p>Use dashboard notices for account-wide read acknowledgements.</p></section>
   </aside>
  </div>
  <ConfirmModal open={!!deleteTarget} title="Delete announcement banner?" description="Permanently remove this banner. Pause it instead if you want to keep its record." confirmLabel={working?'Deleting…':'Delete banner'} danger onConfirm={remove} onClose={()=>{if(!working)setDeleteTarget(null);}}/>
 </div>;
}
export default SiteAnnouncementsPage;
