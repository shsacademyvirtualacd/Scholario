import { individualSubjectQuote } from '../../lib/tuitionPolicy';
import React, { useState, useEffect, useRef } from 'react';
import { 
  Settings, ShieldCheck, Clock, Search, Check,
  AlertCircle, Save, Loader2, Coins, BookOpen,
  CheckCircle2,
  AlertTriangle, ChevronRight
} from 'lucide-react';
import AdminShell from '../../components/admin/AdminShell';
import { displayRupees, formatFeeDate, filterFeeQueue, reviewQueueSummary } from '../../components/common/feeWorkspaceModel';
import '../../components/common/fee-workspace.css';
import { useAuth } from '../../features/auth/AuthContext';
import { 
  getUniversalFeeConfig, saveUniversalFeeConfig, 
  getPendingFeeStatuses, reviewPendingPayment, adminRejectPayment, clearPaidStudentFeeLock,
  type FeeReviewSnapshot,
  getClassesWithFeeConfigs, syncPricingToFeeConfigs,
  ClassWithFeeConfig
} from '../../lib/db';
import { BOARDS } from '../../lib/taxonomy';
import { parseWholeRupee } from '../../lib/checkoutPresentation';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';
import { useMobile } from '../../hooks/useMobile';
import { validatePakistaniPhoneNumber } from '../../lib/phoneValidation';
import {
  getSubjectPricingSettings,
  updateSubjectPricingSettings,
} from '../../lib/subjectEnrollmentService';
import { toast } from 'sonner';
import { AdminPendingCard } from '../../components/admin/fees/AdminPendingCard';
import { ReceiptViewerModal, ReceiptViewerData } from '../../components/admin/ReceiptViewerModal';

