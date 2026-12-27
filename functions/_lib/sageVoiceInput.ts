import { SageAccessError } from './sageAccess';
const invalid = () => new SageAccessError(400,'Invalid Sage voice request.');
const AUDIO_MAX=14*1024*1024; // base64 request size; approximately 10 MiB decoded.
const textMax=3200;
export const SAGE_TRANSCRIBE_REQUEST_MAX=AUDIO_MAX+4096;
export const SAGE_TTS_REQUEST_MAX=24*1024;
export async function boundedSageJson(request:Request, maximum:number):Promise<any>{
  const length=Number(request.headers.get('Content-Length')||0);
  if(!Number.isFinite(length)||length<0||length>maximum)throw new SageAccessError(413,'Sage voice request is too large.');
  const reader=request.body?.getReader();if(!reader)throw invalid();
  const decoder=new TextDecoder();let size=0,body='';
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      if(value){size+=value.byteLength;if(size>maximum){void reader.cancel().catch(()=>{});throw new SageAccessError(413,'Sage voice request is too large.');}body+=decoder.decode(value,{stream:true});}
    }
    return JSON.parse(body+decoder.decode());
  }catch(error){if(error instanceof SageAccessError)throw error;throw invalid();}
}
export function validateSageTranscription(body:any){
  const raw=body?.audio_base64,mime=typeof body?.mime_type==='string'?body.mime_type.split(';')[0].trim().toLowerCase():'audio/webm';
  if(typeof raw!=='string'||!raw.length)throw invalid();
  if(raw.length>AUDIO_MAX)throw new SageAccessError(413,'Voice recording is too large.');
  const data=raw.includes('base64,')?raw.slice(raw.indexOf('base64,')+7):raw;
  if(!data||data.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(data)||!['audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/wav','audio/x-wav','audio/aac','audio/3gpp','audio/m4a','audio/x-m4a'].includes(mime))throw invalid();
  return {audio_base64:data,mime_type:mime};
}
export function validateSageTts(body:any){
  if(typeof body?.text!=='string'||!body.text.trim())throw invalid();
  if(body.text.length>textMax)throw new SageAccessError(413,'Speech text is too long.');
  const voiceName=typeof body.voiceName==='string'?body.voiceName.trim():'Kore';
  // Existing client selects Kore; allow known short Gemini voices, not arbitrary input.
  if(!/^[A-Za-z]{1,24}$/.test(voiceName))throw invalid();
  return {text:body.text.trim(),voiceName};
}
