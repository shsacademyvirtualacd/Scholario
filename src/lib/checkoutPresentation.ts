/** Only statuses where a student can genuinely submit payment proof. */
export function canSubmitTuitionProof(status: unknown): boolean {
  return status === 'unpaid' || status === 'rejected';
}
/** Normalize only a valid Pakistani mobile number; never guess a destination. */
export function checkoutWhatsAppNumber(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  let cleaned = value.trim().replace(/[\s()-]/g, '');
  if (cleaned.startsWith('+')) cleaned = cleaned.slice(1);
  else if (cleaned.startsWith('00')) cleaned = cleaned.slice(2);
  else if (/^03\d{9}$/.test(cleaned)) cleaned = '92' + cleaned.slice(1);
  return /^923\d{9}$/.test(cleaned) ? cleaned : null;
}
/** A previous proof must not appear to be new without a new confirmed receipt. */
export function needsReplacementProof(fee: any): boolean {
  return !!(fee?.status === 'rejected' || fee?.rejection_reason || fee?.proof_url);
}
