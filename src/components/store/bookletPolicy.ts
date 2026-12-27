/** Paid-only special title. This policy is shared between storefront and Worker. */
export const URDU_GRAMMAR_SKU = 'urdu-grammar-composition-2027';
export const URDU_GRAMMAR_DOWNLOAD = 'FBISE Urdu Grammar and Composition - Classes 9 and 10 - 2027 - Muhammad Sohaib Ulfat';
export const ENGLISH_GRAMMAR_SKU = 'english-grammar-composition-2027';
export const ENGLISH_GRAMMAR_DOWNLOAD = 'FBISE English Grammar and Composition - Classes 9 and 10 - 2027 - Muhammad Sohaib Ulfat';
export const PDF_PRICE = 999;
export const GUEST_RECOVERY_DOWNLOAD_LIMIT = 5;
export function isPremiumBooklet(sku: string) { return sku === URDU_GRAMMAR_SKU || sku === ENGLISH_GRAMMAR_SKU; }
export function gradeOf(sku: string) { return Number(/^g(\d+)-/.exec(sku)?.[1] || 9); }
export function bookletGrades(sku: string) { return isPremiumBooklet(sku) ? [9,10] : [gradeOf(sku)]; }
export function bookletGradeLabel(sku: string) { return isPremiumBooklet(sku)?'Grades 9 & 10':'Grade '+gradeOf(sku); }
export function tuitionIncludes(sku: string, grades: readonly number[] = []) {
  return !isPremiumBooklet(sku) && grades.includes(gradeOf(sku));
}
export function physicalPrice(sku: string) { return isPremiumBooklet(sku)?1099:3499; }
export function physicalPriceLabel(sku: string) {
  return 'PKR '+physicalPrice(sku).toLocaleString('en-US')+(isPremiumBooklet(sku)?' including delivery':'');
}
export function bookletDownloadName(sku: string) {
  return sku===ENGLISH_GRAMMAR_SKU?ENGLISH_GRAMMAR_DOWNLOAD:sku===URDU_GRAMMAR_SKU?URDU_GRAMMAR_DOWNLOAD:'SHS-Grade-'+gradeOf(sku)+'-'+sku.replace(/^g[0-9]+-/, '')+(sku==='mathematics'?'-2026':'-2027');
}

