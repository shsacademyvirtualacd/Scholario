import type { Env } from '../env';
import { downloadHeaders } from './download';
import { resolveStandardActor, readStandardPaper, StandardAccessError, standardAccessError, standardPrivatePdfPath } from './standardTestAccess';

export async function respondStandardPaper(request:Request,env:Env,testId:string,mode:'view'|'download'):Promise<Response> {
  try {
    const actor=await resolveStandardActor(request,env);
    const access=await readStandardPaper(actor,testId);
    const paper=access.paper;
    if(actor.role==='student'&&!access.studentOpen)throw new StandardAccessError(409,'This assessment is not open.');
    const path=String(paper.file_path||'');
    if(!path)throw new StandardAccessError(404,'Assessment file unavailable.');
    const privatePdf=standardPrivatePdfPath(access);
    let body:BodyInit,size:number;
    if(privatePdf){
      const {data,error}=await actor.db.storage.from('test-papers').download(privatePdf);
      if(error||!data||!data.size)throw new StandardAccessError(404,'Assessment PDF unavailable.');
      body=data;size=data.size;
    }else{
      // No student-facing endpoint may read the answer-key namespace or an
      // arbitrary bucket object through a forged tests.file_path pointer.
      if(!path.startsWith('tests/')||/(^|\/)answer[-_]?key(?:\.|\/|$)/i.test(path)||
        path.split('/').some(part=>part==='..'||part==='.'))throw new StandardAccessError(404,'Assessment file unavailable.');
      if(!env.NOTES_BUCKET)throw new StandardAccessError(503,'Storage unavailable.');
      const object=await env.NOTES_BUCKET.get(path);
      if(!object)throw new StandardAccessError(404,'Assessment file unavailable.');
      const metadata=object.customMetadata;
      const id=String(paper.id);
      if(metadata?.type==='answer_key'||(metadata?.testId&&metadata.testId!==id))throw new StandardAccessError(404,'Assessment file unavailable.');
      if(!metadata?.testId){
        const result=await actor.db.from('tests').select('id').eq('file_path',path);
        if(result.error||!Array.isArray(result.data)||result.data.length!==1||result.data[0].id!==id)throw new StandardAccessError(404,'Assessment file unavailable.');
      }
      body=object.body as unknown as BodyInit;size=object.size;
    }
    if(actor.role==='student'&&access.scheduled){
      const latest=await readStandardPaper(actor,testId);
      if(!latest.studentOpen||latest.paper.file_path!==path||Date.now()>latest.validUntil)throw new StandardAccessError(409,'This assessment has closed or changed.');
    }
    const headers=downloadHeaders(privatePdf||path,paper.title,size);
    if(mode==='view'){
      const attachment=headers.get('Content-Disposition');
      if(attachment)headers.set('Content-Disposition',attachment.replace(/^attachment/i,'inline'));
    }
    return new Response(body,{status:200,headers});
  } catch(err){return standardAccessError(err);}
}
