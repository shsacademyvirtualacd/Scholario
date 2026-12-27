/** Presentation only: neither fee calculation nor approval policies live here. */
export function displayRupees(value:unknown):string {
  return typeof value==='number'&&Number.isFinite(value)&&value>=0?'PKR '+value.toLocaleString('en-PK'):'Not available';
}
export function feeEventDate(row:any):string|null {
  const source=row?.changed_at ?? row?.created_at;
  if(typeof source!=='string' || !Number.isFinite(Date.parse(source)))return null;
  return source;
}
export function formatFeeDate(value:unknown, time=false):string {
  if(typeof value!=='string'||!Number.isFinite(Date.parse(value)))return 'Not available';
  return new Intl.DateTimeFormat('en-PK',{
    timeZone:'Asia/Karachi',day:'numeric',month:'short',year:'numeric',
    ...(time?{hour:'numeric',minute:'2-digit'}:{})
  }).format(new Date(value));
}
export function reviewQueueSummary(rows:Array<{proof_url?:string|null;proof_uploaded_at?:string|null}>,verified:boolean){
  if(!verified)return {pending:null,withReceipt:null,manual:null,oldestReceipt:null};
  const attached=rows.filter(r=>Boolean(r.proof_url));
  const dates=attached.map(r=>r.proof_uploaded_at).filter((v):v is string=>typeof v==='string'&&Number.isFinite(Date.parse(v))).sort((a,b)=>Date.parse(a)-Date.parse(b));
  return {pending:rows.length,withReceipt:attached.length,manual:rows.length-attached.length,oldestReceipt:dates[0]||null};
}
export function filterFeeQueue<T extends {full_name?:string;class_name?:string;subjects?:string[];board_id?:string;proof_filename?:string;student_id?:string;email?:string}>(rows:T[],query:string,board:string):T[]{
 const term=query.trim().toLowerCase();
 return rows.filter(row=>(board==='all'||row.board_id===board)&&(!term||[row.full_name,row.class_name,row.proof_filename,row.student_id,row.email,...(Array.isArray(row.subjects)?row.subjects:[])].some(s=>String(s||'').toLowerCase().includes(term))));
}
