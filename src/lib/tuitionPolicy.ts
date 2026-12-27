// Published Fee & Payment Policy: exact monthly per-subject pricing; no automatic discounts.
export const MONTHLY_BILLING_LABEL = 'per month';
export const STANDARD_SUBJECT_RATE = 1000;

// Keep the legacy settings field for compatibility with existing private stored config; it is not a pricing rule.
export const DEFAULT_SUBJECT_SETTINGS = { per_subject_fee: STANDARD_SUBJECT_RATE, auto_upgrade_threshold: 3 } as const;
export const CAMBRIDGE_RATES = { olevel: 5000, alevel: 6500 } as const;
export const ADMISSIONS_WHATSAPP_NUMBER = '923058969050';
export const ADMISSIONS_WHATSAPP_DISPLAY = '+92 305 8969050';
export const ADMISSIONS_WHATSAPP_LOCAL = '03058969050';
export const ADMISSIONS_WHATSAPP_HREF = 'https://wa.me/' + ADMISSIONS_WHATSAPP_NUMBER;
export const admissionsWhatsApp = (message?: string) => ADMISSIONS_WHATSAPP_HREF + (message ? '?text=' + encodeURIComponent(message) : '');
export function isCambridgeBoard(board?: string) { return board === 'alevel' || board === 'olevel'; }
export function subjectRate(board?: string, standardRate = STANDARD_SUBJECT_RATE): number {
  return board === 'alevel' ? CAMBRIDGE_RATES.alevel : board === 'olevel' ? CAMBRIDGE_RATES.olevel : standardRate;
}
export function monthlyDefaultFee(grade: string, board?: string, stream?: string): number {
  if (isCambridgeBoard(board)) return subjectRate(board);
  if (board === 'ielts' || grade.toLowerCase() === 'ielts' || stream?.toLowerCase().includes('ielts'))
    return grade === '12' || /general|\bgt\b/i.test(stream || '') ? 3000 : 2500;
  return /^(?:grade\s*)?(11|12)$/i.test(grade.trim()) ? 4000 : 3000;
}
export function individualSubjectQuote(subjects: readonly string[], rate: number) {
  const subjectCount = new Set(subjects.map(s => s.trim().toLowerCase()).filter(Boolean)).size;
  const rawFee = subjectCount * rate;
  return {subjectCount, rawFee, discountPercent:0, discountAmount:0, fee:rawFee};
}
export function validateSubjectSettings(value: unknown): {per_subject_fee:number; auto_upgrade_threshold:number}|null {
  if(!value || typeof value !== 'object') return null;
  const {per_subject_fee,auto_upgrade_threshold}=value as Record<string,unknown>;
  if(typeof per_subject_fee !== 'number' || !Number.isSafeInteger(per_subject_fee) || per_subject_fee < 100 || per_subject_fee % 100 !== 0 ||
     typeof auto_upgrade_threshold !== 'number' || !Number.isInteger(auto_upgrade_threshold) || auto_upgrade_threshold<1 || auto_upgrade_threshold>10) return null;
  // Allow-list only these two fields; external discount flags cannot influence quotes.
  return {per_subject_fee,auto_upgrade_threshold};
}
