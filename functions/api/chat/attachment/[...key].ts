import type {EventContext} from '@cloudflare/workers-types';
import type {Env} from '../../../env';
import {privateChatFiles} from '../../../_lib/privateChatFiles';
export async function onRequestGet(context:EventContext<Env,any,any>){
 const raw=Array.isArray(context.params?.key)?context.params.key.join('/'):String(context.params?.key||new URL(context.request.url).pathname.slice('/api/chat/attachment/'.length));
 let key:string;
 try{key=decodeURIComponent(raw);}catch{return new Response(JSON.stringify({error:'Invalid attachment reference'}),{status:400,headers:{'Content-Type':'application/json','Cache-Control':'private, no-store'}});}
 return privateChatFiles.download(context.request,context.env,key);
}
