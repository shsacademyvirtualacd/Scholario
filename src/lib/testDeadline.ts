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
