/** Interpret exact timestamps literally; calendar-only deadlines close at midnight PKT. */
export function getTestDeadlineState(raw: string, now = Date.now()) {
  const deadlineMs = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw+'T23:59:59.999+05:00' : raw);
  const pktDay = (ms:number)=>Math.floor((ms+5*3600000)/86400000);
  const diffDays = pktDay(deadlineMs)-pktDay(now);
  const isOverdue = !(now<=deadlineMs);
  return { deadlineMs, diffDays, isOverdue, isDueToday:!isOverdue&&diffDays===0, isDueSoon:!isOverdue&&diffDays>0&&diffDays<=2 };
}
