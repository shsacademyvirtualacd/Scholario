/** One server-anchored clock per browser tab; elapsed time is monotonic. */
export const CLOCK_MAX_AGE_MS = 180_000;
export type ClockAnchor = { serverMs: number; monotonicMs: number };
export function sampleClock(serverMs: number, sent: number, received: number): ClockAnchor | null {
  if (!Number.isFinite(serverMs) || !Number.isFinite(sent) || !Number.isFinite(received) || received < sent || received - sent > 8000) return null;
  return { serverMs: serverMs + (received - sent) / 2, monotonicMs: received };
}
export function anchoredTime(anchor: ClockAnchor | null, monotonicMs: number): number | null {
  if (!anchor) return null;
  const elapsed = monotonicMs - anchor.monotonicMs;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= CLOCK_MAX_AGE_MS ? anchor.serverMs + elapsed : null;
}

let anchor: ClockAnchor | null = null;
let fetching: Promise<void> | null = null;
let generation = 0;
let started = false;
let snapshot = { nowMs: Date.now(), ready: false };
const listeners = new Set<() => void>();

export function serverClassNow(): number | null {
  return typeof performance === 'undefined' ? null : anchoredTime(anchor, performance.now());
}
export function classClockNow(): number { return serverClassNow() ?? Date.now(); }
export function clockSnapshot() { return snapshot; }
function publish() {
  const time = serverClassNow();
  snapshot = { nowMs: time ?? Date.now(), ready: time !== null };
  for (const listener of listeners) listener();
}
export function syncClassClock(invalidate = false): Promise<void> {
  if (invalidate) { anchor = null; generation++; fetching = null; publish(); }
  if (fetching) return fetching;
  const seq = generation, sent = performance.now();
  const pending = (async () => {
    try {
      const response = await fetch('/api/class-clock', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!response.ok) return;
      const body = await response.json();
      const next = sampleClock(body.utcMs, sent, performance.now());
      if (next && seq === generation) { anchor = next; publish(); }
    } catch { /* retry without trusting device time for joining */ }
  })();
  fetching = pending;
  void pending.finally(() => { if (fetching === pending) fetching = null; });
  return pending;
}
export function startClassClock() {
  if (started || typeof window === 'undefined') return;
  started = true;
  void syncClassClock();
  window.setInterval(publish, 1000);
  window.setInterval(() => {
    if (!document.hidden && (!anchor || performance.now() - anchor.monotonicMs >= 30_000)) void syncClassClock();
  }, 5000);
  window.addEventListener('online', () => void syncClassClock(true));
  window.addEventListener('pageshow', () => void syncClassClock(true));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void syncClassClock(true);
    else { anchor = null; generation++; fetching = null; publish(); }
  });
}
export function subscribeClassClock(listener: () => void) {
  listeners.add(listener);
  startClassClock();
  return () => { listeners.delete(listener); };
}
