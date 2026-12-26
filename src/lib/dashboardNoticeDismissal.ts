import type { Announcement } from '../types';

export function dashboardNoticeRevision(notice: Pick<Announcement, 'id' | 'updated_at' | 'created_at'>): string {
  return notice.updated_at || notice.created_at || 'initial';
}
export function dashboardNoticeKey(userId: string, notice: Pick<Announcement, 'id' | 'updated_at' | 'created_at'>): string {
  return 'scholario:dashboard-notice:' + encodeURIComponent(userId) + ':' + notice.id + ':' + dashboardNoticeRevision(notice);
}
const remembered = new Set<string>();
export function isDashboardNoticeDismissed(userId: string, notice: Announcement): boolean {
  const key = dashboardNoticeKey(userId, notice);
  if (remembered.has(key)) return true;
  try { return typeof localStorage !== 'undefined' && localStorage.getItem(key) === '1'; } catch { return false; }
}
export function rememberDashboardNoticeDismissal(userId: string, notice: Announcement): void {
  if (!userId) return;
  const key = dashboardNoticeKey(userId, notice);
  remembered.add(key);
  if (remembered.size > 1000) remembered.delete(remembered.values().next().value as string);
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, '1'); } catch { /* current session remains protected */ }
}
export function isDismissalCurrent(dismissedAt: string | undefined, notice: Announcement): boolean {
  if (!dismissedAt) return false;
  const seen = Date.parse(dismissedAt), revision = Date.parse(dashboardNoticeRevision(notice));
  return Number.isFinite(seen) && (!Number.isFinite(revision) || seen >= revision);
}
