import type { EventContext } from '@cloudflare/workers-types';
import type { Env } from '../env';
import { resolveStandardActor,listStudentStandardPapers,standardAccessError } from '../_lib/standardTestAccess';

export async function onRequestGet({request,env}:EventContext<Env,any,any>):Promise<Response>{
  try{
    const actor=await resolveStandardActor(request,env);
    const tests=await listStudentStandardPapers(actor);
    return Response.json({tests},{headers:{'Cache-Control':'private, no-store'}});
  }catch(err){return standardAccessError(err);}
}