export const AdminFeesPage: React.FC = () => {
  const {profile}=useAuth();
  return <AdminFeesContent key={profile?.id||'signed-out'} adminId={profile?.role==='admin'?profile.id:''}/>;
};
const AdminFeesContent:React.FC<{adminId:string}>=({adminId})=>{
  const isMobile=useMobile();
  const pendingGeneration=useRef(0);
  const [activeTab,setActiveTab]=useState<'pending'|'configs'|'pricing'>('pending');
  const [queueBoard,setQueueBoard]=useState('all');
  const [openReviewId,setOpenReviewId]=useState<string|null>(null);
  const [receiptModalData, setReceiptModalData] = useState<ReceiptViewerData | null>(null);

  // Loaders & Errors
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingClasses, setSavingClasses] = useState(false);
  const [savingClassId, setSavingClassId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [queryErrors, setQueryErrors] = useState<{
    pending?: { message: string; code?: string; details?: string };
    configs?: { message: string; code?: string; details?: string };
    classes?: { message: string; code?: string; details?: string };
    pricing?: {message:string;code?:string;details?:string};
  }>({});
  const [successNotif, setSuccessNotif] = useState<string | null>(null);

  // Data States
  const [pendingList, setPendingList] = useState<any[]>([]);
  const [classesList, setClassesList] = useState<ClassWithFeeConfig[]>([]);
  const [selectedBoardFilter, setSelectedBoardFilter] = useState<string>('all');
  const [classPrices, setClassPrices] = useState<Record<string, number | string>>({});

  // Config Form States
  const [instructions, setInstructions] = useState<string>('');
  const [whatsappNum, setWhatsappNum] = useState<string>('');
  const [whatsappError, setWhatsappError] = useState<string | null>(null);
  const [whatsappTouched, setWhatsappTouched] = useState<boolean>(false);
  const [suggestedFix, setSuggestedFix] = useState<string | null>(null);
  const [approvingIds, setApprovingIds] = useState<Record<string, boolean>>({});

  // Subject Enrollment Pricing Config States
  const [perSubjectFee, setPerSubjectFee] = useState<number>(1000);
  const [autoUpgradeThreshold, setAutoUpgradeThreshold] = useState<number>(3);
  const [savingSubjectPricing, setSavingSubjectPricing] = useState<boolean>(false);

  const handleWhatsappChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setWhatsappNum(val);
    setWhatsappTouched(true);

    if (val.trim()) {
      const res = validatePakistaniPhoneNumber(val, true);
      if (!res.isValid) {
        setWhatsappError(res.error);
        setSuggestedFix(res.suggestedFix || null);
      } else {
        setWhatsappError(null);
        setSuggestedFix(null);
      }
    } else {
      setWhatsappError('WhatsApp phone number is required.');
      setSuggestedFix(null);
    }
  };

  const handleWhatsappBlur = () => {
    setWhatsappTouched(true);
    const res = validatePakistaniPhoneNumber(whatsappNum, true);
    if (!res.isValid) {
      setWhatsappError(res.error);
      setSuggestedFix(res.suggestedFix || null);
    } else {
      setWhatsappError(null);
      setSuggestedFix(null);
    }
  };

  // Search filter
  const [searchTerm, setSearchTerm] = useState('');

  // Audit notes state when verifying
  const [auditNotes, setAuditNotes] = useState<Record<string, string>>({});

  const showNotification = (message: string) => {
    setSuccessNotif(message);
    setTimeout(() => setSuccessNotif(null), 3500);
  };

  const loadData = async () => {
    if(!adminId){setLoading(false);setError('Sign in as an administrator.');return;}
    const request=++pendingGeneration.current;
    try {
      setLoading(true);
      setError(null);
      const errors: {
        pending?: { message: string; code?: string; details?: string };
        configs?: { message: string; code?: string; details?: string };
        classes?: { message: string; code?: string; details?: string };
        pricing?: {message:string;code?:string;details?:string};
      } = {};

      const [
        pendingRes,
        configRes,
        classesRes,
        subjectPricingRes,
      ] = await Promise.allSettled([
        getPendingFeeStatuses(),
        getUniversalFeeConfig(),
        getClassesWithFeeConfigs(),
        getSubjectPricingSettings(true),
      ]);

      if (pendingRes.status === 'fulfilled') {
        if(request===pendingGeneration.current)setPendingList(pendingRes.value || []);
      } else {
        const err = pendingRes.reason;
        console.error('[AdminFeesPage:loadData] Pending fee status query error:', {
          message: err?.message,
          code: err?.code,
          details: err?.details,
          hint: err?.hint
        });
        errors.pending = {
          message: err?.message || 'Failed to retrieve fee_statuses from database.',
          code: err?.code,
          details: err?.details || err?.hint,
        };
      }

      if (configRes.status === 'fulfilled') {
        const configData = configRes.value;
        if (configData) {
          setInstructions(configData.payment_instructions);
          setWhatsappNum(configData.whatsapp_number);
        } else {
          setInstructions('');
          setWhatsappNum('');
        }
      } else {
        const err = configRes.reason;
        console.error('[AdminFeesPage:loadData] Universal fee config query error:', err);
        errors.configs = {
          message: err?.message || 'Universal fee configuration query failed.',
          code: err?.code,
          details: err?.details,
        };
      }

      if (classesRes.status === 'fulfilled') {
        const classesData = classesRes.value || [];
        setClassesList(classesData);
        const initialPrices: Record<string, number> = {};
        classesData.forEach((cls) => {
          initialPrices[cls.id] = cls.amount || 0;
        });
        setClassPrices(initialPrices);
      } else {
        const err = classesRes.reason;
        console.error('[AdminFeesPage:loadData] Classes query error:', err);
        errors.classes = {
          message: err?.message || 'Failed to retrieve classes & fee rates.',
          code: err?.code,
          details: err?.details,
        };
      }

      if (subjectPricingRes.status === 'fulfilled' && subjectPricingRes.value) {
        setPerSubjectFee(subjectPricingRes.value.per_subject_fee);
        setAutoUpgradeThreshold(subjectPricingRes.value.auto_upgrade_threshold);
      }else errors.pricing={message:'Shared subject pricing is not verified. Local-only settings cannot be saved as shared rates.'};

      setQueryErrors(prev=>({...errors,...(request!==pendingGeneration.current?{pending:prev.pending}:{})}));

      const errKeys = Object.keys(errors) as (keyof typeof errors)[];
      if (errKeys.length > 0) {
        const detailStr = errKeys
          .map(k => `${k.toUpperCase()}: ${errors[k]?.message}${errors[k]?.code ? ` (Code: ${errors[k]?.code})` : ''}`)
          .join(' | ');
        setError(`Database Error: ${detailStr}`);
      }
    } catch (err: any) {
      if(request===pendingGeneration.current)setQueryErrors(prev=>({...prev,pending:{message:'Payment queue could not be verified.'},configs:{message:'Payment setup could not be verified.'},classes:{message:'Class rates could not be verified.'},pricing:{message:'Subject pricing could not be verified.'}}));
      console.error('[AdminFeesPage:loadData] Unexpected failure:', err);
      setError(err?.message || 'Unexpected failure occurred while loading fee data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [adminId]);

  // Do not replace the last verified review list with an empty list on failure.
  useRealtimeTable({
    table: 'fee_statuses',
    debounceMs: 200,
    onAny: async () => {
      if(!adminId)return;
      const request=++pendingGeneration.current;
      try{
        const fresh=await getPendingFeeStatuses();
        if(request!==pendingGeneration.current)return;
        setPendingList(fresh);
        setQueryErrors(prev=>({...prev,pending:undefined}));
      }catch(err:any){
        if(request!==pendingGeneration.current)return;
        setQueryErrors(prev=>({...prev,pending:{message:err?.message||'Payment review list unavailable. Refresh before changing payment.'}}));
      }
    },
  });

  const handlePriceChange = (classId: string, value: string) => {
    setClassPrices(prev => ({ ...prev, [classId]: value }));
  };

  const classAmount = (classId: string) => parseWholeRupee(classPrices[classId]);

  const handleSaveSingleClassFee = async (classId: string) => {
    setSavingClassId(classId);
    try {
      setError(null);
      if (queryErrors.classes) throw new Error("Refresh and verify the class rates before saving.");
      const amount = classAmount(classId);
      await syncPricingToFeeConfigs(classId, amount);
      showNotification('Class fee rate updated successfully in database!');
      const updatedClasses = await getClassesWithFeeConfigs();
      setClassesList(updatedClasses);
    } catch (err: any) {
      setError(err.message || 'Failed to update class fee.');
    } finally {
      setSavingClassId(null);
    }
  };

  const handleSaveAllClassFees = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingClasses(true);
    try {
      setError(null);
      if (queryErrors.classes) throw new Error("Refresh and verify the class rates before saving.");
      const targetClasses = selectedBoardFilter === 'all'
        ? classesList
        : classesList.filter((c) => c.board_id === selectedBoardFilter);

      const rates = targetClasses.map(cls => ({ cls, amount: classAmount(cls.id) }))
        .filter(({cls,amount})=>amount!==cls.amount);
      if (!rates.length) { showNotification('No class fee changes to save.'); return; }
      let confirmed = 0;
      try {
        for (const { cls, amount } of rates) {
          await syncPricingToFeeConfigs(cls.id, amount);
          confirmed++;
        }
      } catch (err) {
        // Multiple class writes are separate requests, so report partial results honestly.
        const refreshed = await getClassesWithFeeConfigs().catch(() => null);
        if (refreshed) setClassesList(refreshed);
        throw new Error(`${confirmed} of ${rates.length} changed class rates confirmed. Refresh before retrying. ${err instanceof Error ? err.message : ''}`);
      }
      showNotification(`${confirmed} changed class tuition fee rate(s) saved and synced to database!`);
      const updatedClasses = await getClassesWithFeeConfigs();
      setClassesList(updatedClasses);
    } catch (err: any) {
      setError(err.message || 'Failed to save class fees.');
    } finally {
      setSavingClasses(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const phoneValidation = validatePakistaniPhoneNumber(whatsappNum, true);
    if (!phoneValidation.isValid) {
      setWhatsappTouched(true);
      setWhatsappError(phoneValidation.error);
      setSuggestedFix(phoneValidation.suggestedFix || null);
      setError(phoneValidation.error);
      return;
    }

    try {
      setSaving(true);
      setError(null);
      if(queryErrors.configs)throw new Error('Verify the current payment setup before saving.');
      if(!instructions.trim())throw new Error('Enter verified payment account instructions.');
      await saveUniversalFeeConfig(instructions.trim(), phoneValidation.normalized);
      showNotification('Universal fee configuration successfully saved!');
    } catch (err: any) {
      setError(err.message || 'Failed to save configuration.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSubjectPricing = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSavingSubjectPricing(true);
      setError(null);
      if (!Number.isSafeInteger(perSubjectFee) || perSubjectFee<100 || perSubjectFee%100!==0 || !Number.isInteger(autoUpgradeThreshold) || autoUpgradeThreshold<1 || autoUpgradeThreshold>10) throw new Error('Enter a valid subject fee and threshold from 1 to 10.');
      if(queryErrors.pricing)throw new Error('Shared pricing settings are not available. No local-only change was made.');
      await updateSubjectPricingSettings({per_subject_fee:perSubjectFee,auto_upgrade_threshold:autoUpgradeThreshold},true);
      showNotification('Per-subject tuition fee & auto-upgrade threshold successfully updated!');
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Failed to save subject pricing configuration.');
    } finally {
      setSavingSubjectPricing(false);
    }
  };

  const handleApprovePayment = async (studentId: string, suppliedNote?:string, review?:FeeReviewSnapshot|null) => {
    setApprovingIds(prev => ({ ...prev, [studentId]: true }));
    try {
      setError(null);
      const note = suppliedNote?.trim() || auditNotes[studentId]?.trim() || 'Payment verified manually by Administrator via WhatsApp screenshot reference.';
      if(queryErrors.pending)throw new Error('Payment review list unavailable. Refresh before approving.');
      const result=await reviewPendingPayment(studentId,'paid',note,review);
      try { await clearPaidStudentFeeLock(studentId); if(result.auditNoteSaved)showNotification('Student marked as PAID successfully.'); else setError('Payment saved; optional audit note could not be recorded.'); }
      catch (err) { setError(err instanceof Error ? err.message : 'Payment saved; fee lock release could not be verified. Review roster.'); }
      
      // Update local state
      pendingGeneration.current++;
      setPendingList(prev => prev.filter(item => item.student_id !== studentId));
      setAuditNotes(prev => {
        const copy = { ...prev };
        delete copy[studentId];
        return copy;
      });
    } catch (err: any) {
      setError(err.message || 'Failed to verify payment.');
    } finally {
      setApprovingIds(prev => ({ ...prev, [studentId]: false }));
    }
  };

  const handleRejectPayment = async (studentId: string, reason: string, review?:FeeReviewSnapshot|null) => {
    try {
      setError(null);
      if(queryErrors.pending)throw new Error('Payment review list unavailable. Refresh before rejecting.');
      const outcome=await adminRejectPayment(studentId,reason,review);
      setPendingList(prev => prev.filter(item => item.student_id !== studentId));
      await loadData();
      showNotification('Payment proof rejected. Student returned to unpaid status.');
      if(!outcome.notificationSaved||!outcome.auditNoteSaved){
        setError('Rejection saved. '+(!outcome.notificationSaved?'Student notification could not be confirmed. ':'')+(!outcome.auditNoteSaved?'Optional audit note could not be confirmed.':''));
      }else toast.success('Payment proof rejected and student notification saved.');
    } catch (err: any) {
      setError(err?.message || 'Failed to reject payment');
      toast.error('Rejection failed: ' + (err?.message || 'Unknown error'));
      throw err;
    }
  };

  const handleAuditNoteChange = (studentId: string, val: string) => {
    setAuditNotes(prev => ({
      ...prev,
      [studentId]: val
    }));
  };

  const filteredPending=filterFeeQueue(pendingList,searchTerm,queueBoard);
  const summary=reviewQueueSummary(pendingList,!loading&&!queryErrors.pending);
  const filteredClasses = selectedBoardFilter === 'all'
    ? classesList
    : classesList.filter((c) => c.board_id === selectedBoardFilter);

  return (
    <AdminShell>
      <div className="sch-fee-workspace space-y-5">
        {/* Header */}
        <header className="sch-fee-heading">
          <div><p>ACADEMIC OPERATIONS</p><h1>Fee verification</h1><span>Manage the payment queue and shared tuition settings.</span></div>
          {activeTab==='pending'&&<label className="sch-fee-board">Board<select value={queueBoard} onChange={e=>{setQueueBoard(e.target.value);setOpenReviewId(null);}}><option value="all">All boards</option>{BOARDS.map(b=><option key={b.id} value={b.id}>{b.shortName}</option>)}</select></label>}
        </header>

        {/* Success Toast */}
        {successNotif && (
          <div className="fixed bottom-4 right-4 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl border bg-[#F0FDF4] border-[#bbf7d0] text-[#16a34a] shadow-lg animate-in slide-in-from-bottom-5 duration-300">
            <Check size={16} />
            <span className="text-xs font-bold">{successNotif}</span>
          </div>
        )}

        {/* Error Alert */}
        {error && (
          <div className="p-4 rounded-xl bg-[#FEF2F2] border border-[#fecaca] text-sm text-[#dc2626] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div className="flex items-start sm:items-center gap-2.5">
              <AlertCircle size={18} className="shrink-0 mt-0.5 sm:mt-0 text-[#dc2626]" />
              <div className="space-y-0.5">
                <span className="font-bold block">{error}</span>
                <span className="text-xs text-rose-700 block">
                  Verify database security policies and table structures. One failing query no longer blanks the page.
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => loadData()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-[#dc2626] text-white rounded-lg text-xs font-bold hover:bg-rose-700 transition-colors shrink-0 shadow-2xs"
            >
              Retry Failed Queries
            </button>
          </div>
        )}

        <nav className="sch-fee-nav" aria-label="Fee workspace sections">
          <button type="button" aria-pressed={activeTab==='pending'} onClick={()=>setActiveTab('pending')}>Pending{loading||queryErrors.pending?'': ' · '+pendingList.length}</button>
          <button type="button" aria-pressed={activeTab==='configs'} onClick={()=>setActiveTab('configs')}>Class rates</button>
          <button type="button" aria-pressed={activeTab==='pricing'} onClick={()=>setActiveTab('pricing')}>Price manager</button>
        </nav>

        {loading ? (
          <div className="card py-20 flex flex-col items-center justify-center gap-3 interactive">
            <div className="w-8 h-8 rounded-full border-2 border-[#E5E5E5] border-t-[#F4C430] animate-spin" />
            <span className="text-xs text-[#737373] font-medium">Loading fee modules...</span>
          </div>
        ) : (
          <div>
            {activeTab==='pending'&&<div className="sch-fee-columns">
              <section className="sch-fee-panel">
                <div className="flex justify-between items-center gap-3"><h2>Payment queue</h2>{!queryErrors.pending&&<span className="text-xs text-slate-500">{filteredPending.length} displayed</span>}</div>
                <label className="sch-fee-search"><Search size={17}/><span className="sr-only">Search pending students</span><input placeholder="Search name, class or receipt file" value={searchTerm} onChange={e=>setSearchTerm(e.target.value)}/></label>
                {queryErrors.pending?<div role="alert" className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 text-sm space-y-2"><strong>Payment queue unavailable</strong><p>{queryErrors.pending.message}</p><button type="button" onClick={()=>void loadData()} className="font-bold underline min-h-[44px]">Retry verification query</button></div>:filteredPending.length===0?<div className="py-10 text-center"><ShieldCheck size={30} className="mx-auto text-[#92701c] mb-3"/><h3 className="font-bold">{pendingList.length?'No matching payments':'No payments awaiting verification'}</h3><p className="sch-fee-caption">{pendingList.length?'Try a different board or search.':'The currently loaded queue is empty.'}</p></div>:<div className="sch-fee-queue">
                  {filteredPending.map(item=>{
                    const opened=openReviewId===item.student_id;
                    return <div key={JSON.stringify([item.student_id,item.review_snapshot,item.proof_url])}>
                      <button type="button" className="sch-fee-queue-row" aria-expanded={opened} onClick={()=>setOpenReviewId(opened?null:item.student_id)}>
                        <span className="sch-fee-avatar" aria-hidden="true">{String(item.full_name||'Student').trim().split(/\s+/).slice(0,2).map(n=>n[0]).join('').toUpperCase()}</span>
                        <span className="sch-fee-queue-name"><strong>{item.full_name||'Student'}</strong><small>{item.class_name||'Class unavailable'} · {item.proof_url?'Receipt attached':'Manual review'}</small></span>
                        <span className="sch-fee-queue-amount">{displayRupees(item.amount)}</span><ChevronRight size={17}/>
                      </button>
                      {opened&&<div className="sch-fee-review-detail">
                        <AdminPendingCard item={item} onApprove={async(sId,note)=>{
                          if(note)handleAuditNoteChange(sId,note);
                          await handleApprovePayment(sId,note,item.review_snapshot);
                        }} onReject={(id,reason)=>handleRejectPayment(id,reason,item.review_snapshot)} onOpenReceiptViewer={setReceiptModalData} isApproving={approvingIds[item.student_id]}/>
                      </div>}
                    </div>;
                  })}
                </div>}
              </section>
              <aside className="sch-fee-secondary">
                <section className="sch-fee-panel"><h2>Queue overview</h2><dl><div className="sch-fee-pair"><dt>Waiting</dt><dd>{summary.pending??'Unavailable'}</dd></div><div className="sch-fee-pair"><dt>Receipts attached</dt><dd>{summary.withReceipt??'Unavailable'}</dd></div><div className="sch-fee-pair"><dt>Manual review</dt><dd>{summary.manual??'Unavailable'}</dd></div><div className="sch-fee-pair"><dt>Oldest dated receipt</dt><dd>{summary.oldestReceipt?formatFeeDate(summary.oldestReceipt,true):'Not available'}</dd></div></dl></section>
                <section className="sch-fee-panel"><h2 className="flex gap-2 items-center"><ShieldCheck className="text-[#92701c]" size={20}/> Review each receipt</h2><p className="sch-fee-caption">Confirm the amount, recipient, date and transaction reference before approving or rejecting. Open a student’s row to review the actual proof and existing safeguards.</p></section>
              </aside>
            </div>}

            {/* Tab 2: Configurations */}
            {activeTab === 'configs' && (
              <div className="space-y-5">
                {/* Section 1: Per-Class Tuition Rates */}
                <div className="bg-white rounded-2xl border border-[#E5E5E5] p-6 space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#F5F5F5] pb-4">
                    <div className="flex items-center gap-2">
                      <Coins size={18} className="text-[#F4C430]" />
                      <div>
                        <h2 className="font-extrabold text-[#111111] text-base">
                          Per-Class Tuition Rates (All Boards & Classes)
                        </h2>
                        <p className="text-xs text-[#737373] mt-0.5">
                          Configure official tuition fee amounts across Federal Board (FBISE), Punjab, Sindh, KPK, Balochistan Board, Cambridge O/A Levels, and IELTS Preparation. Prices set here apply instantly across student onboarding, checkout, and the public fee calculator.
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Board Filter Switcher */}
                  <div className="flex items-center gap-1.5 bg-[#F5F5F5] p-1.5 rounded-xl overflow-x-auto no-scrollbar max-w-full">
                    <button
                      type="button"
                      onClick={() => setSelectedBoardFilter('all')}
                      className={`py-1.5 px-3 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                        selectedBoardFilter === 'all'
                          ? 'bg-white text-[#111111] shadow-xs'
                          : 'text-[#737373] hover:text-[#111111]'
                      }`}
                    >
                      All Classes ({classesList.length})
                    </button>
                    {BOARDS.map((b) => {
                      const count = classesList.filter((c) => c.board_id === b.id).length;
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => setSelectedBoardFilter(b.id)}
                          className={`py-1.5 px-3 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                            selectedBoardFilter === b.id
                              ? 'bg-white text-[#111111] shadow-xs'
                              : 'text-[#737373] hover:text-[#111111]'
                          }`}
                        >
                          {b.name} ({count})
                        </button>
                      );
                    })}
                  </div>

                  {/* Classes Table / Form */}
                  <form onSubmit={handleSaveAllClassFees} className="space-y-4">
                    <div className="divide-y divide-[#F5F5F5]">
                      {filteredClasses.map((cls) => {
                        const priceVal = classPrices[cls.id] !== undefined ? classPrices[cls.id] : 0;
                        const isSet = cls.is_set && cls.amount > 0;

                        return (
                          <div key={cls.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-bold text-[#111111]">
                                  {cls.board_id === 'ielts' ? cls.display_name : `Class ${cls.display_name}`}
                                </span>
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-slate-100 text-slate-700 border border-slate-200">
                                  {cls.board_name}
                                </span>
                                {isSet ? (
                                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    DB Rate: PKR {cls.amount.toLocaleString()}
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                    Unset (PKR 0) — not configured
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              <span className="text-xs font-black text-[#A3A3A3] uppercase">PKR</span>
                              <input
                                type="text"
                                inputMode="numeric"
                                aria-invalid={!/^\d+$/.test(String(priceVal)) || !Number.isSafeInteger(Number(priceVal))}
                                value={priceVal}
                                onChange={(e) => handlePriceChange(cls.id, e.target.value)}
                                placeholder="0 (Unset)"
                                className="input py-1.5 text-xs bg-white border-[#E5E5E5] rounded-lg font-bold font-mono w-28 text-right"
                              />
                              <span className="text-[10px] font-black text-[#A3A3A3] uppercase">/month</span>

                              <button
                                type="button"
                                onClick={() => handleSaveSingleClassFee(cls.id)}
                                disabled={savingClassId === cls.id || savingClasses || Boolean(queryErrors.classes)}
                                title="Save this class rate"
                                className="p-2 rounded-lg bg-slate-100 hover:bg-[#F4C430] text-slate-700 hover:text-black transition-colors disabled:opacity-50"
                              >
                                {savingClassId === cls.id ? (
                                  <Loader2 size={13} className="animate-spin" />
                                ) : (
                                  <Check size={13} />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="pt-4 border-t border-[#F5F5F5] flex justify-end">
                      <button
                        type="submit"
                        disabled={savingClasses||Boolean(queryErrors.classes)}
                        className="btn btn-gold flex items-center justify-center gap-1.5 px-6 py-2 text-xs font-bold"
                      >
                        {savingClasses ? (
                          <>
                            <Loader2 size={14} className="animate-spin" />
                            Saving Class Rates…
                          </>
                        ) : (
                          <>
                            <Save size={14} />
                            Save All Class Rates
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                </div>

              </div>)}
            {activeTab==='pricing'&&(<div className="space-y-5 max-w-4xl">
                {/* Section 2: Per-Subject Pricing & Silent Auto-Upgrade Threshold */}
                <form onSubmit={handleSaveSubjectPricing} className="sch-fee-panel space-y-6">
                  {queryErrors.pricing&&<p role="alert" className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900">{queryErrors.pricing.message} Configured class rates remain independently available.</p>}
                  <div className="flex items-center gap-2 border-b border-[#F5F5F5] pb-3">
                    <BookOpen size={16} className="text-[#F4C430]" />
                    <div>
                      <h2 className="font-extrabold text-[#111111] text-base">
                        Per-Subject Tuition & Auto-Upgrade Threshold
                      </h2>
                      <p className="text-xs text-[#737373] mt-0.5">
                        Configure individual subject billing rates and the threshold for automatic standard class fee pricing.
                      </p>
                    </div>
                  </div>

                  <fieldset hidden={Boolean(queryErrors.pricing)} disabled={Boolean(queryErrors.pricing)} className={queryErrors.pricing?"hidden":"grid grid-cols-1 sm:grid-cols-2 gap-6"}>
                    {/* Per-Subject Fee */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="block text-xs font-bold text-[#262626]">
                          Per-Subject Tuition Fee (PKR)
                        </label>
                        
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-black text-[#737373]">PKR</span>
                        <input
                          type="number"
                          min="100"
                          step="100"
                          required
                          value={perSubjectFee}
                          onChange={(e) => setPerSubjectFee(Number(e.target.value) || 0)}
                          className="input py-2 text-xs font-bold w-full"
                          placeholder="1000"
                        />
                      </div>
                      <span className="text-[10px] text-[#A3A3A3] block">
                        Charged per subject up to the selected threshold.
                      </span>
                    </div>

                    {/* Auto-Upgrade Threshold */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="block text-xs font-bold text-[#262626]">
                          Silent Auto-Upgrade Subject Threshold
                        </label>
                        
                      </div>
                      <input
                        type="number"
                        min="1"
                        max="10"
                        required
                        value={autoUpgradeThreshold}
                        onChange={(e) => setAutoUpgradeThreshold(Number(e.target.value))}
                        className="input py-2 text-xs font-bold w-full"
                        placeholder="3"
                      />
                      <span className="text-[10px] text-[#A3A3A3] block">
                        Above this threshold, the standard all-subjects class rate applies.
                      </span>
                    </div>
                  </fieldset>

                  {/* Pricing Matrix Preview */}
                  <div hidden={Boolean(queryErrors.pricing)} className={queryErrors.pricing?"hidden":"p-4 bg-[#F9F9F9] rounded-xl border border-[#E5E5E5] space-y-2"}>
                    <span className="text-xs font-bold text-[#111111] block">
                      Billing preview only (not a confirmed rate)
                    </span>
                    {Number.isInteger(autoUpgradeThreshold) && autoUpgradeThreshold >= 1 && autoUpgradeThreshold <= 10 && perSubjectFee >= 100 && perSubjectFee % 100 === 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        {Array.from({ length: autoUpgradeThreshold }, (_, i) => i + 1).map(count => (
                          <div key={count} className="p-2.5 bg-white rounded-lg border border-[#E5E5E5]">
                            <span className="text-[10px] text-[#737373] block">{count} {count === 1 ? 'Subject' : 'Subjects'}</span>
                            <span className="font-extrabold text-[#111111]">PKR {individualSubjectQuote(Array.from({length:count},(_,i)=>String(i)),perSubjectFee).fee.toLocaleString()}</span>
                          </div>
                        ))}
                        <div className="p-2.5 bg-[#FFFBF0] rounded-lg border border-[#FDE68A]">
                          <span className="text-[10px] text-amber-800 font-bold block">{autoUpgradeThreshold + 1}+ Subjects</span>
                          <span className="font-extrabold text-amber-900">Standard Class Rate</span>
                        </div>
                      </div>
                    ) : <p role="alert">Enter a valid subject fee and a threshold from 1 to 10.</p>}
                  </div>

                  <div className="pt-4 border-t border-[#F5F5F5] flex justify-end">
                    <button
                      type="submit"
                      disabled={savingSubjectPricing||Boolean(queryErrors.pricing)}
                      className="btn btn-gold flex items-center justify-center gap-1.5 px-6 py-2.5 text-xs font-bold interactive"
                    >
                      {savingSubjectPricing ? (
                        <div className="w-4 h-4 rounded-full border border-current border-t-transparent animate-spin" />
                      ) : (
                        <>
                          <Save size={14} />
                          Save Subject Pricing Settings
                        </>
                      )}
                    </button>
                  </div>
                </form>

                {/* Section 3: Universal Payment Setup */}
                <form onSubmit={handleSaveConfig} className="bg-white rounded-2xl border border-[#E5E5E5] p-6 space-y-6">
                  <div className="flex items-center gap-2 border-b border-[#F5F5F5] pb-3">
                    <Coins size={16} className="text-[#F4C430]" />
                    <div>
                      <h2 className="font-extrabold text-[#111111] text-base">
                        Universal Payment Accounts & WhatsApp Verification
                      </h2>
                      <p className="text-xs text-[#737373] mt-0.5">
                        Account numbers and verification instructions sent to students during registration and checkout.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-4">
                    {/* WhatsApp Phone */}
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="block text-xs font-bold text-[#262626]">
                          WhatsApp Verification Line (wa.me Number)
                        </label>
                        <span className="text-[10px] text-[#737373] font-medium">🇵🇰 +92 3XXXXXXXXX</span>
                      </div>
                      <input
                        type="text"
                        required
                        value={whatsappNum}
                        onChange={handleWhatsappChange}
                        onBlur={handleWhatsappBlur}
                        placeholder="+92 3XXXXXXXXX"
                        className={`input py-2 text-xs w-full transition-colors ${
                          whatsappError && whatsappTouched
                            ? 'border-red-500 focus:border-red-500 focus:ring-1 focus:ring-red-500/20'
                            : ''
                        }`}
                      />
                      {whatsappError && whatsappTouched && (
                        <div className="mt-1 text-left">
                          <p className="text-[11px] text-red-600 font-semibold leading-tight">
                            {whatsappError}
                          </p>
                          {suggestedFix && (
                            <button
                              type="button"
                              onClick={() => {
                                setWhatsappNum(suggestedFix);
                                setWhatsappError(null);
                                setSuggestedFix(null);
                              }}
                              className="text-[10px] text-indigo-600 font-bold underline mt-0.5 inline-block hover:text-indigo-800 cursor-pointer"
                            >
                              Auto-fix to {suggestedFix}
                            </button>
                          )}
                        </div>
                      )}
                      <span className="text-[10px] text-[#A3A3A3] mt-1 block">
                        Specify the verified Pakistani mobile number (+92 3XXXXXXXXX) where students will send payment receipts via WhatsApp.
                      </span>
                    </div>

                    {/* Instructions */}
                    <div>
                      <label className="block text-xs font-bold text-[#262626] mb-1.5">
                        Payment Account Details (Bank, Easypaisa, JazzCash)
                      </label>
                      <textarea
                        required
                        rows={6}
                        value={instructions}
                        onChange={(e) => setInstructions(e.target.value)}
                        className="input py-2 text-xs font-mono leading-relaxed"
                        placeholder="Enter verified provider, account number and account title"
                      />
                    </div>
                  </div>

                  <div className="pt-4 border-t border-[#F5F5F5] flex justify-end">
                    <button
                      type="submit"
                      disabled={saving||Boolean(queryErrors.configs)}
                      className="btn btn-gold flex items-center justify-center gap-1.5 px-6 py-2.5 text-xs font-bold interactive"
                    >
                      {saving ? (
                        <div className="w-4 h-4 rounded-full border border-current border-t-transparent animate-spin" />
                      ) : (
                        <>
                          <Save size={14} />
                          Save Universal Setup
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        )}

        {/* Fullscreen Payment Receipt Viewer Modal */}
        <ReceiptViewerModal
          data={receiptModalData && adminId && !queryErrors.pending && pendingList.some(row=>row.student_id===receiptModalData.studentId&&row.proof_url===receiptModalData.url)?receiptModalData:null}
          onClose={() => setReceiptModalData(null)}
        />
      </div>
    </AdminShell>
  );
};

export default AdminFeesPage;
