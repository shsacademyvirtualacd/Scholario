import React, { useState, useEffect } from 'react';
import { 
  Settings, ShieldCheck, Clock, Search, Check,
  AlertCircle, Save, Loader2, Coins, BookOpen,
  CheckCircle2,
  AlertTriangle, RefreshCw
} from 'lucide-react';
import AdminShell from '../../components/admin/AdminShell';
import SectionHeader from '../../components/ui/SectionHeader';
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
import { isRedesignEnabled } from '../../lib/featureFlags';
import { AdminPendingCard } from '../../components/admin/fees/AdminPendingCard';
import { ReceiptViewerModal, ReceiptViewerData } from '../../components/admin/ReceiptViewerModal';

export const AdminFeesPage: React.FC = () => {
  const isMobile = useMobile();
  // Tabs
  const [activeTab, setActiveTab] = useState<'pending' | 'configs'>('pending');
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
  }>({});
  const [successNotif, setSuccessNotif] = useState<string | null>(null);

  // Data States
  const [pendingList, setPendingList] = useState<any[]>([]);
  const [classesList, setClassesList] = useState<ClassWithFeeConfig[]>([]);
  const [selectedBoardFilter, setSelectedBoardFilter] = useState<string>('all');
  const [classPrices, setClassPrices] = useState<Record<string, number | string>>({});

  // Config Form States
  const [instructions, setInstructions] = useState<string>('');
  const [whatsappNum, setWhatsappNum] = useState<string>('+92 3222314436');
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
    try {
      setLoading(true);
      setError(null);
      const errors: {
        pending?: { message: string; code?: string; details?: string };
        configs?: { message: string; code?: string; details?: string };
        classes?: { message: string; code?: string; details?: string };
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
        getSubjectPricingSettings(),
      ]);

      if (pendingRes.status === 'fulfilled') {
        setPendingList(pendingRes.value || []);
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
          setInstructions('Easypaisa:\nNumber: 03335292094\nName: Sadia Fatima\n\nJazzCash:\nNumber: 03058969050\nName: Haseena Bibi');
          setWhatsappNum('03222314436');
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
      }

      setQueryErrors(errors);

      const errKeys = Object.keys(errors) as (keyof typeof errors)[];
      if (errKeys.length > 0) {
        const detailStr = errKeys
          .map(k => `${k.toUpperCase()}: ${errors[k]?.message}${errors[k]?.code ? ` (Code: ${errors[k]?.code})` : ''}`)
          .join(' | ');
        setError(`Database Error: ${detailStr}`);
      }
    } catch (err: any) {
      console.error('[AdminFeesPage:loadData] Unexpected failure:', err);
      setError(err?.message || 'Unexpected failure occurred while loading fee data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Do not replace the last verified review list with an empty list on failure.
  useRealtimeTable({
    table: 'fee_statuses',
    debounceMs: 200,
    onAny: async () => {
      try{
        const fresh=await getPendingFeeStatuses();
        setPendingList(fresh);
        setQueryErrors(prev=>({...prev,pending:undefined}));
      }catch(err:any){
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
      await updateSubjectPricingSettings({per_subject_fee:perSubjectFee,auto_upgrade_threshold:autoUpgradeThreshold});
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

  // Filter list
  const filteredPending = pendingList.filter(item => 
    item.full_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    item.class_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (Array.isArray(item.subjects) && item.subjects.some((s: string) => s.toLowerCase().includes(searchTerm.toLowerCase())))
  );

  const filteredClasses = selectedBoardFilter === 'all'
    ? classesList
    : classesList.filter((c) => c.board_id === selectedBoardFilter);

  return (
    <AdminShell>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <SectionHeader
            title="Institutional Fee Management"
            description="Manage active student billing, per-class tuition rates across all boards (FBISE, Punjab, Sindh, KPK, Balochistan, Cambridge O/A Levels & IELTS), and WhatsApp verification."
          />
        </div>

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
              <RefreshCw size={13} />
              Retry Failed Queries
            </button>
          </div>
        )}

        {/* Tab Controls */}
        <div className={`flex border-b border-[#E5E5E5] pb-px ${isMobile ? 'flex-col gap-0' : 'items-center gap-1'}`}>
          <button
            onClick={() => setActiveTab('pending')}
            className={`flex items-center gap-2 transition-all duration-200 ${
              isMobile
                ? `px-4 py-3 text-xs font-bold border-b-2 w-full ${
                    activeTab === 'pending'
                      ? 'border-[#F4C430] text-[#111111] bg-amber-50/30'
                      : 'border-transparent text-[#737373]'
                  }`
                : `px-4 py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 ${
                    activeTab === 'pending'
                      ? 'border-[#F4C430] text-[#111111]'
                      : 'border-transparent text-[#737373] hover:text-[#262626]'
                  }`
            }`}
          >
            <Clock size={14} />
            <span>Pending Verification</span>
            {queryErrors.pending ? (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-200">Error</span>
            ) : (
              <span className="text-xs">({pendingList.length})</span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('configs')}
            className={`flex items-center gap-2 transition-all duration-200 ${
              isMobile
                ? `px-4 py-3 text-xs font-bold border-b-2 w-full ${
                    activeTab === 'configs'
                      ? 'border-[#F4C430] text-[#111111] bg-amber-50/30'
                      : 'border-transparent text-[#737373]'
                  }`
                : `px-4 py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 ${
                    activeTab === 'configs'
                      ? 'border-[#F4C430] text-[#111111]'
                      : 'border-transparent text-[#737373] hover:text-[#262626]'
                  }`
            }`}
          >
            <Settings size={14} />
            Fee Configuration & Rates
          </button>
        </div>

        {loading ? (
          <div className="card py-20 flex flex-col items-center justify-center gap-3 interactive">
            <div className="w-8 h-8 rounded-full border-2 border-[#E5E5E5] border-t-[#F4C430] animate-spin" />
            <span className="text-xs text-[#737373] font-medium">Loading fee modules...</span>
          </div>
        ) : (
          <div>
            {/* Tab 1: Pending Approvals */}
            {activeTab === 'pending' && (
              <div className="space-y-4">
                {/* Search Bar */}
                <div className="card bg-white border border-[#E5E5E5] p-4 interactive">
                  <div className="relative w-full sm:max-w-xs">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#A3A3A3]" />
                    <input
                      type="text"
                      placeholder="Search pending students by name..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="input pl-9 py-2 text-xs w-full bg-[#FAFAFA] border-[#F0F0F0]"
                    />
                  </div>
                </div>

                {/* Query Error State or List */}
                {queryErrors.pending ? (
                  <div className="bg-rose-50 border border-rose-200 rounded-2xl p-8 text-center space-y-4">
                    <div className="w-12 h-12 bg-rose-100 text-rose-600 rounded-full flex items-center justify-center mx-auto">
                      <AlertTriangle size={24} />
                    </div>
                    <div className="max-w-md mx-auto space-y-2">
                      <h3 className="text-sm font-black text-rose-900">Failed to Retrieve Fee Verification Records</h3>
                      <p className="text-xs font-medium text-rose-700">
                        {queryErrors.pending.message}
                      </p>
                      {(queryErrors.pending.code || queryErrors.pending.details) && (
                        <div className="text-[11px] font-mono text-rose-800 bg-white/80 p-3 rounded-xl text-left border border-rose-200 break-all space-y-1">
                          {queryErrors.pending.code && <div><span className="font-bold">Error Code:</span> {queryErrors.pending.code}</div>}
                          {queryErrors.pending.details && <div><span className="font-bold">Details:</span> {queryErrors.pending.details}</div>}
                        </div>
                      )}
                    </div>
                    <div>
                      <button
                        type="button"
                        onClick={() => loadData()}
                        className="inline-flex items-center gap-2 px-5 py-2.5 bg-rose-600 text-white rounded-xl text-xs font-bold hover:bg-rose-700 transition-all shadow-sm"
                      >
                        <RefreshCw size={14} />
                        Retry Verification Query
                      </button>
                    </div>
                  </div>
                ) : filteredPending.length === 0 ? (
                  <div className="card text-center py-16 interactive">
                    <ShieldCheck size={32} className="mx-auto text-emerald-500 mb-3" />
                    <h3 className="text-sm font-bold text-[#111111]">All caught up!</h3>
                    <p className="text-xs text-[#737373] mt-1">There are no student fee payments awaiting verification.</p>
                  </div>
                ) : isRedesignEnabled() ? (
                  <div className="grid grid-cols-1 gap-4">
                    {filteredPending.map((item) => (
                      <AdminPendingCard
                        key={JSON.stringify([item.student_id,item.review_snapshot,item.proof_url])}
                        item={item}
                        onApprove={async (sId, note) => {
                          if (note) handleAuditNoteChange(sId, note);
                          await handleApprovePayment(sId,note,item.review_snapshot);
                        }}
                        onReject={(id,reason)=>handleRejectPayment(id,reason,item.review_snapshot)}
                        onOpenReceiptViewer={(data) => setReceiptModalData(data)}
                        isApproving={approvingIds[item.student_id]}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-4">
                    {filteredPending.map((item) => (
                      <div key={item.student_id} className="bg-white rounded-2xl border border-[#E5E5E5] p-6 flex flex-col gap-4">
                        {/* Student Meta */}
                        <div className="space-y-2 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-extrabold text-[#111111]">{item.full_name}</span>
                            <span className="badge badge-gray text-[10px] whitespace-nowrap">{item.class_name}</span>
                            {item.plan_type === 'custom' && item.subjects && item.subjects.length > 0 ? (
                              <span className="px-2 py-0.5 rounded-md bg-purple-50 border border-purple-200 text-purple-800 text-[10px] font-bold whitespace-nowrap">
                                {item.subjects.length} Active {item.subjects.length === 1 ? 'Subject' : 'Subjects'}
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-blue-800 text-[10px] font-bold whitespace-nowrap">
                                All Subjects Package
                              </span>
                            )}
                            {item.original_amount && item.amount && item.original_amount > item.amount ? (
                              <div className="flex items-center gap-1.5 whitespace-nowrap">
                                <span className="text-xs line-through text-slate-400 font-bold">
                                  PKR {item.original_amount.toLocaleString()}
                                </span>
                                <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 border border-emerald-300 text-emerald-950 text-xs font-black">
                                  PKR {item.amount.toLocaleString()} / term
                                </span>
                              </div>
                            ) : item.amount && typeof item.amount === 'number' && item.amount > 0 ? (
                              <span className="px-2.5 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-900 text-xs font-black whitespace-nowrap">
                                PKR {item.amount.toLocaleString()} / term
                              </span>
                            ) : null}
                            {item.explanation_label && (
                              <span className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1 bg-emerald-50/70 border border-emerald-200 px-2 py-0.5 rounded-md">
                                <CheckCircle2 size={11} className="text-emerald-600" />
                                {item.explanation_label}
                              </span>
                            )}
                          </div>

                          {/* Active Enrolled Subjects Pills */}
                          {item.subjects && item.subjects.length > 0 && (
                            <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                              <span className="text-[10px] text-[#737373] font-bold uppercase tracking-wider mr-1">
                                Active Subjects:
                              </span>
                              {item.subjects.map((subj: string, sIdx: number) => (
                                <span
                                  key={sIdx}
                                  className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-[#FAFAFA] border border-[#E5E5E5] text-[#262626] whitespace-nowrap"
                                >
                                  {subj}
                                </span>
                              ))}
                            </div>
                          )}

                          {item.email && <p className="text-xs text-[#737373]">{item.email}</p>}

                          {item.submission_note && (
                            <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 text-xs text-amber-950 font-medium leading-relaxed mt-1">
                              <span className="font-bold text-amber-900">Proof Submission Details: </span>
                              {item.submission_note}
                            </div>
                          )}

                          <div className="flex items-center gap-1.5 text-[10px] text-[#A3A3A3] font-semibold mt-1">
                            <Clock size={11} />
                            <span>Submitted: {new Date(item.updated_at).toLocaleString()}</span>
                          </div>
                        </div>

                        {/* Audit Input & Verify Button */}
                        <div className={`flex gap-3 ${isMobile ? 'flex-col' : 'flex-row items-center'}`}>
                          <input
                            type="text"
                            placeholder="Optional audit log comment..."
                            value={auditNotes[item.student_id] || ''}
                            onChange={(e) => handleAuditNoteChange(item.student_id, e.target.value)}
                            className="input py-2 text-xs bg-[#FAFAFA] w-full"
                          />
                          <button
                            onClick={() => handleApprovePayment(item.student_id,undefined,item.review_snapshot)}
                            disabled={approvingIds[item.student_id]}
                            className={`btn btn-gold flex items-center justify-center gap-1.5 py-2 text-xs font-bold shrink-0 disabled:opacity-50 ${isMobile ? 'w-full px-4' : 'px-5'}`}
                          >
                            {approvingIds[item.student_id] ? (
                              <Loader2 size={14} className="animate-spin shrink-0" />
                            ) : (
                              <Check size={14} />
                            )}
                            Approve & Mark Paid
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Tab 2: Configurations */}
            {activeTab === 'configs' && (
              <div className="space-y-8 max-w-4xl mx-auto">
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
                                    Unset (PKR 0) — will insert row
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
                              <span className="text-[10px] font-black text-[#A3A3A3] uppercase">/term</span>

                              <button
                                type="button"
                                onClick={() => handleSaveSingleClassFee(cls.id)}
                                disabled={savingClassId === cls.id || savingClasses}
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
                        disabled={savingClasses}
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

                {/* Section 2: Per-Subject Pricing & Silent Auto-Upgrade Threshold */}
                <form onSubmit={handleSaveSubjectPricing} className="bg-white rounded-2xl border border-[#E5E5E5] p-6 space-y-6">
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

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                    {/* Per-Subject Fee */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="block text-xs font-bold text-[#262626]">
                          Per-Subject Tuition Fee (PKR)
                        </label>
                        <span className="text-[10px] text-[#737373] font-medium">Default: Rs. 1,000</span>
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
                        <span className="text-[10px] text-[#737373] font-medium">Default: 3 subjects</span>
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
                  </div>

                  {/* Pricing Matrix Preview */}
                  <div className="p-4 bg-[#F9F9F9] rounded-xl border border-[#E5E5E5] space-y-2">
                    <span className="text-xs font-bold text-[#111111] block">
                      Billing preview for current inputs
                    </span>
                    {Number.isInteger(autoUpgradeThreshold) && autoUpgradeThreshold >= 1 && autoUpgradeThreshold <= 10 && perSubjectFee >= 100 && perSubjectFee % 100 === 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        {Array.from({ length: autoUpgradeThreshold }, (_, i) => i + 1).map(count => (
                          <div key={count} className="p-2.5 bg-white rounded-lg border border-[#E5E5E5]">
                            <span className="text-[10px] text-[#737373] block">{count} {count === 1 ? 'Subject' : 'Subjects'}</span>
                            <span className="font-extrabold text-[#111111]">PKR {(perSubjectFee * count).toLocaleString()}</span>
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
                      disabled={savingSubjectPricing}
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
                        placeholder="+92 3058969050"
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
                        placeholder="Easypaisa:&#10;Number: 03335292094&#10;Name: Sadia Fatima"
                      />
                    </div>
                  </div>

                  <div className="pt-4 border-t border-[#F5F5F5] flex justify-end">
                    <button
                      type="submit"
                      disabled={saving}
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
          data={receiptModalData}
          onClose={() => setReceiptModalData(null)}
        />
      </div>
    </AdminShell>
  );
};

export default AdminFeesPage;
