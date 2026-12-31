import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { CreditCard, AlertCircle, CheckCircle2, Clock, Share2, ArrowRight, Check, GraduationCap, UploadCloud, FileText, Loader2, ChevronDown, ChevronUp, Copy, MessageSquare, ChevronRight } from 'lucide-react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import StudentShell from '../../components/student/StudentShell';
import { displayRupees, feeEventDate, formatFeeDate } from '../../components/common/feeWorkspaceModel';
import '../../components/common/fee-workspace.css';
import { useAuth } from '../../features/auth/AuthContext';
import { supabase } from '../../lib/supabase';
import { isPrivateReceiptUrlForStudent, receiptMimes } from '../../lib/privateReceipt';
import {
  getFeeStatus,
  updateFeeStatus,
  getFeeAuditLogs,
  getEnrollmentsForStudent,
  resolveGradeFeeConfig,
} from '../../lib/db';
import { getBoardDef, formatGradeDisplay, BoardId } from '../../lib/taxonomy';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';
import { getAcademicConfig } from '../../lib/academicConfig';
import { toast } from 'sonner';
import { FINAL_SALE_DISCLOSURE } from '../../config/policies';
import { canSubmitTuitionProof, checkoutWhatsAppNumber, needsReplacementProof } from '../../lib/checkoutPresentation';

