/** Store purchase and physical pricing policy shared by storefront and Worker. */
export const URDU_GRAMMAR_SKU = 'urdu-grammar-composition-2027';
export const URDU_GRAMMAR_DOWNLOAD = 'FBISE Urdu Grammar and Composition - Classes 9 and 10 - 2027 - Muhammad Sohaib Ulfat';
export const ENGLISH_GRAMMAR_SKU = 'english-grammar-composition-2027';
export const ENGLISH_GRAMMAR_DOWNLOAD = 'FBISE English Grammar and Composition - Classes 9 and 10 - 2027 - Muhammad Sohaib Ulfat';
export const ENGLISH_LITERATURE_SKU = 'g10-english-literature-2027';
export const ENGLISH_LITERATURE_DOWNLOAD = 'FBISE Class 10 English Literature Notes - Annual Examinations 2027 - Muhammad Sohaib Ulfat';
export const PDF_PRICE = 999;
export const GUEST_RECOVERY_DOWNLOAD_LIMIT = 5;
export function isPremiumBooklet(sku: string) { return sku === URDU_GRAMMAR_SKU || sku === ENGLISH_GRAMMAR_SKU || sku === ENGLISH_LITERATURE_SKU; }
export function gradeOf(sku: string) { return Number(/^g(\d+)-/.exec(sku)?.[1] || 9); }
export function bookletGrades(sku: string) { return sku === ENGLISH_GRAMMAR_SKU || sku === URDU_GRAMMAR_SKU ? [9,10] : [gradeOf(sku)]; }
export function bookletGradeLabel(sku: string) { return bookletGrades(sku).length === 2 ? 'Grades 9 & 10' : 'Grade '+gradeOf(sku); }
export function tuitionIncludes(_sku: string, _grades: readonly number[] = []) {
  return false;
}
export function isStudyGuide(sku: string) { return /^g(?:9|10|11)-toppers-study-notes-2027$/.test(sku); }
// The sale covers every listed academy and creator booklet. Unknown SKUs remain
// ineligible until listed; original creator prices and delivery terms stay intact.
export const BOOKLET_DISCOUNT_PERCENT = 10;
export const ACADEMY_PHYSICAL_PRICE = 3999;
export const ACADEMY_BOOKLET_SKUS = [
  'physics','chemistry','biology','computer-science','english','urdu','islamiat','tarjuma-tul-quran','mathematics',
  'g10-biology','g10-chemistry','g10-computer-science','g10-english','g10-mathematics','g10-pakistan-studies','g10-physics','g10-tarjuma-tul-quran','g10-urdu',
  'g11-biology','g11-chemistry','g11-computer-science','g11-english','g11-islamiat','g11-mathematics','g11-physics','g11-tarjuma-tul-quran','g11-urdu',
  'g9-toppers-study-notes-2027','g10-toppers-study-notes-2027','g11-toppers-study-notes-2027',
] as const;
const saleBooklets: ReadonlySet<string> = new Set([...ACADEMY_BOOKLET_SKUS, URDU_GRAMMAR_SKU, ENGLISH_GRAMMAR_SKU, ENGLISH_LITERATURE_SKU]);
export function saleEligible(sku: string): boolean { return saleBooklets.has(sku); }
const discounted = (price: number) => Math.round(price * (100 - BOOKLET_DISCOUNT_PERCENT) / 100);
export function pdfPrice(sku: string) { return saleEligible(sku) ? discounted(PDF_PRICE) : PDF_PRICE; }
export function physicalListPrice(sku: string) { return isPremiumBooklet(sku) ? 1099 : ACADEMY_PHYSICAL_PRICE; }
export function physicalPrice(sku: string) { return saleEligible(sku) ? discounted(physicalListPrice(sku)) : physicalListPrice(sku); }
export function formatBookletPrice(amount: number): string { return 'PKR '+amount.toLocaleString('en-US'); }
export type BookletQuote = { pdf:number; physical:number; originalPdf:number; originalPhysical:number; discountPercent:number };
export function bookletQuote(sku: string): BookletQuote {
  return {pdf:pdfPrice(sku),physical:physicalPrice(sku),originalPdf:PDF_PRICE,originalPhysical:physicalListPrice(sku),discountPercent:saleEligible(sku)?BOOKLET_DISCOUNT_PERCENT:0};
}
export function verifiedBookletQuote(sku: string, quote: unknown): quote is BookletQuote {
  if (!quote || typeof quote!=='object') return false;
  const expected=bookletQuote(sku), supplied=quote as Record<string,unknown>;
  return Object.entries(expected).every(([key,value])=>supplied[key]===value);
}
// Orders record the quoted amount at creation, not the latest catalog price.
// All pre-sale orders were PKR 999. Reject other or malformed recorded amounts.
export function recordedBookletAmount(amount: unknown): number | null {
  if (amount === undefined) return PDF_PRICE;
  const value = typeof amount === 'string' && /^\d+$/.test(amount) ? Number(amount) : amount;
  return value === PDF_PRICE || value === discounted(PDF_PRICE) ? value : null;
}
export function physicalPriceLabel(sku: string) {
  return formatBookletPrice(physicalPrice(sku))+(isPremiumBooklet(sku)?' including delivery':'');
}
export function bookletDownloadName(sku: string) {
  return sku===ENGLISH_LITERATURE_SKU?ENGLISH_LITERATURE_DOWNLOAD:sku===ENGLISH_GRAMMAR_SKU?ENGLISH_GRAMMAR_DOWNLOAD:sku===URDU_GRAMMAR_SKU?URDU_GRAMMAR_DOWNLOAD:'SHS-Grade-'+gradeOf(sku)+'-'+sku.replace(/^g[0-9]+-/, '')+(sku==='mathematics'?'-2026':'-2027');
}

