import React, { useState, useEffect, useRef } from 'react';
import {
  Plus,
  Trash2,
  Megaphone,
  Calendar,
  CheckCircle2,
  Loader2,
  Eye,
  Edit3,
  Globe,
  LayoutDashboard,
  Users,
  GraduationCap,
  RotateCcw,
  Check,
  X,
  ArrowRight,
  ChevronRight,
  AlertCircle,
} from 'lucide-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import AdminShell from '../../components/admin/AdminShell';
import { Link } from 'react-router-dom';
import SectionHeader from '../../components/ui/SectionHeader';
import ConfirmModal from '../../components/admin/ConfirmModal';
import { toast } from 'sonner';
import { useAuth } from '../../features/auth/AuthContext';
import {
  getAdminAnnouncements,
  saveAnnouncement,
  toggleAnnouncementActive,
  deleteAnnouncementById,
  resetAnnouncementDismissals,
} from '../../lib/announcementService';
import type { Announcement, AnnouncementType } from '../../types';
import { isLiveNotice, noticeDateLabel, noticeLocalDateInput, parseNoticeDateInput } from '../../lib/noticeInbox';
import '../common/announcement-inbox.css';
import './admin-notices.css';

export const AdminAnnouncementsPage: React.FC = () => {
  const {profile,user}=useAuth();
  return <AdminNoticeContent key={profile?.id===user?.id?profile?.id||'signed-out':'signed-out'}/>;
};
const AdminNoticeContent:React.FC=()=>{
  const { profile } = useAuth();
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab,setActiveTab]=useState<'all'|'public'|'dashboard'|'archive'>('dashboard');
  const [loadFailed,setLoadFailed]=useState(false);
  const [detailId,setDetailId]=useState<string|null>(null);
  const [resetId,setResetId]=useState<string|null>(null);
  const [working,setWorking]=useState(false);
  const generation=useRef(0),mutation=useRef(false);
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');

  // Modal State for Create/Edit
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [previewTab, setPreviewTab] = useState<'write' | 'preview'>('write');

  // Form states
  const [formType, setFormType] = useState<AnnouncementType>('dashboard');
  const [formRoles, setFormRoles] = useState<string[]>(['all']);
  const [formTitle, setFormTitle] = useState('');
  const [formBody, setFormBody] = useState('');
  const [formBadge, setFormBadge] = useState('');
  const [formActionLabel, setFormActionLabel] = useState('');
  const [formActionUrl, setFormActionUrl] = useState('');
  const [formSeverity, setFormSeverity] = useState<'normal' | 'crucial'>('normal');
  const [formIsActive, setFormIsActive] = useState(true);
  const [formStartsAt, setFormStartsAt] = useState('');
  const [formEndsAt, setFormEndsAt] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Delete Modal State
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Live Preview Modal State (shows actual student/public preview)
  const [previewAnnouncement, setPreviewAnnouncement] = useState<Announcement | null>(null);

  const fetchAnnouncements=async()=>{
    const request=++generation.current;setLoading(true);
    try{const data=await getAdminAnnouncements();if(request===generation.current){setAnnouncements(data);setLoadFailed(false);}}
    catch{if(request===generation.current){setAnnouncements([]);setDetailId(null);setLoadFailed(true);}}
    finally{if(request===generation.current)setLoading(false);}
  };

  useEffect(() => {
    void fetchAnnouncements();return()=>{generation.current++;};
  }, []);

  const openCreateModal = (type: AnnouncementType = 'dashboard') => {
    setEditingId(null);
    setFormType(type);
    setFormRoles(type === 'public' ? ['all'] : ['student']);
    setFormTitle('');
    setFormBody('');
    setFormBadge(type === 'public' ? 'Admissions Open' : 'Platform Guide');
    setFormActionLabel(type === 'public' ? 'Enroll Now' : 'Explore Feature');
    setFormActionUrl(type === 'public' ? '/register' : '/student/schedule');
    setFormSeverity('normal');
    setFormIsActive(true);
    setFormStartsAt(noticeLocalDateInput(Date.now()));
    setFormEndsAt('');
    setPreviewTab('write');
    setIsEditModalOpen(true);
  };

  const openEditModal = (ann: Announcement) => {
    setEditingId(ann.id);
    setFormType(ann.announcement_type || 'dashboard');
    setFormRoles(Array.isArray(ann.target_roles) ? ann.target_roles : ['all']);
    setFormTitle(ann.title);
    setFormBody(ann.body);
    setFormBadge(ann.badge_label || '');
    setFormActionLabel(ann.action_label || '');
    setFormActionUrl(ann.action_url || '');
    setFormSeverity(ann.severity || 'normal');
    setFormIsActive(ann.is_active ?? true);
    setFormStartsAt(
      ann.starts_at ? noticeLocalDateInput(ann.starts_at) : ''
    );
    setFormEndsAt(
      ann.ends_at ? noticeLocalDateInput(ann.ends_at) : ''
    );
    setPreviewTab('write');
    setIsEditModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim() || !formBody.trim()) {
      toast.error('Please enter both headline title and announcement body.');
      return;
    }

    if(mutation.current||loadFailed)return;
    let starts:string,ends:string|null;
    try{
      starts=formStartsAt?parseNoticeDateInput(formStartsAt):new Date().toISOString();
      ends=formEndsAt?parseNoticeDateInput(formEndsAt):null;
      if(ends&&Date.parse(ends)<=Date.parse(starts))throw Error('End time must be later than start time.');
      if(formType==='dashboard'&&!formRoles.length)throw Error('Choose a dashboard audience.');
    }catch(err){toast.error(err instanceof Error?err.message:'Invalid notice dates.');return;}
    mutation.current=true;
    try {
      setSubmitting(true);
      const payload: Partial<Announcement> = {
        id: editingId || undefined,
        title: formTitle.trim(),
        body: formBody.trim(),
        announcement_type: formType,
        target_roles: formType === 'public' ? ['all'] : formRoles,
        badge_label: formBadge.trim() || null,
        action_label: formActionLabel.trim() || null,
        action_url: formActionUrl.trim() || null,
        severity: formSeverity,
        is_active: formIsActive,
        starts_at:starts,
        ends_at:ends,
        created_by: profile?.id || null,
      };

      await saveAnnouncement(payload);
      toast.success(editingId ? 'Announcement updated successfully!' : 'Announcement created and published!');
      setIsEditModalOpen(false);
      fetchAnnouncements();
    } catch (err: any) {
      console.error('[AdminAnnouncements] Save error:', err);
      toast.error(err.message || 'Failed to save announcement.');
    } finally {
      mutation.current=false;setSubmitting(false);
    }
  };

  const handleToggleActive=async(ann:Announcement)=>{
    if(mutation.current||loadFailed)return;
    mutation.current=true;setWorking(true);
    try{await toggleAnnouncementActive(ann.id,!ann.is_active,ann.announcement_type||'dashboard');toast.success(ann.is_active?'Notice paused.':'Notice activated.');await fetchAnnouncements();}
    catch(err){toast.error(err instanceof Error?err.message:'Notice status not confirmed.');await fetchAnnouncements();}
    finally{mutation.current=false;setWorking(false);}
  };
  const handleResetDismissals=async(ann:Announcement)=>{
    if(mutation.current||loadFailed||ann.announcement_type!=='dashboard')return;
    mutation.current=true;setWorking(true);
    try{await resetAnnouncementDismissals(ann.id);toast.success('Acknowledgements reset for this notice.');await fetchAnnouncements();}
    catch(err){toast.error(err instanceof Error?err.message:'Reset was not confirmed.');await fetchAnnouncements();}
    finally{setResetId(null);mutation.current=false;setWorking(false);}
  };

  const handleDeleteTrigger = (id: string) => {
    setSelectedId(id);
    setDeleteModalOpen(true);
  };

  const handleConfirmDelete = async () => {
    if (!selectedId||mutation.current||loadFailed) return;
    mutation.current=true;setWorking(true);
    try {
      await deleteAnnouncementById(selectedId);
      await fetchAnnouncements();
      toast.success('Announcement removed permanently.');
    } catch (err: any) {
      toast.error('Failed to delete announcement: ' + err.message);
    } finally {
      setSelectedId(null);mutation.current=false;setWorking(false);
    }
  };

  const now=Date.now();
  const stateOf=(ann:Announcement)=>isLiveNotice(ann,now)?'Live':ann.ends_at&&Date.parse(ann.ends_at)<=now?'Ended':!ann.is_active?'Paused':ann.starts_at&&Date.parse(ann.starts_at)>now?'Scheduled':'Unavailable';
  const audience=(ann:Announcement)=>ann.announcement_type==='public'?'Public visitors':ann.target_roles?.includes('all')?'All roles':ann.target_roles?.join(', ')||'Audience unverified';
  const filteredAnnouncements=announcements.filter(a=>{
    if(activeTab==='public')return a.announcement_type==='public';
    if(activeTab==='archive')return a.announcement_type==='dashboard'&&['Ended','Paused'].includes(stateOf(a));
    if(activeTab==='dashboard')return a.announcement_type==='dashboard'&&!['Ended','Paused'].includes(stateOf(a));
    return true;
  }).sort((a,b)=>sortOrder==='desc'?Date.parse(b.created_at)-Date.parse(a.created_at):Date.parse(a.created_at)-Date.parse(b.created_at));
  const detail=filteredAnnouncements.find(a=>a.id===detailId)||filteredAnnouncements[0];
  const canChange=!loading&&!loadFailed&&!working&&!submitting;

  return (
    <AdminShell>
      <div className="sch-notice sch-admin-notice">
        {!isEditModalOpen&&<>
        <header className="sch-notice-heading">
          <div><span className="sch-notice-eyebrow">Academy communications</span><h1>Dashboard notices</h1><p>In-dashboard notices for signed-in accounts and separate public announcements.</p></div>
          <div className="sch-notice-actions"><button type="button" disabled={!canChange} onClick={()=>openCreateModal('dashboard')} className="sch-notice-primary"><Plus size={16}/> New notice</button><button type="button" disabled={!canChange} onClick={()=>openCreateModal('public')} className="sch-notice-subtle"><Globe size={15}/> New public notice</button></div>
        </header>
        {loadFailed&&<div role="alert" className="sch-notice-warning"><AlertCircle size={19}/><span>Notices could not be verified; management actions are unavailable.</span><button type="button" onClick={()=>void fetchAnnouncements()} disabled={loading}>Try again</button></div>}
        <div className="sch-notice-toolbar">
          <Link className="sch-notice-subtle" to="/admin/announcements"><Megaphone size={15}/> Banners</Link>
          <div className="sch-notice-tabs" role="group" aria-label="Notice list">
            {([{id:'dashboard',label:'Dashboard notices'},{id:'archive',label:'Archive'},{id:'public',label:'Public notices'},{id:'all',label:'All'}] as const).map(t=><button type="button" key={t.id} aria-pressed={t.id===activeTab} onClick={()=>{setActiveTab(t.id);setDetailId(null);setResetId(null);}}>{t.label}</button>)}
          </div>
          <select className="sch-notice-select" aria-label="Sort announcements" value={sortOrder} onChange={e=>setSortOrder(e.target.value as 'desc'|'asc')}><option value="desc">Newest first</option><option value="asc">Oldest first</option></select>
        </div>
        <div className="sch-notice-layout">
          <div className="sch-notice-main">
            <section className="sch-notice-card sch-notice-history">
              <div className="sch-admin-list-title"><h2>{activeTab==='archive'?'Archived notices':activeTab==='public'?'Public notices':'Published notices'}</h2><span>{loading?'Loading…':loadFailed?'Unverified':filteredAnnouncements.length+' notices'}</span></div>
              {loading?<div className="sch-notice-empty" role="status"><Loader2 className="animate-spin" size={23}/> Loading notices…</div>:filteredAnnouncements.length===0?<div className="sch-notice-empty"><Megaphone size={25}/><h2>{loadFailed?'Notices unavailable':'No notices in this view'}</h2><p>{loadFailed?'Check your connection.':'Create a notice or select another tab.'}</p></div>:filteredAnnouncements.map(ann=><button type="button" key={ann.id} className="sch-admin-notice-row" aria-pressed={detail?.id===ann.id} onClick={()=>{setDetailId(ann.id);setResetId(null);}}>
                <span className="sch-notice-icon" data-kind={ann.announcement_type==='public'?'general':'classes'}>{ann.announcement_type==='public'?<Globe size={20}/>:<Megaphone size={20}/>}</span>
                <span className="sch-notice-rowtext"><strong>{ann.title}</strong><small>{audience(ann)} · {ann.announcement_type==='dashboard'?(typeof ann.dismissal_count==='number'?ann.dismissal_count+' read':'Read count unavailable'):noticeDateLabel(ann.starts_at)}</small></span>
                <span className="sch-admin-status" data-state={stateOf(ann)}>{stateOf(ann)}</span><ChevronRight size={17}/>
              </button>)}
            </section>
            <div className="sch-admin-read-info"><CheckCircle2 size={22}/><div><strong>Read status follows the account</strong><p>Ordinary dashboard edits keep acknowledgements. Explicitly resetting a notice is what makes it appear again to eligible accounts.</p></div></div>
          </div>
          <aside className="sch-notice-rail">
            {detail&&!loading&&!loadFailed?<section className="sch-notice-card sch-admin-detail">
              <span className="sch-notice-eyebrow">Selected notice</span><h2>{detail.title}</h2><p className="sch-notice-excerpt">{detail.body.replace(/[#*`_]/g,'')}</p>
              <dl className="sch-notice-facts"><div><dt>Audience</dt><dd>{audience(detail)}</dd></div>
                {detail.scope==='class'&&<div><dt>Scope</dt><dd>Assigned class{detail.stream_id?' / stream':''}</dd></div>}
                {detail.announcement_type==='dashboard'&&<div><dt>Read</dt><dd>{typeof detail.dismissal_count==='number'?detail.dismissal_count:'Unavailable'}</dd></div>}
                <div><dt>Display</dt><dd>{detail.announcement_type==='dashboard'?'Once per account':'Public browser popup'}</dd></div><div><dt>Status</dt><dd>{stateOf(detail)}</dd></div><div><dt>Starts (PKT)</dt><dd>{noticeDateLabel(detail.starts_at)}</dd></div>{detail.ends_at&&<div><dt>Ends (PKT)</dt><dd>{noticeDateLabel(detail.ends_at)}</dd></div>}
              </dl>
              <div className="sch-admin-actions">
                <button type="button" className="sch-notice-primary" onClick={()=>setPreviewAnnouncement(detail)}><Eye size={15}/> Preview notice</button>
                <button type="button" className="sch-notice-subtle" disabled={!canChange} onClick={()=>openEditModal(detail)}><Edit3 size={15}/> Edit notice</button>
                <button type="button" className="sch-notice-subtle" disabled={!canChange} onClick={()=>void handleToggleActive(detail)}>{detail.is_active?'Pause notice':'Activate notice'}</button>
                {detail.announcement_type==='dashboard'&&<>{resetId===detail.id?<div className="sch-admin-reset"><p>Make this notice appear again to eligible accounts?</p><button type="button" className="sch-notice-subtle" disabled={!canChange} onClick={()=>setResetId(null)}>Cancel</button><button type="button" className="sch-notice-primary" disabled={!canChange} onClick={()=>void handleResetDismissals(detail)}>Confirm reset</button></div>:<button type="button" className="sch-notice-subtle" disabled={!canChange} onClick={()=>setResetId(detail.id)}>Reset acknowledgements</button>}</>}
                <button type="button" className="sch-notice-subtle sch-admin-delete" disabled={!canChange} onClick={()=>handleDeleteTrigger(detail.id)}><Trash2 size={15}/> Delete notice</button>
              </div>
            </section>:<section className="sch-notice-card sch-notice-guide"><h2>Notice details</h2><p>Select a notice to preview, edit, pause or review its verified acknowledgements.</p></section>}
          </aside>
        </div>

        </>}
        {/* Composer: dashboard-only layout, existing content and publication fields. */}
        {isEditModalOpen && (
          <div className="sch-admin-compose">
            <header className="sch-notice-heading"><div><span className="sch-notice-eyebrow">Academy communications</span><h1>{editingId?'Edit notice':'Compose a notice'}</h1><p>Content, audience and Pakistan-time delivery.</p></div><button type="button" className="sch-notice-subtle" disabled={submitting} onClick={()=>setIsEditModalOpen(false)}>Back to notices</button></header>
            <div className="sch-notice-layout">
            <div className="sch-notice-card sch-admin-compose-card">
              {/* Header */}
              <div className="sch-admin-content-header">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-xl bg-[#111111] text-[#F4C430]">
                    <Megaphone size={18} />
                  </div>
                  <div>
                    <h2 className="font-black text-[#111111] text-lg">
                      {editingId ? 'Edit notice' : 'Compose a notice'}
                    </h2>
                    <p className="text-xs text-[#737373]">
                      Compose real notice content, verified audience and Pakistan time.
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setIsEditModalOpen(false)}
                  className="p-2 rounded-full text-[#737373] hover:text-[#111111] hover:bg-[#EAEAEA]"
                >
                  <span className="sch-close-label">Back</span>
                </button>
              </div>

              {/* Form Body */}
              <form onSubmit={handleSave} className="sch-admin-compose-form space-y-5">
                {/* 1. Announcement Type */}
                <div>
                  <label className="text-xs font-black uppercase text-[#737373] tracking-wider block mb-1.5">
                    Announcement Type
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setFormType('dashboard');
                        if (formRoles.includes('all')) setFormRoles(['student']);
                      }}
                      className={`p-3.5 rounded-2xl border text-left transition-all ${
                        formType === 'dashboard'
                          ? 'bg-[#111111] text-white border-[#111111] shadow-xs'
                          : 'bg-[#FAFAFA] text-[#525252] border-[#E5E5E5] hover:bg-[#F5F5F5]'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-bold text-xs mb-1">
                        <LayoutDashboard size={15} className="text-[#F4C430]" />
                        <span>Portal Dashboard Notice</span>
                      </div>
                      <p className="text-[11px] opacity-80">
                        Shown once per signed-in account when eligible. Read state is retained during ordinary edits.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setFormType('public');
                        setFormRoles(['all']);
                      }}
                      className={`p-3.5 rounded-2xl border text-left transition-all ${
                        formType === 'public'
                          ? 'bg-[#111111] text-white border-[#111111] shadow-xs'
                          : 'bg-[#FAFAFA] text-[#525252] border-[#E5E5E5] hover:bg-[#F5F5F5]'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-bold text-xs mb-1">
                        <Globe size={15} className="text-[#F4C430]" />
                        <span>Public Visitor Banner</span>
                      </div>
                      <p className="text-[11px] opacity-80">
                        Pre-login admissions popup shown to prospective students visiting the website.
                      </p>
                    </button>
                  </div>
                </div>

                {/* 2. Target Roles (for dashboard) */}
                {formType === 'dashboard' && (
                  <div>
                    <label className="text-xs font-black uppercase text-[#737373] tracking-wider block mb-1.5">
                      Target Audience (Role-Scoped)
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setFormRoles(['student'])}
                        className={`px-3.5 py-1.5 rounded-xl border text-xs font-bold transition-all flex items-center gap-1.5 ${
                          formRoles.length === 1 && formRoles[0] === 'student'
                            ? 'bg-[#F4C430] text-[#111111] border-[#F4C430] shadow-2xs'
                            : 'bg-white text-[#737373] border-[#E5E5E5] hover:bg-[#F5F5F5]'
                        }`}
                      >
                        <GraduationCap size={14} />
                        <span>Students Only</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setFormRoles(['teacher'])}
                        className={`px-3.5 py-1.5 rounded-xl border text-xs font-bold transition-all flex items-center gap-1.5 ${
                          formRoles.length === 1 && formRoles[0] === 'teacher'
                            ? 'bg-[#F4C430] text-[#111111] border-[#F4C430] shadow-2xs'
                            : 'bg-white text-[#737373] border-[#E5E5E5] hover:bg-[#F5F5F5]'
                        }`}
                      >
                        <Users size={14} />
                        <span>Teachers Only</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setFormRoles(['all'])}
                        className={`px-3.5 py-1.5 rounded-xl border text-xs font-bold transition-all flex items-center gap-1.5 ${
                          formRoles.includes('all')
                            ? 'bg-[#111111] text-white border-[#111111] shadow-2xs'
                            : 'bg-white text-[#737373] border-[#E5E5E5] hover:bg-[#F5F5F5]'
                        }`}
                      >
                        <span>Both (All Portal Users)</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* 3. Title & Badge */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="text-xs font-bold text-[#525252] block mb-1">
                      Headline Title *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Admissions Open for Session 2026–2027"
                      value={formTitle}
                      onChange={(e) => setFormTitle(e.target.value)}
                      className="input text-sm w-full font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-[#525252] block mb-1">
                      Badge Pill
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Admissions Open, New Feature"
                      value={formBadge}
                      onChange={(e) => setFormBadge(e.target.value)}
                      className="input text-sm w-full"
                    />
                  </div>
                </div>

                {/* 4. Body with Markdown Write / Preview Tabs */}
                <div id="notice-composer-content">
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-bold text-[#525252]">
                      Announcement Content (Markdown Supported) *
                    </label>
                    <div className="flex items-center gap-1 bg-[#F5F5F5] p-0.5 rounded-lg border border-[#E5E5E5]">
                      <button
                        type="button"
                        onClick={() => setPreviewTab('write')}
                        className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold transition-all ${
                          previewTab === 'write' ? 'bg-white text-[#111111] shadow-2xs' : 'text-[#737373]'
                        }`}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewTab('preview')}
                        className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold transition-all ${
                          previewTab === 'preview' ? 'bg-white text-[#111111] shadow-2xs' : 'text-[#737373]'
                        }`}
                      >
                        Live Preview
                      </button>
                    </div>
                  </div>

                  {previewTab === 'write' ? (
                    <textarea
                      required
                      rows={7}
                      placeholder={`### Overview\n\nExplain the notice details here. Supports **bold text**, lists, bullet points, and links.`}
                      value={formBody}
                      onChange={(e) => setFormBody(e.target.value)}
                      className="input text-sm w-full font-mono py-2.5 leading-relaxed resize-y min-h-[140px]"
                    />
                  ) : (
                    <div className="p-4 rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] min-h-[140px] max-h-[220px] overflow-y-auto prose prose-sm max-w-none text-xs">
                      {formBody.trim() ? (
                        <Markdown remarkPlugins={[remarkGfm]}>{formBody}</Markdown>
                      ) : (
                        <span className="text-[#A3A3A3] italic">No content typed yet.</span>
                      )}
                    </div>
                  )}
                </div>

                {/* 5. Action CTA Button (Optional) */}
                <div className="p-4 rounded-2xl bg-[#FAFAFA] border border-[#E5E5E5] space-y-3">
                  <div className="flex items-center gap-2">
                    <ArrowRight size={14} className="text-[#F4C430]" />
                    <span className="text-xs font-bold text-[#111111]">Call to Action Button (Optional)</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-[#737373] block mb-1">
                        Button Label
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Enroll Now, Explore Schedule"
                        value={formActionLabel}
                        onChange={(e) => setFormActionLabel(e.target.value)}
                        className="input text-xs w-full bg-white"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-[#737373] block mb-1">
                        Destination URL / Path
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. /register, /student/schedule, or https://..."
                        value={formActionUrl}
                        onChange={(e) => setFormActionUrl(e.target.value)}
                        className="input text-xs w-full bg-white"
                      />
                    </div>
                  </div>
                </div>

                {/* 6. Scheduling / Active Toggle */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-xs font-bold text-[#525252] block mb-1">
                      Start Time (PKT)
                    </label>
                    <input
                      type="datetime-local"
                      value={formStartsAt}
                      onChange={(e) => setFormStartsAt(e.target.value)}
                      className="input text-xs w-full"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-[#525252] block mb-1">
                      End Time (PKT, optional)
                    </label>
                    <input
                      type="datetime-local"
                      value={formEndsAt}
                      onChange={(e) => setFormEndsAt(e.target.value)}
                      className="input text-xs w-full"
                    />
                  </div>
                  <div className="flex flex-col justify-end">
                    <label className="flex items-center gap-2 cursor-pointer p-2.5 rounded-xl border border-[#E5E5E5] bg-white text-xs font-bold text-[#111111]">
                      <input
                        type="checkbox"
                        checked={formIsActive}
                        onChange={(e) => setFormIsActive(e.target.checked)}
                        className="w-4 h-4 text-[#F4C430] rounded cursor-pointer"
                      />
                      <span>Active & Published</span>
                    </label>
                  </div>
                </div>

                {/* Footer Buttons */}
                <div className="pt-4 border-t border-[#E5E5E5] flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setIsEditModalOpen(false)}
                    className="sch-notice-subtle" disabled={submitting}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting||loadFailed}
                    className="sch-notice-primary"
                  >
                    {submitting ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Check size={14} className="text-[#191e2a]" />
                    )}
                    <span>{editingId ? 'Save Changes' : 'Publish Announcement'}</span>
                  </button>
                </div>
              </form>
            </div>
            <aside className="sch-notice-rail">
              <section className="sch-notice-card sch-notice-guide"><h2>Delivery</h2>
                <dl className="sch-notice-facts"><div><dt>Audience</dt><dd>{formType==='public'?'Public visitors':formRoles.includes('all')?'All roles':formRoles.join(', ')||'Choose audience'}</dd></div>
                  <div><dt>Frequency</dt><dd>{formType==='dashboard'?'Once per account':'Public browser popup'}</dd></div>
                  <div><dt>Status</dt><dd>{formIsActive?'Active after start':'Paused'}</dd></div>
                  <div><dt>Start (PKT)</dt><dd>{formStartsAt.replace('T',' ')||'Now'}</dd></div>
                  <div><dt>End (PKT)</dt><dd>{formEndsAt.replace('T',' ')||'No end date'}</dd></div>
                </dl>
                <button type="button" className="sch-notice-subtle" onClick={()=>{setPreviewTab('preview');document.getElementById('notice-composer-content')?.scrollIntoView({behavior:'smooth',block:'start'});}}><Eye size={16}/> Preview content</button>
              </section>
              {formType==='dashboard'&&<div className="sch-admin-read-info"><CheckCircle2 size={21}/><div><strong>Keep read status</strong><p>Normal text edits retain acknowledgements. Resetting is a separate explicit action from the notice details.</p></div></div>}
            </aside>
            </div>
          </div>
        )}

        {/* ─── Live Preview Popup Modal ─── */}
        {previewAnnouncement && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/70 backdrop-blur-xs animate-in fade-in duration-200">
            <div className="relative w-full max-w-xl bg-white rounded-3xl shadow-2xl border border-[#E5E5E5] overflow-hidden flex flex-col max-h-[90vh]">
              {/* Badge Preview Bar */}
              <div className="bg-[#111111] p-5 text-white flex items-center justify-between border-b border-[#222222]">
                <div className="flex items-center gap-2">
                  <span className="badge bg-[#F4C430] text-[#111111] text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full">
                    {previewAnnouncement.announcement_type === 'public' ? 'Public Modal Preview' : 'Dashboard Modal Preview'}
                  </span>
                  <span className="text-xs text-[#A3A3A3]">
                    {previewAnnouncement.badge_label || 'Notice'}
                  </span>
                </div>
                <button
                  onClick={() => setPreviewAnnouncement(null)}
                  className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-[#D4D4D4] hover:text-white transition-all"
                >
                  <span className="sch-close-label">Close</span>
                </button>
              </div>

              {/* Title & Body Preview */}
              <div className="p-6 overflow-y-auto space-y-4">
                <h3 className="text-xl font-black text-[#111111] leading-snug">
                  {previewAnnouncement.title}
                </h3>
                <div className="prose prose-sm max-w-none text-[#404040]">
                  <Markdown remarkPlugins={[remarkGfm]}>
                    {previewAnnouncement.body}
                  </Markdown>
                </div>
              </div>

              {/* Footer Preview */}
              <div className="p-4 bg-[#FAFAFA] border-t border-[#E5E5E5] flex items-center justify-between gap-3">
                <span className="text-[11px] text-[#737373] italic">
                  {previewAnnouncement.announcement_type === 'public'
                    ? 'Dismissed per browser session'
                    : 'Dismissed per user account ("Don\'t show again")'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setPreviewAnnouncement(null)}
                    className="px-4 py-2 rounded-xl border border-[#D4D4D4] text-xs font-bold text-[#525252]"
                  >
                    Close Preview
                  </button>
                  {previewAnnouncement.action_label && (
                    <button
                      onClick={() => setPreviewAnnouncement(null)}
                      className="px-5 py-2 rounded-xl bg-[#F4C430] text-[#111111] text-xs font-black flex items-center gap-1.5"
                    >
                      <span>{previewAnnouncement.action_label}</span>
                      <ArrowRight size={14} />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Delete Confirmation Modal */}
        <ConfirmModal
          open={deleteModalOpen}
          onClose={() => setDeleteModalOpen(false)}
          onConfirm={handleConfirmDelete}
          title="Delete Announcement"
          description="Are you sure you want to permanently delete this announcement? It will be removed immediately from all visitor and dashboard views."
          confirmLabel="Yes, delete it"
          danger
        />
      </div>
    </AdminShell>
  );
};

export default AdminAnnouncementsPage;
