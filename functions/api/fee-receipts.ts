import {createClient} from '@supabase/supabase-js';

const MAX_BYTES=5*1024*1024;
const MAX_FILES=36;
const DAILY_SLOTS=3;
// Keep this dedicated bucket well below the free account allowance.
// Admission limits are conservative, not a billing guarantee under concurrent load.
const RECEIPT_BUDGET_BYTES=512*1024*1024;
const MAX_BUCKET_OBJECTS=500;
const uidPattern='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const receiptPath=new RegExp('^/api/fees/receipt/(view|dl)/('+uidPattern+')/(\\d{4}-\\d{2}-\\d{2})/([1-3])$');
const uuid=new RegExp('^'+uidPattern+'$');
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const reply=(value:unknown,status=200)=>Response.json(value,{status,headers});
type ReceiptEnv={
  SCHOLARIO_PROVISIONING_SUPABASE_URL?:string;SUPABASE_URL?:string;VITE_SUPABASE_URL?:string;VITE_DATABASE_URL?:string;
  SCHOLARIO_PROVISIONING_SERVICE_KEY?:string;SUPABASE_SERVICE_ROLE_KEY?:string;RECEIPTS_BUCKET?:any;
};
const mimeToExt:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','application/pdf':'pdf'};
function detectMime(bytes:Uint8Array):string|null{
  const at=(start:number,signature:number[])=>signature.every((n,i)=>bytes[start+i]===n);
  if(at(0,[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))return 'image/png';
  if(at(0,[0xff,0xd8,0xff]))return 'image/jpeg';
  if(at(0,[0x52,0x49,0x46,0x46])&&at(8,[0x57,0x45,0x42,0x50]))return 'image/webp';
  if(at(0,[0x25,0x50,0x44,0x46,0x2d]))return 'application/pdf';
  return null;
}
function safeName(raw:string|null,mime:string){
  const fallback='receipt.'+mimeToExt[mime];
  try{
    const name=decodeURIComponent(raw||'').split(/[\\/]/).pop()?.replace(/[\x00-\x1f\x7f"<>:|?*]/g,'_').trim();
    const stem=name?.replace(/\.[^.]*$/,'').trim();
    return stem?Array.from(stem).slice(0,100).join('')+'.'+mimeToExt[mime]:fallback;
  }catch{return fallback;}
}
async function boundedBytes(request:Request){
  if(Number(request.headers.get('Content-Length'))>MAX_BYTES)return null;
  const reader=request.body?.getReader();if(!reader)return null;
  const chunks:Uint8Array[]=[];let size=0;
  for(;;){
    const {done,value}=await reader.read();if(done)break;
    size+=value.byteLength;if(size>MAX_BYTES){void reader.cancel().catch(()=>{});return null;}
    chunks.push(value);
  }
  if(!size)return null;
  const data=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length;}
  return data;
}
function trustedBase(env:ReceiptEnv){
  try{const u=new URL(env.SCHOLARIO_PROVISIONING_SUPABASE_URL||env.SUPABASE_URL||env.VITE_SUPABASE_URL||env.VITE_DATABASE_URL||'');
    return u.protocol==='https:'&&u.pathname==='/'&&!u.search&&!u.hash&&!u.username&&!u.password?u.origin:null;
  }catch{return null;}
}

/**
 * Dedicated, non-public receipt bucket ONLY. The shared notes/answer bucket
 * must never be used as the fallback because other file routes can access it.
 * No fee writes, no legacy token trust, no arbitrary student identity.
 */
export async function handleFeeReceipt(request:Request,env:ReceiptEnv,clientFactory:typeof createClient=createClient, now=()=>new Date()):Promise<Response>{
  const url=new URL(request.url);
  const upload=url.pathname==='/api/fees/receipt/upload';
  const match=receiptPath.exec(url.pathname);
  // A legacy token in a URL never authorizes private financial evidence.
  if(url.search||(!upload&&!match))return reply({error:'Receipt reference unavailable. Ask the verification desk to review the original proof.'},404);
  if(request.method!==(upload?'POST':'GET'))return reply({error:'Method not allowed'},405);
  const origin=request.headers.get('Origin');
  if(origin&&origin!==url.origin)return reply({error:'Forbidden'},403);
  const token=/^Bearer (\S+)$/i.exec(request.headers.get('Authorization')||'')?.[1];
  if(!token)return reply({error:'Sign in to continue'},401);
  const base=trustedBase(env),key=env.SCHOLARIO_PROVISIONING_SERVICE_KEY||env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket=env.RECEIPTS_BUCKET;
  if(!base||!key||!bucket)return reply({error:'Private receipt storage is unavailable. Contact the verification desk.'},503);
  try{
    const db=clientFactory(base,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
    const auth=await db.auth.getUser(token);
    const uid=auth.data?.user?.id;
    if(auth.error||!uid||!uuid.test(uid))return reply({error:'Sign in to continue'},401);
    const {data:profile,error:profileError}=await db.from('profiles').select('id,role').eq('id',uid).maybeSingle();
    if(profileError)return reply({error:'Account verification unavailable'},503);
    if(profile?.id!==uid)return reply({error:'Account not verified'},403);
    const student=profile.role==='student',admin=profile.role==='admin'||profile.role==='super_admin';
    if(upload?!student:!student&&!admin)return reply({error:'Forbidden'},403);
    // Permit fee-suspended students to provide proof; general suspension is different.
    if(student){
      const roster=await db.from('roster').select('profile_id,role,suspended').eq('profile_id',uid).maybeSingle();
      if(roster.error)return reply({error:'Account verification unavailable'},503);
      if(roster.data?.profile_id!==uid||roster.data?.role!=='student'||roster.data?.suspended!==false)return reply({error:'Student account not verified'},403);
    }
    const owner=upload?uid:match![2];
    if(student&&owner!==uid)return reply({error:'Receipt unavailable'},404);
    // Deliberately select only the current reference of the checked account.
    const fee=await db.from('fee_statuses').select('student_id,status,proof_url').eq('student_id',owner).maybeSingle();
    if(fee.error)return reply({error:'Payment verification unavailable'},503);
    if(fee.data&&fee.data.student_id!==owner)return reply({error:'Payment verification unavailable'},503);
    if(upload){
      if(fee.data&&!['unpaid','rejected'].includes(fee.data.status))return reply({error:'Payment status changed. Refresh before uploading.'},409);
      const declared=(request.headers.get('Content-Type')||'').split(';')[0].toLowerCase().replace(/^image\/jpg$/,'image/jpeg');
      if(!mimeToExt[declared])return reply({error:'Upload a PNG, JPEG, WEBP or PDF receipt.'},415);
      const bytes=await boundedBytes(request);
      if(!bytes)return reply({error:'Receipt must be between 1 byte and 5 MB.'},413);
      if(detectMime(bytes)!==declared)return reply({error:'Receipt content does not match its file type.'},415);
      const filename=safeName(request.headers.get('X-Receipt-Filename'),declared);
      const uploadedAt=now().toISOString(),day=uploadedAt.slice(0,10);
      // Limit retained evidence, never erase old receipts automatically. Atomic
      // per-day create-only slots avoid overwriting evidence or retry races.
      const retained=await bucket.list({prefix:uid+'/',limit:MAX_FILES});
      if(!Array.isArray(retained?.objects)||retained.truncated||retained.objects.length>=MAX_FILES)return reply({error:'Receipt storage limit reached. Contact the verification desk.'},429);
      // Do not make another storage write after the conservative account budget
      // has been reached or the bucket inventory cannot be verified.
      const inventory=await bucket.list({limit:MAX_BUCKET_OBJECTS});
      if(!Array.isArray(inventory?.objects)||inventory.truncated||inventory.objects.length>=MAX_BUCKET_OBJECTS||
         inventory.objects.some((item:any)=>!Number.isSafeInteger(item?.size)||item.size<0))return reply({error:'Receipt storage capacity is unavailable. Contact the verification desk.'},429);
      const retainedBytes=inventory.objects.reduce((sum:number,item:any)=>sum+item.size,0);
      if(retainedBytes+bytes.byteLength>RECEIPT_BUDGET_BYTES)return reply({error:'Receipt storage capacity is unavailable. Contact the verification desk.'},429);
      for(let slot=1;slot<=DAILY_SLOTS;slot++){
        const suffix=uid+'/'+day+'/'+slot;
        const saved=await bucket.put(suffix,bytes,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:declared},
          customMetadata:{owner:uid,filename,mime:declared,uploadedAt}});
        if(saved===null)continue; // slot already used, never overwrite
        if(!saved||saved.key!==suffix||saved.size!==bytes.byteLength)return reply({error:'Receipt storage was not confirmed.'},503);
        return reply({success:true,url:'/api/fees/receipt/view/'+suffix,filename,file_type:declared,uploaded_at:uploadedAt});
      }
      return reply({error:'Daily receipt upload limit reached. Contact the verification desk if needed.'},429);
    }
    const suffix=owner+'/'+match![3]+'/'+match![4],canonical='/api/fees/receipt/view/'+suffix;
    if(!fee.data||fee.data.proof_url!==canonical||(admin&&fee.data.status!=='pending'))return reply({error:'Current receipt unavailable. Refresh the payment review.'},404);
    const object=await bucket.get(suffix);
    const meta=object?.customMetadata,mime=object?.httpMetadata?.contentType;
    if(!object||object.key!==suffix||!object.body||meta?.owner!==owner||!mimeToExt[mime]||meta.mime!==mime||
       !Number.isSafeInteger(object.size)||object.size<1||object.size>MAX_BYTES)return reply({error:'Receipt file unavailable.'},404);
    const filename=safeName(encodeURIComponent(meta.filename||''),mime);
    return new Response(object.body,{headers:{...headers,'Content-Type':mime,'Content-Length':String(object.size),
      'Content-Security-Policy':"default-src 'none'; sandbox",
      // Always attachment at server; client renders authenticated object URL, not active PDF or HTML.
      'Content-Disposition':"attachment; filename=receipt."+mimeToExt[mime]+"; filename*=UTF-8''"+encodeURIComponent(filename)}});
  }catch{return reply({error:'Private receipt service could not complete the request.'},503);}
}
