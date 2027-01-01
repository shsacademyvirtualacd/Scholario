// Class occurrences are Karachi calendar dates plus Karachi wall times, never
// dates constructed in the viewer's timezone. Pakistan observes UTC+05:00.
export const CLASS_TIME_ZONE = 'Asia/Karachi';
export const EARLY_JOIN_MS = 10 * 60_000;

export function classOccurrence(date: string, start: string | null | undefined, end: string | null | undefined) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const midnight = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0,10) !== date) return null;
  const parse = (time: string | null | undefined) => {
    const m = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(String(time || '').trim());
    if (!m) return NaN;
    const [h, min, sec] = [Number(m[1]), Number(m[2]), Number(m[3] || 0)];
    if (h > 23 || min > 59 || sec > 59) return NaN;
    return midnight - 5 * 3600_000 + (h * 3600 + min * 60 + sec) * 1000;
  };
  const startMs = parse(start), endMs = parse(end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
  return { startMs, endMs, joinMs: startMs - EARLY_JOIN_MS, dayIndex: (new Date(midnight).getUTCDay() + 6) % 7 };
}

export function classPhase(occurrence: ReturnType<typeof classOccurrence>, nowMs: number) {
  if (!occurrence || !Number.isFinite(nowMs)) return 'unknown';
  if (nowMs >= occurrence.endMs) return 'ended';
  if (nowMs >= occurrence.startMs) return 'live';
  if (nowMs >= occurrence.joinMs) return 'joining';
  return 'scheduled';
}

export function viewerTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || CLASS_TIME_ZONE;
}

export function formatClassOccurrence(occurrence: NonNullable<ReturnType<typeof classOccurrence>>, zone = viewerTimeZone()) {
  const date = new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short' });
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: 'numeric', minute: '2-digit', hour12: true, timeZoneName: 'short' });
  const start = new Date(occurrence.startMs), end = new Date(occurrence.endMs);
  const startDate = date.format(start), endDate = date.format(end);
  return startDate + ', ' + time.format(start) + ' – ' + (startDate === endDate ? '' : endDate + ', ') + time.format(end);
}
