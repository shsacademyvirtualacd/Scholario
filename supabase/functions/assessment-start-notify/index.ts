// Service-only cron endpoint. The RPC atomically claims and saves each notice;
// attempting delivery once cannot produce a second notification on retry.
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
Deno.serve(async request=>{
  const key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if(request.method!=='POST')return json({error:'Method not allowed'},405);
  if(!key||request.headers.get('Authorization')!=='Bearer '+key)return json({error:'Unauthorized'},401);
  const url=Deno.env.get('SUPABASE_URL');
  if(!url)return json({error:'Configuration unavailable'},503);
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:rows,error}=await db.rpc('claim_direct_assessment_start_notices');
  if(error||!Array.isArray(rows))return json({error:'Notice claim unavailable'},503);
  if(!rows.length)return json({saved:0,delivered:0});
  const pub=Deno.env.get('VAPID_PUBLIC_KEY'),priv=Deno.env.get('VAPID_PRIVATE_KEY'),subject=Deno.env.get('VAPID_SUBJECT');
  if(!pub||!priv||!subject)return json({saved:rows.length,delivered:0,pushConfigured:false});
  webpush.setVapidDetails(subject,pub,priv);
  const byUser=new Map<string,any[]>();
  for(const row of rows){if(!byUser.has(row.recipient))byUser.set(row.recipient,[]);byUser.get(row.recipient)!.push(row);}
  let delivered=0;
  for(const [uid,notices] of byUser){
    const subs=await db.from('push_subscriptions').select('id,endpoint,p256dh,auth').eq('user_id',uid);
    if(subs.error)continue;
    for(const sub of subs.data||[]){
      for(const notice of notices){
        try{
          const subscription={endpoint:sub.endpoint,keys:{p256dh:sub.p256dh,auth:sub.auth}};
          await webpush.sendNotification(subscription,JSON.stringify({title:notice.notice_title,body:notice.notice_body,url:'/student/tests',tag:notice.notice_key}),{TTL:300});
          delivered++;
        }catch{/* No duplicate re-send; in-app receipt is already saved. */}
      }
    }
  }
  return json({saved:rows.length,delivered});
});
