import {normalizeBoardKey,normalizeGradeKey} from '../../src/lib/taxonomy';
import {isImportedExamOpen} from '../../src/lib/importedExamWindow';

type Row=Record<string,any>;
type ScheduleMap={standard:Map<string,Row[]>;imported:Map<string,Row[]>};
const clean=(v:unknown)=>String(v??'').trim();
const norm=(v:unknown)=>clean(v).toLowerCase();
const scopeMatches=(s:Row,paper:Row)=> {
  const rowBoard=normalizeBoardKey(s.board_id||s.board), paperBoard=normalizeBoardKey(paper.board);
  const rowGrade=normalizeGradeKey(s.grade),paperGrade=normalizeGradeKey(paper.grade);
  const rowSubject=norm(s.subject),paperSubject=norm(paper.subject);
  return !!rowBoard&&!!rowGrade&&!!rowSubject&&rowBoard===paperBoard&&rowGrade===paperGrade&&rowSubject===paperSubject&&[norm(paper.stream),'all','general',''].includes(norm(s.stream));
};
function add(map:Map<string,Row[]>,id:string,row:Row){
 const all=map.get(id)??[];if(!all.some(s=>s.id&&s.id===row.id))all.push(row);map.set(id,all);
}
function chunks(values:string[],size=80) {return Array.from({length:Math.ceil(values.length/size)},(_,i)=>values.slice(i*size,(i+1)*size));}
async function collect(db:any,table:string,column:string,values:string[]) {
 const all:Row[]=[];
 for(const group of chunks([...new Set(values.filter(Boolean))])){
   const result=await db.from(table).select('*').in(column,group);
   if(result.error||!Array.isArray(result.data))throw new Error('Exam schedule unavailable');
   // Avoid treating a server-truncated relation as complete.
   if(result.data.length>=1000)throw new Error('Exam schedule inventory too large');
   all.push(...result.data);
 }
 return all;
}
/** Find imported links from both persisted FK directions, not only legacy test_sessions. */
export async function readWrittenExamSchedules(db:any,papers:Row[]):Promise<ScheduleMap> {
 const standard=new Map<string,Row[]>(),imported=new Map<string,Row[]>();
 const ids=papers.map(p=>clean(p.id)).filter(Boolean);
 if(!ids.length)return {standard,imported};
 const declared=papers.map(p=>clean(p.schedule_entry_id)).filter(id=>/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id));
 const [legacy,linked,oldLinked,byId,legacyImported,legacyById]=await Promise.all([
   collect(db,'test_sessions','test_id',ids),
   collect(db,'test_schedule_entries','linked_test_id',ids),
   collect(db,'test_schedule_entries','test_id',ids),
   collect(db,'test_schedule_entries','id',declared),
   collect(db,'fbise_schedule_entries','linked_test_id',ids),
   collect(db,'fbise_schedule_entries','id',declared),
 ]);
 for(const row of legacy)if(ids.includes(clean(row.test_id)))add(standard,clean(row.test_id),row);
 for(const row of [...linked,...oldLinked,...byId,...legacyImported,...legacyById]){
   for(const id of [clean(row.linked_test_id),clean(row.test_id)])if(ids.includes(id))add(imported,id,row);
   for(const p of papers)if(clean(p.schedule_entry_id)&&clean(p.schedule_entry_id)===clean(row.id))add(imported,clean(p.id),row);
 }
 return {standard,imported};
}
export function withinWrittenSchedule(schedules:ScheduleMap,paper:Row,now:number,legacyAllows:(rows:Row[],p:Row,n:number)=>boolean) {
 const id=clean(paper.id),declared=clean(paper.schedule_entry_id),imported=schedules.imported.get(id)??[];
 if(declared||imported.length){
   // An explicitly attached row always wins. Never bypass an imported
   // pending/closed/mismatched row via an unrelated legacy session.
   const rows=declared?imported.filter(r=>clean(r.id)===declared):imported;
   return rows.some(row=>{
     const links=[clean(row.linked_test_id),clean(row.test_id)].filter(Boolean);
     if(links.some(link=>link!==id))return false;
     if(!links.length&&!declared)return false;
     return scopeMatches(row,paper)&&isImportedExamOpen(row,now);
   });
 }
 return legacyAllows(schedules.standard.get(id)??[],paper,now);
}
