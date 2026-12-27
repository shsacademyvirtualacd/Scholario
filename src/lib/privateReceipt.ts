/** Only canonical private Worker references; never fetch receipt URLs supplied by users
 * at external hosts, with query tokens, or belonging to a different student. */
const pattern=/^\/api\/fees\/receipt\/view\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(\d{4}-\d{2}-\d{2})\/([1-3])$/;
export function isPrivateReceiptUrlForStudent(url:unknown,studentId:unknown):url is string{
  return typeof url==='string'&&typeof studentId==='string'&&pattern.exec(url)?.[1]===studentId;
}
export const receiptMimes=['image/png','image/jpeg','image/webp','application/pdf'];
