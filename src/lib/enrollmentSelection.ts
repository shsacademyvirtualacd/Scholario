import { normalizeExaminationBoard } from './examinationBoards';
import { BOARDS, getGradesForBoard } from './taxonomy';
import { isCambridgeBoard } from './tuitionPolicy';
export type EnrollmentSelection = {board:string;grade:string;stream:string;mode:'custom'|'all';subjects:string[];examinationBoard?:string};
const KEY='scholario_enrollment_selection_v1';
/** Validate across existing taxonomy; never trust a client-supplied fee amount. */
export function parseEnrollmentSelection(params:URLSearchParams):EnrollmentSelection|null{
  const board=params.get('board')?.toLowerCase()||'';
  if(!BOARDS.some(b=>b.id===board))return null;
  let grade=params.get('grade')||params.get('class')||'';
  const stream=params.get('stream')||'';
  if(board==='ielts')grade='IELTS';
  const gradeDef=getGradesForBoard(board).find(g=>String(g.grade).toLowerCase()===grade.toLowerCase());
  if(!gradeDef)return null;
  const streamDef=gradeDef.streams.find(s=>s.name.toLowerCase()===stream.toLowerCase());
  const mode=isCambridgeBoard(board)||params.get('mode')==='custom'?'custom':'all';
  const allowed=streamDef?.subjects||[];
  const requested=new Set(params.getAll('subject').map(s=>s.trim().toLowerCase()));
  const examinationBoard=normalizeExaminationBoard(board,params.get('examinationBoard'),gradeDef.grade);
  return {...(examinationBoard?{examinationBoard}:{}),board,grade:gradeDef.grade,stream:streamDef?.name||stream,mode,subjects:allowed.filter(s=>requested.has(s.toLowerCase()))};
}
export function selectionSearch(selection:EnrollmentSelection):string {
  const params=new URLSearchParams({board:selection.board,grade:selection.grade,stream:selection.stream,mode:selection.mode});
  const examinationBoard=normalizeExaminationBoard(selection.board,selection.examinationBoard,selection.grade);
  if(examinationBoard)params.set('examinationBoard',examinationBoard);
  selection.subjects.forEach(s=>params.append('subject',s));
  return params.toString();
}
export function rememberEnrollment(selection:EnrollmentSelection):void {
  try{sessionStorage.setItem(KEY,JSON.stringify({query:selectionSearch(selection),expires:Date.now()+2*60*60*1000}));}catch{}
}
export function readEnrollment(params:URLSearchParams):EnrollmentSelection|null {
  const explicit=parseEnrollmentSelection(params);if(explicit)return explicit;
  if(params.has('board'))return null;
  try{const saved=JSON.parse(sessionStorage.getItem(KEY)||'null');if(saved?.expires>Date.now())return parseEnrollmentSelection(new URLSearchParams(saved.query));}catch{}
  return null;
}
export function clearEnrollment():void {try{sessionStorage.removeItem(KEY);}catch{}}

const PRICING_VIEW_KEY='scholario_pricing_view_v1';
/** Preserve public calculator state independently of the choice submitted to registration. */
export function rememberPricingView(selection:EnrollmentSelection):void {
  try{sessionStorage.setItem(PRICING_VIEW_KEY,JSON.stringify({query:selectionSearch(selection),expires:Date.now()+2*60*60*1000}));}catch{}
}
export function readPricingView():EnrollmentSelection|null {
  try{const saved=JSON.parse(sessionStorage.getItem(PRICING_VIEW_KEY)||'null');if(saved?.expires>Date.now())return parseEnrollmentSelection(new URLSearchParams(saved.query));}catch{}
  return null;
}
