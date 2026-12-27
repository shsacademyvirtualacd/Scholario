import React,{useCallback,useEffect,useRef,useState} from 'react';
import {useNavigate,Link} from 'react-router-dom';
import {Bell,Calendar,CheckCheck,ChevronRight,ClipboardCheck,Clock,FileText,Info,Loader2,Megaphone,Settings2,Shield,Video,Wallet,AlertCircle} from 'lucide-react';
import {useAuth} from '../../features/auth/AuthContext';
import {supabase,isSupabaseConfigured} from '../../lib/supabase';
import {type NotificationRow,getNotificationsForUser,markAllNotificationsRead} from '../../lib/db';
import StudentShell from '../../components/student/StudentShell';
import TeacherShell from '../../components/teacher/TeacherShell';
import AdminShell from '../../components/admin/AdminShell';
import {NotificationPermissionBanner} from '../../components/student/NotificationPermissionBanner';
import {toast} from 'sonner';
import {type InboxFilter,type NotificationRole,safeInbox,ownsNotification,filterInbox,groupInbox,notificationCategory,notificationTime,notificationDestination} from '../../lib/notificationWorkspaceModel';
import './notification-workspace.css';

export const NotificationsPage:React.FC=()=>{
  const {profile,user}=useAuth();
  const owner=profile?.id===user?.id?profile?.id||'':'';
  const role:NotificationRole=profile?.role==='admin'?'admin':profile?.role==='teacher'?'teacher':'student';
  return <Inbox key={owner+'|'+role} owner={owner} role={role}/>;
};

