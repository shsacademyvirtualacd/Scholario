import { useCallback,useEffect,useState } from 'react';
import { useAuth } from '../../features/auth/AuthContext';

type Application={id:string;full_name:string;email:string;grade:string;stream_key:string;motivation:string;status:string};
type Status='pending'|'approved'|'declined';
const endpoint='/api/admin/scholarship-intake';
export default function ScholarshipPublicQueue(){
  const {session}=useAuth();
  const token=session?.access_token;
  const [status,setStatus]=useState<Status>('pending');
  const [offset,setOffset]=useState(0);
  const [result,setResult]=useState<{applications:Application[];count:number}>();
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const call=useCallback(async(path:string,body?:{id:string;decision:Status},signal?:AbortSignal)=>{
    const res=await fetch(endpoint+path,{signal,method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
    const data=await res.json();
    if(!res.ok) throw new Error(data.error || 'Scholarship request failed.');
    return data;
  },[token]);
  const refresh=useCallback(async(signal?:AbortSignal)=>{
    setResult(await call('?status='+status+'&offset='+offset,undefined,signal));
  },[call,status,offset]);
  useEffect(()=>{
    if(!token) return;
    const c=new AbortController();
    void refresh(c.signal).catch(e=>{if(!c.signal.aborted) setNotice(e.message);});
    return ()=>c.abort();
  },[token,refresh]);
  async function decide(id:string,decision:Status,isResend=false){
    if(!isResend && !window.confirm(decision==='approved'?
      'Approve this applicant, create their student login if needed, and send the password-setup instructions? No paid access is granted.':
      'Decline this applicant and email them your decision?')) return;
    setBusy(true);setNotice('');
    try{
      const data=await call('',{id,decision});
      setNotice((isResend?'Email request retried.':decision==='approved'?'Applicant approved.':'Application declined.')+
        (data.emailAccepted ? ' Applicant email accepted for delivery.' : ' Applicant email failed. Retry from the matching tab.')+
        (data.adminEmailAccepted?'':' Admin email could not be sent.'));
      await refresh();
    }catch(e){setNotice(e instanceof Error?e.message:'Try again.');}
    finally{setBusy(false);}
  }
  return <section className="mx-auto max-w-4xl space-y-4">
    <h1 className="text-2xl font-black">Front-page applications</h1>
    <p className="text-sm text-neutral-700">Only email-confirmed applications appear here. Approving an applicant sets up exam access without granting paid classes, booklets, or a scholarship award.</p>
    <div className="flex flex-wrap gap-2">{(['pending','approved','declined'] as const).map(s=><button type="button" key={s} disabled={busy}
      aria-pressed={status===s} className="min-h-11 rounded-xl border border-neutral-300 bg-white px-4 capitalize aria-pressed:border-neutral-950 aria-pressed:font-bold"
      onClick={()=>{if(status!==s){setStatus(s);setOffset(0);setResult(undefined);setNotice('');}}}>{s}</button>)}</div>
    {notice && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm">{notice}</p>}
    {!result && !notice && <p>Loading…</p>}
    {result?.applications.length===0 && <p>No {status} applications on this page.</p>}
    {result?.applications.map(row=><article key={row.id} className="space-y-2 rounded-2xl border border-neutral-200 bg-white p-4">
      <p className="font-bold">{row.full_name}</p>
      <p className="break-all text-sm">{row.email}</p>
      <p className="text-sm">{row.grade==='IELTS'?'IELTS':'Grade '+row.grade} · {row.stream_key.replace(/-/g,' ')}</p>
      <p className="whitespace-pre-wrap break-words text-sm">{row.motivation}</p>
      {status==='pending'?<div className="flex gap-3">
        <button className="min-h-11 rounded-xl bg-neutral-950 px-4 text-white" disabled={busy} onClick={()=>void decide(row.id,'approved')}>Approve</button>
        <button className="min-h-11 rounded-xl border border-neutral-300 px-4" disabled={busy} onClick={()=>void decide(row.id,'declined')}>Decline</button>
      </div>:<button className="min-h-11 font-semibold underline" disabled={busy} onClick={()=>void decide(row.id,status,true)}>Retry decision email</button>}
    </article>)}
    {result && <div className="flex gap-4">
      <button className="min-h-11 underline disabled:opacity-40" disabled={busy || !offset} onClick={()=>{setResult(undefined);setOffset(n=>n-25);}}>Previous</button>
      <button className="min-h-11 underline disabled:opacity-40" disabled={busy || offset+25>=result.count} onClick={()=>{setResult(undefined);setOffset(n=>n+25);}}>Next</button>
    </div>}
  </section>;
}