export const StudentCheckoutPage: React.FC = () => {
  const {profile}=useAuth();
  return <StudentCheckoutContent key={profile?.id||'signed-out'}/>;
};
const StudentCheckoutContent:React.FC=()=>{
  const {profile}=useAuth();
  const navigate=useNavigate();
  const requestGeneration=useRef(0);
  const config = useMemo(() => getAcademicConfig(), []);

  // ─── States ───
  const [loading, setLoading] = useState(true);
  const [feeConfig, setFeeConfig] = useState<any | null>(null);
  const [feeStatus, setFeeStatus] = useState<any | null>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [historyUnavailable,setHistoryUnavailable]=useState(false);
  const [studentBoardId, setStudentBoardId] = useState<BoardId>(
    (profile?.board_id as any) || 'fbise'
  );
  const [studentGrade, setStudentGrade] = useState<string>(String(profile?.class?.grade||''));
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Copy feedback states
  const [copiedAll, setCopiedAll] = useState(false);

  // Stepper proof state
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);
  const receiptSelection=useRef(0);
  const [preparingReceipt,setPreparingReceipt]=useState(false);
  useEffect(()=>()=>{receiptSelection.current++;},[]);
  useEffect(()=>{
    if(!receiptFile?.type.startsWith('image/')){setReceiptPreview(null);return;}
    const preview=URL.createObjectURL(receiptFile);setReceiptPreview(preview);
    return()=>URL.revokeObjectURL(preview);
  },[receiptFile]);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  // Activity accordion toggle
  const [activityOpen, setActivityOpen] = useState(true);

  // Fetch full tuition and authorization details
  const fetchFeeDetails = useCallback(async () => {
    if (!profile || String(profile.role || '').trim().toLowerCase() !== 'student') return;
    const request=++requestGeneration.current;
    try {
      setLoading(true);
      setFeeConfig(null);
      setError(null);

      let enrolls: any[] = [];
      try {
        enrolls = await getEnrollmentsForStudent(profile.id);
      } catch (e) {
        console.warn('Could not fetch student enrollments on checkout:', e);
      }

      if(request!==requestGeneration.current)return;
      let grade = String(profile.class?.grade||'');
      let boardId: BoardId = (profile.board_id as any) || (profile.class?.board_id as any) || ('' as BoardId);

      if (enrolls && enrolls.length > 0) {
        const offering = enrolls[0].offering;
        if (offering && (offering.class?.grade || offering.grade)) {
          grade = offering.class?.grade || offering.grade;
        }
        if (offering?.class?.board_id || offering?.board_id || offering?.board) {
          boardId = offering.class?.board_id || offering.board_id || offering.board;
        }
      }

      let classId = profile.class_id;
      if (!classId && enrolls && enrolls.length > 0) {
        const offering = enrolls[0].offering;
        if (offering?.class_id) classId = offering.class_id;
        else if (offering?.class?.id) classId = offering.class.id;
      }

      if(!grade||!boardId||getBoardDef(boardId).id!==boardId)throw new Error('Your enrolled class could not be verified. Contact administration before transferring tuition.');
      setStudentBoardId(boardId);
      setStudentGrade(grade);

      const resolvedCfg = await resolveGradeFeeConfig(grade, classId, boardId, profile.stream||undefined, profile.id);
      const status = await getFeeStatus(profile.id);
      const history=await getFeeAuditLogs(profile.id,true).then(logs=>({ok:true,logs}),()=>({ok:false,logs:[]}));
      if(request!==requestGeneration.current)return;
      setFeeConfig(resolvedCfg);
      setFeeStatus(status||{status:'unpaid',missingRecord:true});
      setHistoryUnavailable(!history.ok);
      if(history.ok)setAuditLogs(history.logs);
    } catch (err: any) {
      if(request!==requestGeneration.current)return;
      setFeeStatus(null);
      setFeeConfig(null);
      console.error('fetchFeeDetails error:', err);
      setError(`Could not retrieve fee information: ${err?.message || 'Please try again.'}`);
    } finally {
      if(request===requestGeneration.current)setLoading(false);
    }
  }, [profile]);

  useEffect(() => {
    fetchFeeDetails();
    return()=>{requestGeneration.current++;};
  }, [fetchFeeDetails]);

  // Realtime updates
  useRealtimeTable({
    table: 'fee_statuses',
    filter:profile?.id?`student_id=eq.${profile.id}`:undefined,
    debounceMs:500,
    onInsert: fetchFeeDetails,
    onUpdate: fetchFeeDetails,
    onDelete: fetchFeeDetails,
  });

  useRealtimeTable({table:'fee_configs',onAny:fetchFeeDetails,debounceMs:200});

  // Compress image if larger than 1MB
  const compressReceiptImage = async (file: File): Promise<File> => {
    if (!file.type.startsWith('image/')) return file;
    if (file.size < 1024 * 1024) return file;
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const MAX_DIM = 1920;
          let width = img.width;
          let height = img.height;
          if (width > MAX_DIM || height > MAX_DIM) {
            if (width > height) {
              height = Math.round((height * MAX_DIM) / width);
              width = MAX_DIM;
            } else {
              width = Math.round((width * MAX_DIM) / height);
              height = MAX_DIM;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(file);
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                resolve(file);
                return;
              }
              const compressed = new File([blob], file.name.replace(/\.[^/.]+$/, '.jpg'), {
                type: 'image/jpeg',
                lastModified: Date.now(),
              });
              resolve(compressed);
            },
            'image/jpeg',
            0.85
          );
        };
        img.onerror = () => resolve(file);
        img.src = e.target?.result as string;
      };
      reader.onerror = () => resolve(file);
      reader.readAsDataURL(file);
    });
  };

  // Upload receipt with progress tracking
  const uploadReceiptWithProgress = async (file: File, studentId: string): Promise<{ url: string; filename: string; file_type: string; uploaded_at: string }> => {
    const {data:{session},error:sessionError}=await supabase.auth.getSession();
    if(sessionError||!session?.access_token||session.user.id!==studentId)throw new Error('Sign in to your student account again before uploading.');
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/fees/receipt/upload');
      xhr.setRequestHeader('Authorization','Bearer '+session.access_token);
      xhr.setRequestHeader('Content-Type',file.type);
      xhr.setRequestHeader('X-Receipt-Filename',encodeURIComponent(file.name));
      xhr.timeout = 45000;

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) {
          const pct = Math.round((ev.loaded / ev.total) * 100);
          setUploadProgress(pct);
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const data = JSON.parse(xhr.responseText);
            if(data.success!==true||!isPrivateReceiptUrlForStudent(data.url,studentId)||!receiptMimes.includes(data.file_type)||typeof data.filename!=='string'||!data.filename||!Number.isFinite(Date.parse(data.uploaded_at)))throw new Error('Receipt upload was not confirmed');
            resolve({
              url: data.url,
              filename:data.filename,
              file_type:data.file_type,
              uploaded_at:data.uploaded_at,
            });
          } catch {
            reject(new Error('Invalid response from server.'));
          }
        } else {
          let msg = 'Failed to upload receipt.';
          try {
            const parsed = JSON.parse(xhr.responseText);
            if (parsed.error) msg = parsed.error;
          } catch {}
          reject(new Error(msg));
        }
      };

      xhr.onerror = () => reject(new Error('Network error during receipt upload.'));
      xhr.ontimeout = () => reject(new Error('Upload timed out after 45 seconds.'));
      xhr.send(file);
    });
  };

  // Handle Receipt File Selection
  const handleReceiptFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file=e.target.files?.[0];
    if(!file)return;
    e.target.value='';
    const selection=++receiptSelection.current;
    setReceiptFile(null);setReceiptPreview(null);setPreparingReceipt(false);
    const allowed=['image/png','image/jpeg','image/jpg','image/webp','application/pdf'];
    if(!allowed.includes(file.type.toLowerCase())){
      toast.error('Unsupported file format. Please upload PNG, JPG, WEBP or PDF.');
      return;
    }
    if(!file.size||file.size>5*1024*1024){
      toast.error('Receipt must be between 1 byte and 5 MB.');
      return;
    }
    setPreparingReceipt(true);
    try{
      const processed=file.type.startsWith('image/')?await compressReceiptImage(file):file;
      if(receiptSelection.current===selection)setReceiptFile(processed);
    }catch{
      if(receiptSelection.current===selection)setReceiptFile(file);
    }finally{
      if(receiptSelection.current===selection)setPreparingReceipt(false);
    }
  };

  // Copy only the verified server-side payment details, never cached fallbacks.
  const handleCopyAllDetails=async()=>{
    if(!feeConfig?.paymentDetailsVerified)return;
    try{
      await navigator.clipboard.writeText(feeConfig.payment_instructions+`\n\nTuition Dues: PKR ${(feeConfig.amount||0).toLocaleString()} /${config.billingLabel}\nKeep your receipt.`);
      setCopiedAll(true);toast.success('Verified payment details copied.');
      setTimeout(()=>setCopiedAll(false),2000);
    }catch{toast.error('Could not copy payment details.');}
  };

  // Submit Proof Action
  const handleMarkAsSent = async () => {
    if (!feeStatus || !canSubmitTuitionProof(feeStatus.status) || updating || uploadingReceipt || preparingReceipt) return;
    if (!profile) return;
    try {
      setUpdating(true);
      setError(null);

      if (!receiptFile && needsReplacementProof(feeStatus)) {
        throw new Error('A fresh receipt is required to replace previous proof. If upload is unavailable, send it to the verification desk and ask administration to verify it; the previous receipt has been preserved.');
      }
      let uploadedReceiptData: { url: string; filename: string; file_type: string; uploaded_at: string } | null = null;
      if (receiptFile) {
        setUploadingReceipt(true);
        setUploadProgress(10);
        try {
          uploadedReceiptData = await uploadReceiptWithProgress(receiptFile, profile.id);
          if (needsReplacementProof(feeStatus) && uploadedReceiptData.url === feeStatus.proof_url) {
            throw new Error('Replacement proof was not confirmed. Previous receipt remains unchanged.');
          }
          setUploadProgress(100);
        } catch (uploadErr: any) {
          console.warn('[Checkout] In-app receipt upload warning:', uploadErr);
          toast.error(uploadErr?.message || 'Failed to upload receipt. Please check connection.');
          setUploadingReceipt(false);
          setUpdating(false);
          return;
        } finally {
          setUploadingReceipt(false);
        }
      }

      const boardDef = getBoardDef(studentBoardId);
      const activeSubs = (feeConfig?.subjects && feeConfig.subjects.length > 0) ? feeConfig.subjects : (profile.subjects || []);
      const isCustom = (feeConfig?.plan_type === 'custom' || studentBoardId === 'alevel' || studentBoardId === 'olevel') && activeSubs.length > 0;
      const subSummary = isCustom
        ? ` (${activeSubs.length} subjects)`
        : ' (All Subjects Package)';
      const planName = studentBoardId === 'ielts'
        ? 'IELTS Complete Preparation Program'
        : `${boardDef.name} ${formatGradeDisplay(studentGrade, studentBoardId)}${subSummary}`;

      const receiptNote = uploadedReceiptData ? ` Receipt URL: ${uploadedReceiptData.url}` : '';
      const note = `Student submitted payment proof for PKR ${(feeConfig?.amount || 0).toLocaleString()} for ${planName}.${receiptNote}`;

      await updateFeeStatus(profile.id, 'pending', note, uploadedReceiptData ? {
        proof_url: uploadedReceiptData.url,
        proof_filename: uploadedReceiptData.filename,
        proof_file_type: uploadedReceiptData.file_type,
        proof_uploaded_at: uploadedReceiptData.uploaded_at,
        rejection_reason: null,
      } : undefined);

      setReceiptFile(null);
      setReceiptPreview(null);
      toast.success('Proof submission recorded for verification.');
      await fetchFeeDetails();
    } catch (err: any) {
      setError(err?.message || 'Failed to submit proof. Please try again.');
      toast.error(err?.message || 'Failed to submit proof.');
    } finally {
      setUpdating(false);
    }
  };

  // Move to proof entry without downgrading an approved account or erasing history.
  const handleResubmitProof = () => {
    if (!canSubmitTuitionProof(feeStatus?.status)) return;
    document.getElementById('tuition-proof-entry')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  // Build WhatsApp Message Link
  const buildWhatsAppLink = () => {
    if(!feeConfig?.paymentDetailsVerified)return null;
    const cleanPhone = checkoutWhatsAppNumber(feeConfig?.whatsapp_number);
    if (!cleanPhone) return null;
    const boardDef = getBoardDef(studentBoardId);
    const activeSubs = (feeConfig?.subjects && feeConfig.subjects.length > 0) ? feeConfig.subjects : (profile?.subjects || []);
    const isCustom = (feeConfig?.plan_type === 'custom' || studentBoardId === 'alevel' || studentBoardId === 'olevel') && activeSubs.length > 0;
    const subSummary = isCustom
      ? ` (${activeSubs.length} subjects: ${activeSubs.join(', ')})`
      : ' (All Subjects Package)';
    const className = studentBoardId === 'ielts'
      ? 'IELTS Complete Preparation Program'
      : `${boardDef.name} (${formatGradeDisplay(studentGrade, studentBoardId)})${subSummary}`;

    const message = `Hello, I am ${profile?.full_name || 'Student'}. I have sent the payment proof for my tuition fee (PKR ${(feeConfig?.amount || 0).toLocaleString()} /${config.billingLabel}) for ${className}. Please verify and authorize my account.`;
    return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
  };

  // Deduplicate consecutive identical audit logs in display only
  const deduplicatedLogs = useMemo(() => {
    if (!auditLogs || auditLogs.length === 0) return [];
    const result: any[] = [];
    for (let i = 0; i < auditLogs.length; i++) {
      const current = auditLogs[i];
      const prev = result[result.length - 1];
      if (prev && prev.status_to === current.status_to && prev.status_from === current.status_from) {
        continue;
      }
      result.push(current);
    }
    return result;
  }, [auditLogs]);

  const currentRole = String(profile?.role || '').trim().toLowerCase();
  if (profile && currentRole !== 'student') {
    return <Navigate to={currentRole === 'admin' ? '/admin' : '/teacher'} replace />;
  }

  const currentStatus = feeStatus?.status;
  const maySubmit = canSubmitTuitionProof(currentStatus);
  const whatsappLink = buildWhatsAppLink();

  const boardLabel=getBoardDef(studentBoardId).name;
  const gradeLabel=studentGrade?formatGradeDisplay(studentGrade,studentBoardId):'Not available';
  const amount=displayRupees(feeConfig?.amount);
  const statusLabel=feeStatus?.missingRecord?'Not recorded':currentStatus==='paid'?'Verified':currentStatus==='pending'?'Under review':currentStatus==='rejected'?'Rejected':currentStatus==='unpaid'?'Due':'Not available';
  const rejected=currentStatus==='rejected'||(currentStatus==='unpaid'&&Boolean(feeStatus?.rejection_reason));
  const paid=currentStatus==='paid';
  return (
    <StudentShell>
      <div className="sch-fee-workspace space-y-5">
        <header className="sch-fee-heading">
          <div><p>ACADEMIC ACCOUNT</p><h1>Tuition &amp; fees</h1><span>{loading?'Loading your plan…':gradeLabel+' · '+config.billingLabel+' · Session '+config.sessionLabel}</span></div>
          <Link to="/policies/fees">Fee policy <ChevronRight size={16}/></Link>
        </header>
        {error&&<div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 flex gap-2 items-start"><AlertCircle size={17} className="shrink-0"/><span>{error}</span></div>}
        {loading?<div className="sch-fee-panel py-16 text-center text-sm text-slate-500" aria-busy="true"><Loader2 className="animate-spin mx-auto mb-3" size={28}/> Loading your tuition details…</div>:!feeStatus||!feeConfig?(
          <div role="alert" className="sch-fee-panel space-y-3"><h2>Tuition information unavailable</h2><p className="sch-fee-caption">Please verify your account details before transferring payment.</p><button type="button" className="min-h-[44px] font-bold underline" onClick={()=>void fetchFeeDetails()}>Retry details</button><Link className="block text-sm font-bold" to="/student/chat">Contact administration</Link><Link className="block text-sm font-bold" to="/student/store">Browse booklets</Link></div>
        ):(
          <div className="sch-fee-columns">
            <main className="sch-fee-primary">
              <section className="sch-fee-panel space-y-4">
                <div className="flex items-start justify-between flex-wrap gap-2">
                  <div><h2>Current tuition</h2><p className="sch-fee-amount">{amount}</p><p className="sch-fee-caption">{config.billingLabel} · {paid||currentStatus==='pending'?'Current plan rate':feeStatus?.missingRecord?'No payment record yet':feeConfig.paymentDetailsVerified?'Check the verified transfer details before paying':'Plan rate, payment details not verified'}</p></div>
                  <span className="sch-fee-state" data-state={currentStatus}>{paid?<CheckCircle2 size={15}/>:currentStatus==='pending'?<Clock size={15}/>:<CreditCard size={15}/>} {statusLabel}</span>
                </div>
                {paid?<div className="space-y-3"><p className="sch-fee-caption">Your tuition status is verified. Your classroom access follows your existing enrollment and access settings.</p><button type="button" onClick={()=>navigate('/student')} className="sch-fee-gold w-full flex justify-center items-center gap-2 min-h-[44px] rounded-xl"><GraduationCap size={17}/> Enter Classroom Dashboard <ArrowRight size={15}/></button></div>:currentStatus==='pending'?<div className="space-y-3"><p className="sch-fee-caption">Your payment proof is awaiting administrative review. Do not pay again unless the verification desk instructs you to.</p>{whatsappLink&&<a href={whatsappLink} target="_blank" rel="noreferrer" className="font-bold text-sm flex items-center gap-2 min-h-[44px]"><MessageSquare size={17}/> Message verification desk</a>}</div>:maySubmit?<p className="sch-fee-caption">Use the academy's verified details and submit your receipt for review. Access is managed by the existing verification system.</p>:<p className="sch-fee-caption">Contact administration about your current payment status before transferring funds.</p>}
                {rejected&&<div className="rounded-xl bg-rose-50 text-rose-900 p-3 text-sm space-y-2"><strong>Payment verification unsuccessful</strong><p>{feeStatus.rejection_reason||'Contact the verification desk for the reason.'}</p><button type="button" disabled={updating} onClick={handleResubmitProof} className="font-bold min-h-[44px] underline">Update proof</button></div>}
                {maySubmit&&!feeConfig?.paymentDetailsVerified&&<div role="alert" className="rounded-xl p-3 border border-amber-300 bg-amber-50 text-sm text-amber-900">{feeConfig?.paymentDetailsMessage||'Payment details are not verified. Please contact administration before transferring.'} If already paid, you can still submit proof below.</div>}
                {maySubmit&&<div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 space-y-1">
                  <strong>Final sale · zero voluntary refunds</strong>
                  <p>{FINAL_SALE_DISCLOSURE} Read our <Link to="/refund" className="font-bold underline">Refund &amp; Cancellation Policy</Link> before transferring.</p>
                </div>}
                {maySubmit&&feeConfig?.paymentDetailsVerified&&<div className="space-y-3 border-t border-slate-100 pt-4">
                  <div className="flex items-center justify-between flex-wrap gap-2"><h3 className="font-extrabold text-sm flex items-center gap-2"><CreditCard size={17}/> Verified payment accounts</h3><button type="button" onClick={handleCopyAllDetails} className="min-h-[44px] text-xs flex items-center gap-2 font-bold">{copiedAll?<Check size={15}/>:<Copy size={15}/>} {copiedAll?'Copied':'Copy transfer details'}</button></div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm font-medium whitespace-pre-wrap break-words">{feeConfig.payment_instructions}</div>
                </div>}
                {maySubmit && <div id="tuition-proof-entry" className="space-y-3 border-t border-slate-100 pt-4">
                  <h3 className="font-extrabold text-base">Payment proof</h3><p className="sch-fee-caption">Attach a receipt if you have one, or use the verified desk if you already sent proof separately. An upload does not approve payment automatically.</p>
                  <label className="block border border-dashed border-slate-300 rounded-xl p-4 text-center bg-slate-50 cursor-pointer focus-within:ring-2 focus-within:ring-amber-400">
                    <input type="file" accept="image/*,application/pdf" onChange={handleReceiptFileChange} disabled={updating||uploadingReceipt} className="sr-only"/>
                    <UploadCloud size={24} className="mx-auto mb-2 text-[#92701c]"/><span className="block text-sm font-bold break-words">{preparingReceipt?'Preparing receipt…':receiptFile?receiptFile.name:'Choose payment receipt'}</span><span className="text-xs text-slate-500">PNG, JPG, WEBP or PDF · Max 5 MB</span>
                  </label>
                  {uploadingReceipt&&<div className="space-y-1 text-xs"><span>Uploading receipt… {uploadProgress}%</span><div className="h-2 rounded-full bg-slate-200"><div className="h-full rounded-full bg-[#f4c430] transition-all duration-300" style={{width:uploadProgress+'%'}}/></div></div>}
                  {receiptFile&&<div className="rounded-xl border border-slate-200 p-3 space-y-2">
                    {receiptPreview?<img src={receiptPreview} alt="Receipt preview" className="max-h-48 mx-auto object-contain rounded-lg"/>:<p className="flex gap-2 items-center text-xs break-all"><FileText size={19}/>{receiptFile.name}</p>}
                    <button type="button" disabled={updating||uploadingReceipt} className="min-h-[44px] font-bold text-xs text-rose-700" onClick={()=>{receiptSelection.current++;setReceiptFile(null);setReceiptPreview(null);setPreparingReceipt(false);}}>Remove file</button>
                  </div>}
                  {needsReplacementProof(feeStatus)&&<p className="text-xs text-amber-800">Previous proof is preserved. Submit a fresh receipt or contact the verification desk for assistance.</p>}
                  {whatsappLink?<a href={whatsappLink} target="_blank" rel="noreferrer" className="text-xs font-bold text-emerald-700 min-h-[44px] flex items-center gap-2"><Share2 size={15}/> Send proof to the verification desk on WhatsApp</a>:<p className="text-xs text-slate-500">Verification desk contact unavailable. Contact administration through Scholario.</p>}
                  <button type="button" disabled={currentStatus==='paid'||currentStatus==='pending'||updating||uploadingReceipt||preparingReceipt} onClick={handleMarkAsSent} className="sch-fee-gold rounded-xl w-full min-h-[46px] flex items-center justify-center gap-2">
                    {updating||uploadingReceipt?<><Loader2 size={16} className="animate-spin"/> Submitting proof…</>:<> {receiptFile?'Submit payment proof':"I've sent my proof"} <ArrowRight size={16}/></>}
                  </button>
                  <p className="text-xs text-slate-500">Read the <Link to="/policies/fees" className="font-bold underline">fee policy</Link> and <Link to="/refund" className="font-bold underline">refund policy</Link>.</p>
                </div>}
              </section>
              <section className="sch-fee-panel">
                <button type="button" onClick={()=>setActivityOpen(!activityOpen)} aria-expanded={activityOpen} className="w-full min-h-[44px] flex justify-between items-center text-left font-extrabold text-base">Payment activity {activityOpen?<ChevronUp size={18}/>:<ChevronDown size={18}/>}</button>
                {activityOpen&&<div className="sch-fee-activity">
                  {historyUnavailable?<div role="alert" className="sch-fee-caption">Payment activity could not be verified. <button onClick={()=>void fetchFeeDetails()} className="font-bold underline min-h-[44px]">Try again</button></div>:deduplicatedLogs.length===0?<p className="sch-fee-caption">No payment activity recorded yet.</p>:deduplicatedLogs.map((log,index)=>{
                    const date=feeEventDate(log);
                    return <article key={log.id||index} className="sch-fee-activity-item"><FileText size={19}/><div><strong className="capitalize">{log.status_to||'Status update'}</strong>{log.notes&&<p>{log.notes}</p>}</div><time>{formatFeeDate(date,true)}</time></article>;
                  })}
                </div>}
              </section>
            </main>
            <aside className="sch-fee-secondary">
              <section className="sch-fee-panel"><h2>Tuition summary</h2><dl>
                <div className="sch-fee-pair"><dt>Board</dt><dd>{boardLabel}</dd></div>
                <div className="sch-fee-pair"><dt>Class</dt><dd>{gradeLabel}</dd></div>
                <div className="sch-fee-pair"><dt>Session</dt><dd>{config.sessionLabel}</dd></div>
                <div className="sch-fee-pair"><dt>Billing</dt><dd>{config.billingLabel}</dd></div>
                <div className="sch-fee-pair"><dt>Plan rate</dt><dd>{amount}</dd></div>
                <div className="sch-fee-pair"><dt>Status</dt><dd>{statusLabel}</dd></div></dl>
                {feeConfig.subjects?.length>0&&<div className="border-t border-slate-100 pt-3 mt-3"><p className="text-xs font-bold mb-2">Included subjects ({feeConfig.subjects.length})</p><div className="flex flex-wrap gap-1.5">{feeConfig.subjects.map((sub:string,i:number)=><span key={i} className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold">{sub}</span>)}</div></div>}
              </section>
              <section className="sch-fee-panel sch-fee-support"><h2>Support</h2>
                {whatsappLink&&!paid&&<a href={whatsappLink} target="_blank" rel="noreferrer"><Clock size={20}/><span><strong>Payment status</strong><small>Contact verification desk</small></span><ChevronRight size={17}/></a>}
                <Link to="/student/chat"><MessageSquare size={20}/><span><strong>Contact admin</strong><small>Resolve a payment issue</small></span><ChevronRight size={17}/></Link>
                <Link to="/student/store"><FileText size={20}/><span><strong>Browse booklets</strong><small>Buy individual PDFs without paying tuition</small></span><ChevronRight size={17}/></Link>
              </section>
            </aside>
          </div>
        )}
      </div>
    </StudentShell>
  );
};
export default StudentCheckoutPage;
