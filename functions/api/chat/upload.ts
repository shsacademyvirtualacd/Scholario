import type {EventContext} from '@cloudflare/workers-types';
import type {Env} from '../../env';
import {privateChatFiles} from '../../_lib/privateChatFiles';
export async function onRequestPost(context:EventContext<Env,any,any>){
 return privateChatFiles.upload(context.request,context.env);
}