const filters:{id:InboxFilter;label:string}[]=[{id:'all',label:'All'},{id:'unread',label:'Unread'},{id:'classes',label:'Classes'},{id:'announcements',label:'Announcements'}];
const Inbox:React.FC<{owner:string;role:NotificationRole}>=({owner,role})=>{
  const navigate=useNavigate();
  const [rows,setRows]=useState<NotificationRow[]>([]);
  const [loading,setLoading]=useState(true);
  const [loadFailed,setLoadFailed]=useState(false);
  const [filter,setFilter]=useState<InboxFilter>('all');
  const [opened,setOpened]=useState<string|null>(null);
  const [removeId,setRemoveId]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const working=useRef(false),generation=useRef(0),active=useRef(true);
  const [now,setNow]=useState(Date.now);
  const fetchNotifications=useCallback(async()=>{
    if(!owner){setLoadFailed(true);setLoading(false);return false;}
    const request=++generation.current;
    setLoading(true);
    try{
      const result=await getNotificationsForUser(owner);
      if(!active.current||request!==generation.current)return false;
      setRows(safeInbox(result,owner));setLoadFailed(false);return true;
    }catch{
      if(active.current&&request===generation.current)setLoadFailed(true);
      return false;
    }finally{if(active.current&&request===generation.current)setLoading(false);}
  },[owner]);

  useEffect(()=>{
    active.current=true;void fetchNotifications();
    let timer:ReturnType<typeof setTimeout>|undefined;
    const defer=()=>{if(!active.current)return;generation.current++;if(timer)clearTimeout(timer);timer=setTimeout(()=>{if(active.current)void fetchNotifications();},300);};
    // Both column names are used by existing notifications. Refetch authoritative rows,
    // coalescing duplicate change events rather than applying stale optimistic snapshots.
    const channel=owner&&isSupabaseConfigured?supabase.channel('notification-inbox-'+owner)
      .on('postgres_changes',{event:'*',schema:'public',table:'notifications',filter:'recipient_id=eq.'+owner},defer)
      .on('postgres_changes',{event:'*',schema:'public',table:'notifications',filter:'user_id=eq.'+owner},defer).subscribe():null;
    const visible=()=>{if(document.visibilityState==='visible'){setNow(Date.now());defer();}};
    document.addEventListener('visibilitychange',visible);
    const minute=setInterval(()=>setNow(Date.now()),60000);
    return()=>{active.current=false;generation.current++;if(timer)clearTimeout(timer);clearInterval(minute);document.removeEventListener('visibilitychange',visible);if(channel)void supabase.removeChannel(channel);};
  },[owner,fetchNotifications]);

  const change=async(operation:()=>Promise<void>,success?:string)=>{
    if(!owner||working.current||!active.current)return false;
    working.current=true;setBusy(true);generation.current++;
    let saved=false;
    try{await operation();saved=true;if(active.current&&success)toast.success(success);}
    catch(e){if(active.current)toast.error(e instanceof Error?e.message:'Notification change was not confirmed.');}
    finally{
      if(active.current){await fetchNotifications();setBusy(false);}
      working.current=false;
    }
    return saved;
  };
  const updateRead=async(row:NotificationRow,read:boolean)=>{
    if(!ownsNotification(row,owner))throw Error('Notification account unavailable.');
    const {data,error}=await (supabase as any).from('notifications').update({is_read:read}).eq('id',row.id)
      .or('recipient_id.eq.'+owner+',user_id.eq.'+owner).select('id,is_read').single();
    if(error||data?.id!==row.id||data?.is_read!==read)throw Error('Notification status was not confirmed.');
  };
  const toggleRead=(row:NotificationRow)=>change(()=>updateRead(row,!row.is_read));
  const remove=(row:NotificationRow)=>change(async()=>{
    if(!ownsNotification(row,owner))throw Error('Notification account unavailable.');
    const {data,error}=await (supabase as any).from('notifications').delete().eq('id',row.id)
      .or('recipient_id.eq.'+owner+',user_id.eq.'+owner).select('id').single();
    if(error||data?.id!==row.id)throw Error('Notification removal was not confirmed.');
    setOpened(null);setRemoveId(null);
  },'Notification removed');
  const openTarget=async(row:NotificationRow)=>{
    const target=notificationDestination(row,role);
    // Keep the user gesture for external tabs; no opener or referrer access.
    if(target.kind==='external')window.open(target.url,'_blank','noopener,noreferrer');
    if(!row.is_read)void change(()=>updateRead(row,true));
    if(target.kind==='internal')navigate(target.url);
  };

  const unread=rows.filter(row=>!row.is_read).length,groups=groupInbox(filterInbox(rows,filter),now);
  const rowContent=(row:NotificationRow)=>{
    const cat=notificationCategory(row),Icon=cat==='class'?Video:cat==='announcement'?Megaphone:cat==='test'?ClipboardCheck:cat==='payment'?Wallet:cat==='privacy'?Shield:FileText;
    const expanded=opened===row.id;
    return <article key={row.id} className="sch-inbox-row" data-unread={!row.is_read}>
      <button type="button" className="sch-inbox-item" aria-expanded={expanded} onClick={()=>{setOpened(expanded?null:row.id);setRemoveId(null);}}>
        <span className="sch-inbox-icon" data-kind={cat}><Icon size={20}/></span>
        <span className="sch-inbox-text"><strong>{!row.is_read&&<i className="sch-inbox-dot" aria-label="Unread"/>}{row.title||'Notification'}</strong>
          <small>{row.severity==='crucial'?'Important · ':''}{notificationTime(row.created_at,now)}</small></span>
        <ChevronRight size={17} className={expanded?'sch-inbox-arrow sch-inbox-open':'sch-inbox-arrow'}/>
      </button>
      {expanded&&<div className="sch-inbox-detail">
        <p>{row.body||row.message||'Open details to review this notification.'}</p>
        <div className="sch-inbox-actions">
          <button type="button" className="sch-inbox-primary" disabled={busy||loadFailed} onClick={()=>void openTarget(row)}>Open details <ChevronRight size={15}/></button>
          <button type="button" disabled={busy||loadFailed} onClick={()=>void toggleRead(row)}>{row.is_read?'Mark unread':'Mark read'}</button>
          {removeId!==row.id?<button type="button" disabled={busy||loadFailed} onClick={()=>setRemoveId(row.id)}>Remove</button>:<><button type="button" className="sch-inbox-danger" disabled={busy||loadFailed} onClick={()=>void remove(row)}>Confirm remove</button><button type="button" onClick={()=>setRemoveId(null)}>Cancel</button></>}
        </div>
      </div>}
    </article>;
  };
  const content=<div className="sch-inbox">
    <header className="sch-inbox-heading">
      <div><span className="sch-inbox-eyebrow">Workspace activity</span><h1>Notifications</h1>
        <p>Your recent alerts and announcements. {rows.length===50?'Showing the latest 50.':''}</p></div>
      <a href="#sch-inbox-preferences" className="sch-inbox-preference-link"><Settings2 size={18}/> Preferences</a>
    </header>
    <NotificationPermissionBanner role={role}/>
    {loadFailed&&<div role="alert" className="sch-inbox-error"><AlertCircle size={18}/><span>Notifications could not be verified. {rows.length?'Your last loaded alerts are shown.':'No inbox data available.'}</span><button type="button" disabled={loading} onClick={()=>void fetchNotifications()}>Try again</button></div>}
    <div className="sch-inbox-layout">
      <div className="sch-inbox-list">
        <div className="sch-inbox-controls">
          <div role="group" aria-label="Filter notifications" className="sch-inbox-filters">{filters.map(f=><button type="button" key={f.id} aria-pressed={filter===f.id} onClick={()=>{setFilter(f.id);setOpened(null);setRemoveId(null);}}>{f.label}{f.id==='all'&&!loadFailed?' ('+rows.length+')':f.id==='unread'&&!loadFailed?' ('+unread+')':''}</button>)}</div>
          <button type="button" className="sch-inbox-mark" disabled={busy||loading||loadFailed||!unread} onClick={()=>void change(async()=>{const previouslyUnread=new Set(rows.filter(row=>!row.is_read).map(row=>row.id));await markAllNotificationsRead(owner);const confirmed=safeInbox(await getNotificationsForUser(owner),owner);if(confirmed.some(row=>previouslyUnread.has(row.id)&&!row.is_read))throw Error('Some notifications remain unread. Try again.');},'Notifications marked as read')}><CheckCheck size={16}/> Mark all read</button>
        </div>
        {loading&&!rows.length?<div role="status" className="sch-inbox-panel sch-inbox-empty"><Loader2 size={25} className="animate-spin"/><p>Loading notifications…</p></div>:
        (!groups.today.length&&!groups.earlier.length)?<div className="sch-inbox-panel sch-inbox-empty"><span className="sch-inbox-icon" data-kind="other"><Bell size={23}/></span><h2>{loadFailed?'Inbox unavailable':filter==='all'?'No notifications yet':filter==='unread'?'No unread alerts':'No matching notifications'}</h2><p>{loadFailed?'Try again when your connection is available.':'New activity and announcements will appear here.'}</p></div>:
        <>{groups.today.length>0&&<section className="sch-inbox-panel"><div className="sch-inbox-section-header"><h2>Today</h2><small>Pakistan time</small></div>{groups.today.map(rowContent)}</section>}
        {groups.earlier.length>0&&<section className="sch-inbox-panel"><div className="sch-inbox-section-header"><h2>Earlier</h2></div>{groups.earlier.map(rowContent)}</section>}</>}
      </div>
      <aside id="sch-inbox-preferences" className="sch-inbox-rail">
        <section className="sch-inbox-panel"><div className="sch-inbox-section-header"><h2>Preferences</h2></div>
          <Link className="sch-inbox-item" to={'/'+role+'/profile'}><span className="sch-inbox-icon" data-kind="privacy"><Settings2 size={20}/></span><span className="sch-inbox-text"><strong>Notification settings</strong><small>Manage device alerts and privacy</small></span><ChevronRight size={16}/></Link>
          <Link className="sch-inbox-item" to={role==='admin'?'/admin/notices':'/'+role+'/announcements'}><span className="sch-inbox-icon" data-kind="announcement"><Megaphone size={20}/></span><span className="sch-inbox-text"><strong>Announcements</strong><small>Read academy updates</small></span><ChevronRight size={16}/></Link>
        </section>
        <section className="sch-inbox-panel sch-inbox-guide"><span className="sch-inbox-icon" data-kind="class"><Info size={20}/></span><h2>Read once</h2><p>Mark alerts read to keep your inbox organized. You can still open them later and review school notices in Announcements.</p></section>
      </aside>
    </div>
  </div>;
  return role==='admin'?<AdminShell>{content}</AdminShell>:role==='teacher'?<TeacherShell>{content}</TeacherShell>:<StudentShell>{content}</StudentShell>;
};
export default NotificationsPage;
