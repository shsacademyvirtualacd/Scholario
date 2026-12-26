import type { EventContext } from '@cloudflare/workers-types';
import type { Env } from '../../../env';
import { respondStandardPaper } from '../../../_lib/standardPaperResponse';

export async function onRequestGet(context: EventContext<Env, any, any>): Promise<Response> {
  const { request, env, params } = context;
  const testId = Array.isArray(params.testId) ? params.testId[0] : params.testId;
  return respondStandardPaper(request,env,String(testId||''),'download');
}
