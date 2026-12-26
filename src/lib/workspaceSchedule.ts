import { getClosestDateForDayOfWeek, type PKTNow } from './scheduleUtils';

export const WORKSPACE_DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export interface WorkspaceDay {
  index: number;
  date: string;
  name: string;
  count: number;
  today: boolean;
}
export function workspaceScheduleDays(now: PKTNow, slots: ReadonlyArray<{day_of_week?: number | null; is_cancelled?: boolean | null}>, mode: 'current-week' | 'next-occurrence'): WorkspaceDay[] {
  const [y, m, d] = now.dateString.split('-').map(Number);
  const days = WORKSPACE_DAY_NAMES.map((name, index) => ({
    index, name,
    date: mode === 'next-occurrence' ? getClosestDateForDayOfWeek(index, now) : new Date(Date.UTC(y, m - 1, d + index - now.dayIndex)).toISOString().slice(0, 10),
    today: index === now.dayIndex,
    count: slots.filter(s => s.day_of_week === index && !s.is_cancelled).length,
  }));
  // Teacher link editors already use the next occurrence, not historical dates.
  // Sorting the matching actual dates keeps the heading and link editor consistent.
  return days.sort((a,b)=>a.date.localeCompare(b.date));
}
export function formatWorkspaceDate(date: string, options: Intl.DateTimeFormatOptions = {}): string {
  return new Intl.DateTimeFormat('en-GB', { weekday:'short', day:'numeric', month:'short', year:'numeric', ...options, timeZone:'UTC' }).format(new Date(date + 'T00:00:00Z'));
}
