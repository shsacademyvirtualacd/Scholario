export type NormalizedStream = 'medical' | 'computer' | 'pre-engineering' | 'general' | string;

/**
 * Shared canonical stream normalizer used across student, teacher, and Test Sessions flows.
 * Trims and lowercases first, then maps aliases to canonical stream keys:
 * - biology, bio, medical, pre-medical, pre medical -> "medical"
 * - computer, computer science, cs, ics -> "computer"
 * - pre-engineering, engineering -> "pre-engineering"
 * - general, empty, null -> "general"
 */
export function normalizeStream(value: unknown): NormalizedStream {
  const clean = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');

  if (!clean || clean === 'general' || clean === 'all' || clean === 'all streams' || clean === 'common') {
    return 'general';
  }
  if (
    clean === 'biology' ||
    clean === 'bio' ||
    clean === 'medical' ||
    clean === 'pre medical' ||
    clean === 'pre med' ||
    /^(?:pre\s*med(?:ical)?|medical|bio(?:logy)?)\b/.test(clean)
  ) {
    return 'medical';
  }
  if (
    clean === 'computer' ||
    clean === 'computer science' ||
    clean === 'cs' ||
    clean === 'ics' ||
    /^(?:computer(?:\s*science)?|comp(?:uter)?|cs|ics)\b/.test(clean)
  ) {
    return 'computer';
  }
  if (
    clean === 'pre engineering' ||
    clean === 'engineering' ||
    clean === 'pre eng' ||
    /^(?:pre\s*eng(?:ineering)?|engineering)\b/.test(clean)
  ) {
    return 'pre-engineering';
  }
  return clean;
}

/**
 * Derives a canonical stream from a student's enrolled subjects when no explicit profile stream is saved.
 * Returns "general" when no stream-specific subject is found.
 */
export function deriveStreamFromSubjects(subjects?: string[] | null): NormalizedStream {
  const list = (subjects || []).map((s) => String(s || '').trim().toLowerCase()).filter(Boolean);
  if (list.length === 0) return 'general';
  if (list.some((s) => /\bbio|\bmedical\b|pre\s*med/.test(s))) return 'medical';
  if (list.some((s) => /computer\s*science|\bcomp|\bics\b|\bcs\b/.test(s))) return 'computer';
  if (list.some((s) => /pre\s*eng|\bengineering\b/.test(s))) return 'pre-engineering';
  return 'general';
}

/**
 * Returns the effective canonical stream for a student: uses explicit stream if it maps to a
 * specific stream, otherwise derives from enrolled subjects, defaulting to "general".
 */
export function resolveStudentNormalizedStream(
  stream?: unknown,
  subjects?: string[] | null
): NormalizedStream {
  const fromStream = normalizeStream(stream);
  if (fromStream !== 'general') return fromStream;
  return deriveStreamFromSubjects(subjects);
}

/**
 * Formats a normalized stream key for human display.
 */
export function formatStreamLabel(value: unknown): string {
  const raw = String(value ?? '').trim();
  const norm = normalizeStream(raw);
  if (norm === 'medical') return 'Medical';
  if (norm === 'computer') return 'Computer';
  if (norm === 'pre-engineering') return 'Pre-Engineering';
  if (norm === 'general') return raw || 'General';
  return raw;
}
