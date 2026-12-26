import { DEFAULT_ACADEMIC_CONFIG } from './academicConfig';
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

/** Use a configured universal destination; never guess between conflicting legacy settings. */
export function resolveVerifiedPaymentDestination(universal:any, classConfig:any, universalReadOK:boolean, classReadOK:boolean):{payment_instructions:string;whatsapp_number:string;paymentDetailsVerified:boolean;paymentDetailsMessage:string} {
 const invalid=(message:string)=>({payment_instructions:'',whatsapp_number:'',paymentDetailsVerified:false,paymentDetailsMessage:message});
 if(!universalReadOK||!classReadOK)return invalid('Payment details could not be verified. Please refresh or contact administration before transferring.');
 const source=universal||classConfig;
 if(!source||(!universal&&!classReadOK))return invalid('No verified payment details are available. Please contact administration before transferring.');
 const instructions=typeof source.payment_instructions==='string'?source.payment_instructions.trim():'';
 const phone=checkoutWhatsAppNumber(source.whatsapp_number);
 if(!instructions||!phone)return invalid('Payment account or verification details are incomplete. Please contact administration before transferring.');
 if(!universal){
  // Keep the existing public wallet destination unchanged while the owner
  // resolves conflicting class records; this is a comparison, not a fallback.
  const normalized=instructions.replace(/\s+/g,' ').toLowerCase();
  const expected=DEFAULT_ACADEMIC_CONFIG.paymentAccounts.map(a=>`${a.provider}: Number: ${a.accountNumber} Name: ${a.accountTitle}`).join(' ').toLowerCase();
  const matches=normalized===expected;
  if(!matches||phone!=='923222314436')return invalid('Your class payment details conflict with the current checkout settings. Please contact administration before transferring. If already paid, you can still submit proof.');
 }
 return {payment_instructions:instructions,whatsapp_number:phone,paymentDetailsVerified:true,paymentDetailsMessage:''};
}

/** Class fee input must be deliberately entered as non-negative whole rupees. */
export function parseWholeRupee(value: unknown): number {
  const raw=typeof value==='string'||typeof value==='number'?String(value):'';
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Error('Enter a whole rupee amount for each class. Use 0 to unset a fee.');
  }
  return Number(raw);
}
