import { createClient } from '@supabase/supabase-js';
import { DEFAULT_SUBJECT_SETTINGS, validateSubjectSettings } from '../../src/lib/tuitionPolicy';

type Settings = {per_subject_fee:number;auto_upgrade_threshold:number};
type Env = {
  NOTES_BUCKET?: any;
  SCHOLARIO_PROVISIONING_SUPABASE_URL?:string;SUPABASE_URL?:string;VITE_SUPABASE_URL?:string;VITE_DATABASE_URL?:string;
  SCHOLARIO_PROVISIONING_SERVICE_KEY?:string;SUPABASE_SERVICE_ROLE_KEY?:string;
};
export type FeeSettingsStore = {read:()=>Promise<unknown|null>; write:(settings:Settings)=>Promise<boolean>};
export const FEE_SETTINGS_KEY = 'system-config/subject-pricing-v1.json';
const reply = (body:unknown,status=200) => Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});

/** Uses the existing private R2 binding and a reserved non-document key. No financial or student rows are modified. */
function bucketStore(env:Env):FeeSettingsStore|null {
  if (!env.NOTES_BUCKET) return null;
  return {
    read:async()=> {
      const object=await env.NOTES_BUCKET.get(FEE_SETTINGS_KEY);
      if(!object)return null;
      return object.json();
    },
    write:async(settings)=>{
      const object=await env.NOTES_BUCKET.put(FEE_SETTINGS_KEY,JSON.stringify(settings),{httpMetadata:{contentType:'application/json'}});
      return object?.key===FEE_SETTINGS_KEY;
    }
  };
}
export async function handleFeeSettings(
  request:Request, env:Env,
  store:FeeSettingsStore|null=bucketStore(env),
  clientFactory:typeof createClient=createClient,
):Promise<Response> {
  const url=new URL(request.url);
  if (request.method!=='GET' && request.method!=='POST') return reply({error:'Method not allowed'},405);
  if(!store)return reply({error:'Shared subject pricing unavailable'},503);
  try {
    if(request.method==='GET'){
      const current=await store.read();
      if(current===null)return reply(DEFAULT_SUBJECT_SETTINGS);
      const validated=validateSubjectSettings(current);
      return validated?reply(validated):reply({error:'Stored pricing is invalid'},503);
    }
    const origin=request.headers.get('Origin');
    if(origin&&origin!==url.origin)return reply({error:'Forbidden'},403);
    const token=/^Bearer (\S+)$/i.exec(request.headers.get('Authorization')||'')?.[1];
    if(!token)return reply({error:'Sign in required'},401);
    const base=env.SCHOLARIO_PROVISIONING_SUPABASE_URL||env.SUPABASE_URL||env.VITE_SUPABASE_URL||env.VITE_DATABASE_URL;
    const key=env.SCHOLARIO_PROVISIONING_SERVICE_KEY||env.SUPABASE_SERVICE_ROLE_KEY;
    if(!base||!key)return reply({error:'Admin verification unavailable'},503);
    const parsedBase=new URL(base);
    if(parsedBase.protocol!=='https:'||parsedBase.username||parsedBase.password||parsedBase.pathname!=='/'||parsedBase.search||parsedBase.hash)return reply({error:'Admin verification unavailable'},503);
    const db=clientFactory(parsedBase.origin,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
    const auth=await db.auth.getUser(token);
    if(auth.error||!auth.data?.user?.id)return reply({error:'Sign in required'},401);
    const uid=auth.data.user.id;
    const {data:profile,error}=await db.from('profiles').select('id,role').eq('id',uid).maybeSingle();
    if(error)return reply({error:'Admin verification unavailable'},503);
    if(profile?.id!==uid||!['admin','super_admin'].includes(profile.role))return reply({error:'Forbidden'},403);
    if(Number(request.headers.get('Content-Length'))>1024)return reply({error:'Invalid pricing'},400);
    let value;
    try{
      const reader=request.body?.getReader();
      if(!reader)return reply({error:'Invalid pricing'},400);
      const decoder=new TextDecoder();let text='',size=0;
      for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1024){void reader.cancel().catch(()=>{});return reply({error:'Invalid pricing'},400);}text+=decoder.decode(value,{stream:true});}
      value=JSON.parse(text+decoder.decode());
    }catch{return reply({error:'Invalid pricing'},400);}
    const settings=validateSubjectSettings(value);
    if(!settings)return reply({error:'Invalid pricing'},400);
    if(!await store.write(settings))return reply({error:'Shared pricing save not confirmed'},503);
    return reply({success:true,settings});
  }catch{return reply({error:'Shared subject pricing unavailable'},503);}
}
