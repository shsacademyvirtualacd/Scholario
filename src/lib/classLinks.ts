import type {ClassSlot, ClassSessionLink} from '../types';

export function meetingURL(value: string) {
  const raw = value.trim();
  if (!/^https?:\/\/[^/\s]/i.test(raw) || /[\s\\]/.test(raw)) return null;
  try {
    const url = new URL(raw);
    return url.hostname && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function matchesDay(date: string, day: number) {
  const d = new Date(date+'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === date && (d.getUTCDay()+6)%7 === day;
}

export function sessionDetails(slot: ClassSlot, date: string, record?: ClassSessionLink | null) {
  const override = record?.slot_id === slot.id && record.session_date === date &&
    (!record.offering_id || record.offering_id === slot.offering_id) && record.link_url?.trim() ? record : null;
  const source = override ?? slot;
  return {
    link: override?.link_url.trim() || slot.room_or_link?.trim() || '',
    teacher: source.substitute_teacher_name || null,
    teacherId: source.substitute_teacher_id || '',
    override,
  };
}
