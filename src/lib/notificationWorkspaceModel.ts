import { classClockNow } from './classClock';
import type {NotificationRow} from './db';
export type NotificationRole='admin'|'teacher'|'student';
export type InboxFilter='all'|'unread'|'classes'|'announcements';
const classTypes=new Set(['class_started','class_reminder','teacher_reminder','admin_live_alert']);
export function ownsNotification(row:NotificationRow,owner:string){
  return Boolean(owner&&row?.id&&(row.recipient_id===owner||row.user_id===owner));
}
export function safeInbox(rows:NotificationRow[],owner:string):NotificationRow[]{
  const owned=rows.filter(row=>ownsNotification(row,owner));
  const unique=new Map(owned.map(row=>[row.id,row]));
  return Array.from(unique.values()).sort((a,b)=>(Date.parse(b.created_at)||0)-(Date.parse(a.created_at)||0)).slice(0,50);
}
export function notificationCategory(row:NotificationRow):'class'|'announcement'|'test'|'payment'|'privacy'|'other'{
  if(classTypes.has(row.type))return 'class';
  if(row.type==='announcement')return 'announcement';
  if(/test|exam|mock|grading/i.test(row.type))return 'test';
  if(/payment|fee/i.test(row.type))return 'payment';
  if(/privacy|visibility/i.test(row.type))return 'privacy';
  return 'other';
}
export function filterInbox(rows:NotificationRow[],filter:InboxFilter){
  if(filter==='unread')return rows.filter(row=>!row.is_read);
  if(filter==='classes')return rows.filter(row=>notificationCategory(row)==='class');
  if(filter==='announcements')return rows.filter(row=>notificationCategory(row)==='announcement');
  return rows;
}
function pkDate(value:string|number|Date){
  const date=value instanceof Date?value:new Date(value);if(!Number.isFinite(date.getTime()))return null;
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Karachi',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
}
export function groupInbox(rows:NotificationRow[],now=classClockNow()){
 const today:NotificationRow[]=[],earlier:NotificationRow[]=[];
 const day=pkDate(now);
 for(const row of rows)(day&&pkDate(row.created_at)===day?today:earlier).push(row);
 return {today,earlier};
}
export function notificationTime(value:string,now=classClockNow()){
  const ms=Date.parse(value);if(!Number.isFinite(ms))return 'Time unavailable';
  const minutes=Math.floor((now-ms)/60000);
  if(minutes>=0&&minutes<1)return 'Just now';
  if(minutes>0&&minutes<60)return minutes+' min ago';
  if(minutes>=60&&minutes<1440){const hours=Math.floor(minutes/60);return hours+' '+(hours===1?'hour':'hours')+' ago';}
  return new Intl.DateTimeFormat('en-PK',{timeZone:'Asia/Karachi',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(ms));
}
export function notificationDestination(row:NotificationRow,role:NotificationRole):{kind:'internal'|'external';url:string}{
  const category=notificationCategory(row);
  const fallback={kind:'internal' as const,url:category==='announcement'?(role==='admin'?'/admin/notices':'/'+role+'/announcements'):category==='test'?'/'+role+'/tests':category==='payment'?(role==='admin'?'/admin/fees':role==='student'?'/student/checkout':'/teacher/profile'):category==='privacy'?(role==='admin'?'/admin/visibility-requests':'/'+role+'/profile'):/attendance/i.test(row.type)?'/'+role+'/attendance':'/'+role+'/schedule'};
  if(role==='student' && category==='class') return fallback;
  const raw=row.url;
  // Teacher class notifications must not send faculty to the admin portal.
  if(role==='teacher'&&raw?.startsWith('/admin/schedule'))return {kind:'internal',url:'/teacher/schedule'};
  if(typeof raw!=='string'||!raw)return fallback;
  try{
    if(raw.startsWith('/')&&!raw.startsWith('//')&&!raw.includes('\\')){
      const parsed=new URL(raw,'https://scholario.me');
      if(parsed.origin==='https://scholario.me'&&(parsed.pathname==='/'+role||parsed.pathname.startsWith('/'+role+'/')))return {kind:'internal',url:parsed.pathname+parsed.search+parsed.hash};
    }else{
      const target=new URL(raw);
      if(target.protocol==='https:'&&!target.username&&!target.password){
        if(target.origin==='https://scholario.me')return notificationDestination({...row,url:target.pathname+target.search+target.hash},role);
        return {kind:'external',url:target.href};
      }
    }
  }catch{/* malformed or cross-role paths fall back to own workspace */}
  return fallback;
}
