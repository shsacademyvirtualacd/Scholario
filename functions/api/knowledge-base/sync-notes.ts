import type { EventContext } from '@cloudflare/workers-types';
import type { Env } from '../../env';
import { resolveSageActor, sageAccessResponse } from '../../_lib/sageAccess';
export async function onRequestOptions():Promise<Response>{return new Response(null,{status:204,headers:{'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization'}});}
export async function onRequestPost(context:EventContext<Env,any,any>):Promise<Response>{
  try {
    const actor=await resolveSageActor(context.request,context.env,undefined,false);
    if(actor.role==='student')return Response.json({error:'Note index management is restricted to staff.'},{status:403,headers:{'Cache-Control':'private, no-store'}});
    // The actual live table is empty, differs from the migration, and accepts
    // anonymous reads. Never index private note metadata under those permissions.
    return Response.json({error:'Vector indexing is unavailable until the Note Vault access policies are verified. Scoped catalogue search remains available.'},{status:503,headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return sageAccessResponse(error);}
}
export async function onRequest(context:EventContext<Env,any,any>):Promise<Response>{
  if(context.request.method==='OPTIONS')return onRequestOptions();
  if(context.request.method==='POST')return onRequestPost(context);
  return Response.json({error:'Method not allowed'},{status:405});
}
