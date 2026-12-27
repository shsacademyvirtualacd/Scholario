import React,{useState,useEffect,useRef} from 'react';
import {createPortal} from 'react-dom';
import {ZoomIn,ZoomOut,Download,FileText,Loader2,AlertCircle} from 'lucide-react';
import PdfViewer from '../ui/PdfViewer';
import {useModalScrollLock} from '../../hooks/useModalScrollLock';
import {useEscapeToClose} from '../common/PortalModal';
import {supabase} from '../../lib/supabase';
import {isPrivateReceiptUrlForStudent,receiptMimes} from '../../lib/privateReceipt';
import {useAuth} from '../../features/auth/AuthContext';

export interface ReceiptViewerData{
  url:string;
  studentId:string;
  studentName:string;
  filename?:string;
  fileType?:string;
  uploadedAt?:string;
}
interface Props{data:ReceiptViewerData|null;onClose:()=>void;}
export const ReceiptViewerModal:React.FC<Props>=({data,onClose})=>{
  const {profile}=useAuth();
  if(!data||profile?.role!=='admin')return null;
  return <PrivateReceiptViewer key={JSON.stringify([profile.id,data.studentId,data.url])} data={data} adminId={profile.id} onClose={onClose}/>;
};

const PrivateReceiptViewer:React.FC<{data:ReceiptViewerData;adminId:string;onClose:()=>void}>=({data,adminId,onClose})=>{
  const [state,setState]=useState<{url:string;mime:string}|null>(null);
  const [error,setError]=useState('');
  const [scale,setScale]=useState(1);
  const [position,setPosition]=useState({x:0,y:0});
  const [dragging,setDragging]=useState(false);
  const start=useRef({x:0,y:0});
  useModalScrollLock(true);useEscapeToClose(true,onClose);
  useEffect(()=>{
    const controller=new AbortController();
    let objectUrl='';
    const load=async()=>{
      try{
        if(!isPrivateReceiptUrlForStudent(data.url,data.studentId))throw new Error('Receipt reference does not match this student.');
        const {data:{session},error:sessionError}=await supabase.auth.getSession();
        if(sessionError||!session?.access_token||session.user.id!==adminId)throw new Error('Sign in to your admin account again.');
        if(controller.signal.aborted)return;
        const response=await fetch(data.url,{headers:{Authorization:'Bearer '+session.access_token},signal:controller.signal,cache:'no-store',redirect:'error',credentials:'same-origin'});
        if(!response.ok)throw new Error(response.status===404?'This receipt is unavailable or has changed. Review the latest payment record.':'Private receipt could not be retrieved.');
        const mime=(response.headers.get('Content-Type')||'').split(';')[0];
        if(!receiptMimes.includes(mime))throw new Error('Unexpected receipt document format.');
        const file=await response.blob();
        if(!file.size||file.size>5*1024*1024)throw new Error('Unexpected receipt document size.');
        if(controller.signal.aborted)return;
        objectUrl=URL.createObjectURL(file);
        setState({url:objectUrl,mime});
      }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Private receipt could not be retrieved.');}
    };
    void load();
    return()=>{controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[data.url,data.studentId,adminId]);
  if(typeof document==='undefined')return null;
  const isPdf=state?.mime==='application/pdf';
  const clamp=(s:number)=>Math.min(4,Math.max(0.5,s));
  return createPortal(<div role="dialog" aria-modal="true" aria-labelledby="receipt-viewer-title"
    className="fixed inset-0 z-[1000] flex flex-col bg-[#15161a] text-white animate-in fade-in duration-300">
    <div className="flex items-center justify-between p-4 gap-3 border-b border-white/10 shrink-0">
      <div className="flex items-center gap-2 min-w-0">
        <div className="w-9 h-9 rounded-xl bg-[#F4C430]/15 text-[#F4C430] grid place-items-center shrink-0"><FileText size={18}/></div>
        <div className="min-w-0"><h2 id="receipt-viewer-title" className="text-sm font-bold truncate">Payment proof · {data.studentName}</h2>
          <p className="text-xs text-white/60 truncate">{data.filename||'Receipt'}</p></div>
      </div>
      <button type="button" onClick={onClose} className="min-h-[44px] px-4 rounded-xl bg-white/10 font-bold text-sm shrink-0">Close</button>
    </div>
    {state&&<div className="p-2 px-4 flex flex-wrap items-center justify-end gap-2 border-b border-white/10">
      {!isPdf&&<><button type="button" onClick={()=>setScale(s=>clamp(s-.25))} aria-label="Zoom out" className="p-3 rounded-lg bg-white/10"><ZoomOut size={16}/></button>
        <span className="text-sm min-w-12 text-center">{Math.round(scale*100)}%</span>
        <button type="button" onClick={()=>setScale(s=>clamp(s+.25))} aria-label="Zoom in" className="p-3 rounded-lg bg-white/10"><ZoomIn size={16}/></button>
        <button type="button" onClick={()=>{setScale(1);setPosition({x:0,y:0});}} className="px-3 min-h-[44px] text-xs rounded-lg bg-white/10">Fit image</button></>}
      <a href={state.url} download={data.filename||'receipt'} className="min-h-[44px] flex items-center gap-2 px-3 rounded-xl bg-[#F4C430] text-black font-bold text-xs"><Download size={15}/> Download</a>
    </div>}
    <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center p-4"
      onMouseDown={e=>{if(scale>1&&!isPdf){setDragging(true);start.current={x:e.clientX-position.x,y:e.clientY-position.y};}}}
      onMouseMove={e=>{if(dragging)setPosition({x:e.clientX-start.current.x,y:e.clientY-start.current.y});}}
      onMouseUp={()=>setDragging(false)} onMouseLeave={()=>setDragging(false)}>
      {error?<div role="alert" className="max-w-md text-center space-y-3"><AlertCircle size={30} className="mx-auto text-amber-300"/>
        <h3 className="font-bold">Receipt unavailable</h3><p className="text-white/70 text-sm">{error}</p><p className="text-xs text-white/60">The payment record has not been changed.</p></div>:
        !state?<div role="status" className="text-white/70 text-sm flex items-center gap-3"><Loader2 className="animate-spin" size={20}/> Loading private receipt…</div>:
        isPdf?<div className="w-full h-full max-w-5xl rounded-xl overflow-hidden"><PdfViewer fileUrl={state.url} downloadFileName={data.filename||'receipt.pdf'} title="Payment Receipt"/></div>:
        <div style={{transform:'translate('+position.x+'px,'+position.y+'px) scale('+scale+')',transition:dragging?'none':'transform 220ms ease-out'}}>
          <img src={state.url} alt="Authenticated payment receipt" draggable={false} className="max-w-[92vw] max-h-[74dvh] object-contain rounded-lg"/>
        </div>}
    </div>
  </div>,document.body);
};
