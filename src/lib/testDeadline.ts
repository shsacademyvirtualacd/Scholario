/** Explicit zoned timestamps preserve the instant; legacy local dates/times
 * belong to Pakistan, not the device/server local timezone. */
export function parseTestDeadline(value:unknown):number {
  const raw=String(value??'').trim();
  if(/^\d{4}-\d{2}-\d{2}$/.test(raw))return Date.parse(raw+'T23:59:59.999+05:00');
  if(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?$/.test(raw))return Date.parse(raw.replace(' ','T')+'+05:00');
  if(/(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(raw))return Date.parse(raw);
  return NaN;
}

/** Interpret exact timestamps literally; calendar-only deadlines close at midnight PKT. */
export function getTestDeadlineState(raw: string, now = Date.now()) {
  const deadlineMs = parseTestDeadline(raw);
  const pktDay = (ms:number)=>Math.floor((ms+5*3600000)/86400000);
  const diffDays = pktDay(deadlineMs)-pktDay(now);
  const isOverdue = !(now<=deadlineMs);
  return { deadlineMs, diffDays, isOverdue, isDueToday:!isOverdue&&diffDays===0, isDueSoon:!isOverdue&&diffDays>0&&diffDays<=2 };
}

/** Direct paper assessments store exact closing instant and whole-minute duration. */
export function directTestWindow(due:unknown,duration:unknown) {
  const end=parseTestDeadline(due), minutes=typeof duration==='number'?duration:NaN;
  if(!Number.isFinite(end)||!Number.isInteger(minutes)||minutes<1||minutes>1440)return null;
  return {start:end-minutes*60000,end,minutes};
}
export function parseAssessmentWindow(start:unknown,due:unknown,now=Date.now()) {
  const exact=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00(?:Z|[+-]\d{2}:\d{2})$/;
  if(!exact.test(String(start))||!exact.test(String(due)))return null;
  const startMs=parseTestDeadline(start),endMs=parseTestDeadline(due);
  const minutes=(endMs-startMs)/60000;
  if(!Number.isFinite(startMs)||!Number.isFinite(endMs)||startMs<=now||!Number.isInteger(minutes)||minutes<1||minutes>1440)return null;
  return {start:startMs,end:endMs,minutes};
}
export function assessmentWindowState(startsAt:unknown,due:unknown,now=Date.now()) {
  const start=parseTestDeadline(startsAt),end=parseTestDeadline(due);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return null;
  return {start,end,phase:now<start?'upcoming' as const:now<end?'open' as const:'closed' as const,remaining: Math.max(0,(now<start?start:end)-now)};
}
export function assessmentCountdown(ms:number) {
  const seconds=Math.max(0,Math.ceil(ms/1000)),days=Math.floor(seconds/86400),hours=Math.floor(seconds%86400/3600),mins=Math.floor(seconds%3600/60),secs=seconds%60;
  return (days?days+'d ':'')+(hours||days?String(hours).padStart(2,'0')+':':'')+String(mins).padStart(2,'0')+':'+String(secs).padStart(2,'0');
}
export function assessmentTimePKT(value:number) {
  return new Intl.DateTimeFormat('en-PK',{timeZone:'Asia/Karachi',day:'numeric',month:'short',hour:'numeric',minute:'2-digit',hour12:true}).format(value)+' PKT';
}
