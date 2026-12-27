import type { SageActor } from './sageAccess';
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type NoteContext = { title: string; category: string; content_chunk: string };
/**
 * The live vector index has no reliable scope policy. Use authorized note
 * catalog metadata only, never note files, embeddings, or cross-class titles.
 */
export async function getSageNoteContext(actor: SageActor, query: string): Promise<NoteContext[]> {
  try {
    const terms = [...new Set(query.toLocaleLowerCase().split(/[^\p{L}\p{N}\p{M}]+/u).filter(w=>Array.from(w).length>=3))].slice(0,25);
    if (!terms.length) return [];
    let allowed: Set<string> | null = null;
    if (actor.role !== 'admin') {
      if (actor.role === 'student') {
        const entitlement=await actor.db.rpc('sch_student_section_allowed',{section:'notes'});
        if (entitlement.error || entitlement.data!==true) return [];
      }
      const list=await actor.db.rpc(actor.role==='teacher'?'my_teacher_offering_ids':'my_enrolled_offering_ids');
      if (list.error || !Array.isArray(list.data) || list.data.length>1000 || list.data.some((v:unknown)=>typeof v!=='string'||!ID.test(v))) return [];
      allowed=new Set(list.data);
      if(!allowed.size) return [];
    }
    let request=actor.db.from('notes').select('id,offering_id,title,chapter_name,file_type,offering:class_offerings(class:classes(name),subject:subjects(name))');
    if(allowed)request=request.in('offering_id',[...allowed]);
    const result=await request.order('created_at',{ascending:false}).order('id',{ascending:true}).limit(200);
    if(result.error||!Array.isArray(result.data))return [];
    const rows=result.data;
    // Do not pass any results to the model if actual membership scope cannot be confirmed.
    if(rows.some((n:any)=>!ID.test(String(n.id||''))||!ID.test(String(n.offering_id||''))||(allowed&&!allowed.has(n.offering_id))))return [];
    return rows.map((n:any)=>{
      const title=String(n.title||'').slice(0,180),chapter=String(n.chapter_name||'').slice(0,120);
      const subject=String(n.offering?.subject?.name||'').slice(0,100),className=String(n.offering?.class?.name||'').slice(0,100);
      const hay=[title,chapter,subject,className].join(' ').toLocaleLowerCase();
      const score=terms.filter(t=>hay.includes(t)).length;
      return {title,category:'Available Note Vault listing',score,content_chunk:`Catalogue metadata only (not the document's contents): Subject: ${subject}; Class: ${className}; Chapter: ${chapter}; Title: ${title}; File type: ${String(n.file_type||'').slice(0,25)}. Do not claim to have read, verified or indexed the document itself.`};
    }).filter(n=>n.score>0&&n.title).sort((a,b)=>b.score-a.score).slice(0,3).map(({score,...n})=>n);
  }catch{return [];}
}
