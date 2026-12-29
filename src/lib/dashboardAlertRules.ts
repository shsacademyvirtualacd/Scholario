export const formatAlertCountdown = (deadline: number, now: number) => {
  if (!Number.isFinite(deadline) || !Number.isFinite(now) || deadline <= now) return null;
  const seconds = Math.ceil((deadline - now) / 1000);
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor(seconds % 3600 / 60);
  const secs = seconds % 60;
  return hours > 0 ? `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};
export const isDashboardAlertRoute = (pathname: string, role: string) => {
  const prefix = role === 'super_admin' ? 'admin' : role;
  return ['student', 'teacher', 'admin'].includes(prefix)
    && (pathname === `/${prefix}` || pathname.startsWith(`/${prefix}/`))
    && !pathname.startsWith('/student/onboarding');
};

// Old and current Edge deployments use different names for the same count.
export function confirmedPushDelivery(data: unknown): number {
  if (!data || typeof data !== 'object') return 0;
  const row = data as { success?: unknown; delivered?: unknown; sent?: unknown };
  if (row.success !== true) return 0;
  const count = row.delivered ?? row.sent;
  return typeof count === 'number' && Number.isSafeInteger(count) && count > 0 ? count : 0;
}

// An authoritative dismissal/removal must win over a queued rotation.
export type AlertExitIntent = { id: string; rotate: boolean };
export function combineAlertExit(current: AlertExitIntent | null, incoming: AlertExitIntent): AlertExitIntent {
  return current?.id === incoming.id ? { id: incoming.id, rotate: current.rotate && incoming.rotate } : incoming;
}
export function applyAlertExit<T extends {id:string}>(queue: readonly T[], intent: AlertExitIntent): T[] {
  const target = queue.find(item => item.id === intent.id);
  const rest = queue.filter(item => item.id !== intent.id);
  return intent.rotate && target ? [...rest,target] : rest;
}
