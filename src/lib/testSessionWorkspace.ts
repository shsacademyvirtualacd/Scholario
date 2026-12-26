export type SessionDateScope = 'all' | 'today' | 'week';

/** Presentation filter only. The exam authorization/window remains server-controlled. */
export function sessionDateInScope(date: string, scope: SessionDateScope, nowMs: number): boolean {
  if (scope === 'all') return true;
  const pkt = new Date(nowMs + 5 * 60 * 60 * 1000);
  const today = pkt.toISOString().slice(0, 10);
  if (scope === 'today') return date === today;
  const mondayOffset = (pkt.getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(pkt.getUTCFullYear(), pkt.getUTCMonth(), pkt.getUTCDate() - mondayOffset));
  const sunday = new Date(monday.getTime() + 6 * 86400000);
  return date >= monday.toISOString().slice(0,10) && date <= sunday.toISOString().slice(0,10);
}
