/** Imported schedule requires BOTH manual publication and the exact PKT window.
 * Missing or inconsistent timing is not permission to release a paper. */
export type ImportedExamWindow = {
  status?: unknown; setup_status?: unknown; test_date?: unknown; session_date?: unknown;
  start_time?: unknown; end_time?: unknown; starts_at?: unknown; ends_at?: unknown;
};
const text=(value:unknown)=>String(value??'').trim();
const norm=(value:unknown)=>text(value).toLowerCase();
function timeStamp(explicit:unknown,date:unknown,clock:unknown):number {
  const iso=text(explicit);
  if(iso && !/(Z|[+-]\d\d:\d\d|[+-]\d\d)$/.test(iso))return NaN;
  const d=text(date),t=text(clock);
  const m=t.match(/^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(\.\d{1,6})?)?$/);
  const local=/^\d{4}-\d{2}-\d{2}$/.test(d)&&m?Date.parse(d+'T'+m[1]+':'+m[2]+':'+(m[3]??'00')+(m[4]??'')+'+05:00'):NaN;
  if(d&&t&&!Number.isFinite(local))return NaN;
  if(!iso)return local;
  const epoch=Date.parse(iso);
  if(Number.isFinite(local)&&local!==epoch)return NaN;
  return epoch;
}
export function importedExamBounds(row:ImportedExamWindow) {
  const date=text(row.test_date)||text(row.session_date);
  const start=timeStamp(row.starts_at,date,row.start_time),end=timeStamp(row.ends_at,date,row.end_time);
  return Number.isFinite(start)&&Number.isFinite(end)&&start<end?{start,end}:null;
}
export function importedExamPublished(row:ImportedExamWindow) {
  const status=norm(row.status),setup=norm(row.setup_status);
  if(!['published','live'].includes(status)||['completed','overdue','closed','draft'].includes(setup))return false;
  return status==='live'||setup==='live';
}
export function isImportedExamOpen(row:ImportedExamWindow|null|undefined,now=Date.now()) {
  if(!row||!importedExamPublished(row))return false;
  const bounds=importedExamBounds(row);
  return !!bounds&&now>=bounds.start&&now<=bounds.end;
}
/** Short link lifetime, never intentionally sign a PDF beyond the scheduled end. */
export function importedExamLinkSeconds(row:ImportedExamWindow,now=Date.now()) {
  if(!isImportedExamOpen(row,now))return 0;
  const bounds=importedExamBounds(row)!;
  return Math.max(0,Math.min(300,Math.floor((bounds.end-now)/1000)));
}
