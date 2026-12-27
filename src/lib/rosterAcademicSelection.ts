import type { ClassOffering } from '../types';

export const UNRESOLVED_STREAM = '__choose_stream__';
export type RosterClass = { id: string; board_id?: string; grade?: string };
export type RosterStream = { id: string; class_id: string; name: string };
export type StreamSubjectMapping = { stream_id: string; subject_id: string };
const key = (value: unknown) => String(value ?? '').trim().toLowerCase();
const streamKey = (value: unknown) => key(value).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').replace(/ stream$/, '');
const gradeKey = (value: unknown) => key(value).replace(/^(grade|class)\s*/, '').replace(/(st|nd|rd|th)$/, '');
const unique = <T>(rows: readonly T[]) => rows.length === 1 ? rows[0] : undefined;

/** Use only verified taxonomy IDs or an unambiguous legacy label, never the first stream. */
export function resolveRosterStream(classId: string, streams: readonly RosterStream[], storedId?: string | null, storedLabel?: string | null): string {
  const current = streams.filter(s => s.class_id === classId);
  if (storedId && current.some(s => s.id === storedId)) return storedId;
  const label = streamKey(storedLabel);
  if (label) {
    const match = unique(current.filter(s => streamKey(s.name) === label));
    if (match) return match.id;
    if (label === 'general' && !storedId) return '';
  }
  if (!storedId && !label) return '';
  return current.length ? UNRESOLVED_STREAM : '';
}

export function resolveRosterClass(classes: readonly RosterClass[], profileClass: string | undefined, rosterClasses: readonly string[] = []): RosterClass | undefined {
  if (profileClass) return classes.find(c => c.id === profileClass);
  return unique(classes.filter(c => rosterClasses.includes(c.id)));
}

export function classForBoardChange(classes: readonly RosterClass[], board: string, currentClass?: string): string {
  const previous = classes.find(c => c.id === currentClass);
  const candidates = classes.filter(c => key(c.board_id) === key(board));
  return (previous && unique(candidates.filter(c => gradeKey(c.grade) === gradeKey(previous.grade)))?.id) || (candidates.length === 1 ? candidates[0].id : '');
}

export function streamForClassChange(classId: string, streams: readonly RosterStream[], precedingId: string): string {
  const targets = streams.filter(s => s.class_id === classId);
  if (!targets.length) return '';
  const previous = streams.find(s => s.id === precedingId);
  const match = previous && unique(targets.filter(s => streamKey(s.name) === streamKey(previous.name)));
  return match?.id || UNRESOLVED_STREAM;
}

/** Exact counterpart of save_student_roster_academics: class offering plus stream-subject map. */
export function rosterPlanSubjects(classId: string, streamId: string, streams: readonly RosterStream[], mappings: readonly StreamSubjectMapping[], offerings: readonly ClassOffering[]): string[] {
  if (!classId || streamId === UNRESOLVED_STREAM || (streamId && !streams.some(s => s.id === streamId && s.class_id === classId))) return [];
  const allowed = new Set(mappings.filter(m => m.stream_id === streamId).map(m => m.subject_id));
  const names = new Map<string, string>();
  for (const row of offerings) {
    if (row.class_id !== classId) continue;
    if (streamId ? (row.stream_id && row.stream_id !== streamId) || !allowed.has(row.subject_id) : Boolean(row.stream_id)) continue;
    const raw = (row as any).subject_obj?.name || row.subject?.name || row.subject_name;
    if (typeof raw === 'string' && raw.trim()) names.set(key(raw), raw.trim());
  }
  return [...names.values()].sort((a,b) => a.localeCompare(b));
}

export function retainRosterSubjects(selected: readonly string[], available: readonly string[]): string[] {
  const chosen = new Set(selected.map(key));
  return available.filter(s => chosen.has(key(s)));
}
export function rosterPlanError(mode: 'all'|'custom', selected: readonly string[], available: readonly string[]): string | null {
  if (!available.length) return 'Select a class and stream with verified available subjects.';
  if (mode === 'all') return null;
  if (!selected.length) return 'Select at least one subject for the custom subject plan.';
  if (retainRosterSubjects(selected, available).length !== new Set(selected.map(key)).size) return 'Some selected subjects no longer belong to this class and stream. Review the selection.';
  return null;
}
