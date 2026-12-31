export function normalizeMeetingUrl(value: unknown): string | null {
  const s = String(value || '').trim();
  if (!s || /[\s\\]/.test(s)) return null;
  try {
    const candidate = /^https?:\/\//i.test(s)
      ? s
      : /^[a-z0-9.-]+\.[a-z]{2,}(?:[/:?#]|$)/i.test(s)
        ? `https://${s}`
        : '';
    if (!candidate) return null;
    const href = new URL(candidate);
    return /^https?:$/.test(href.protocol) && href.hostname && !href.username && !href.password
      ? href.href
      : null;
  } catch {
    return null;
  }
}

/** Only a published occurrence matching the current timetable is valid. */
export function validateMeetingSlot(slot: { id: string; offering_id?: string | null; day_of_week?: number | null; is_cancelled?: boolean | null } | null, slotId: string, sessionDate: string, offeringId?: string | null): string | null {
  if (!slot || slot.id !== slotId || slot.is_cancelled) throw new Error('Class schedule changed. Reload the timetable before saving the link.');
  const currentOffering = slot.offering_id || null;
  if (offeringId !== undefined && (offeringId || null) !== currentOffering) throw new Error('Class offering changed. Reload the timetable before saving the link.');
  const day = new Date(sessionDate + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sessionDate) || !Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== sessionDate || (day.getUTCDay() + 6) % 7 !== Number(slot.day_of_week)) {
    throw new Error('Class schedule changed. Select the correct session date before saving.');
  }
  return currentOffering;
}
