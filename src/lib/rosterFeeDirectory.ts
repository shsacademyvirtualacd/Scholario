import { readCompleteDirectory } from './adminDirectory';

export interface RosterFeeRow {
  student_id: string;
  status: 'unpaid' | 'pending' | 'paid';
  updated_at: string | null;
  proof_url: string | null;
  proof_uploaded_at: string | null;
}
const FEE_FIELDS = 'student_id,status,updated_at,proof_url,proof_uploaded_at';

/**
 * The legacy schema permits orphan fee rows with NULL student_id. They have no
 * linked student and cannot be authorized for payment actions. Exclude them
 * in the database before exact counting/pagination; do not delete or rewrite
 * any record. Continue to reject malformed or duplicate linked rows.
 */
export async function readRosterFeeDirectory(client: {from: (table: 'fee_statuses') => any}): Promise<RosterFeeRow[]> {
  const read = () => readCompleteDirectory<RosterFeeRow>(
    (from, to) => client.from('fee_statuses').select(FEE_FIELDS, { count: 'exact' })
      .not('student_id', 'is', null).order('student_id').range(from, to),
    row => row?.student_id,
  );
  let rows: RosterFeeRow[];
  try { rows = await read(); }
  catch (error) {
    // Realtime changes can alter the count during pagination. Retry the whole
    // confirmed snapshot once, never accept a partial result or retry a denial.
    if (!(error instanceof Error) || error.message !== 'Directory changed while loading. Please retry.') throw error;
    rows = await read();
  }
  if (rows.some(row => !['unpaid','pending','paid'].includes(row?.status))) {
    throw new Error('Fee status could not be verified.');
  }
  return rows;
}

/** Log only a harmless code/class, not raw payment data or provider error details. */
export function rosterFeeReadFailure(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' && /^[A-Z0-9]{1,12}$/.test(error.code)) return error.code;
  if (error instanceof Error && error.message.startsWith('Directory changed while loading')) return 'SNAPSHOT_CHANGED';
  if (error instanceof Error && error.message.startsWith('Directory records could not be verified')) return 'IDENTITY_INVALID';
  if (error instanceof Error && error.message.startsWith('Fee status could not be verified')) return 'STATUS_INVALID';
  return 'READ_UNVERIFIED';
}

export type RosterFeeStatus = RosterFeeRow['status'] | 'checking' | 'unknown' | 'unrecorded';

/** A previous snapshot is never represented as confirmed during refresh or failure. */
export function getRosterFeeStatus(linkedStudent: boolean, verified: boolean, loading: boolean, row?: Pick<RosterFeeRow,'status'>): RosterFeeStatus {
  if (!linkedStudent) return 'unknown';
  if (loading) return 'checking';
  if (!verified) return 'unknown';
  return row?.status ?? 'unrecorded';
}
export function rosterFeeStatusLabel(status: string): string {
  if(status==='checking')return 'Checking status';
  if(status==='unknown')return 'Status unavailable';
  if(status==='unrecorded')return 'No fee record';
  if(status==='pending')return 'Pending payment review';
  if(status==='paid')return 'Paid';
  if(status==='unpaid')return 'Unpaid';
  return status;
}

export function showRosterFeeFailure(hasSnapshot:boolean, verified:boolean, checking:boolean, directoryError:string):boolean {
  return hasSnapshot&&!verified&&!checking&&!directoryError;
}

/** Profile edits do not imply payment consent. An explicit same-status choice
 * still requires a fresh exact readback; a changed choice uses the existing
 * verified payment/receipt mutation before readback. */
export async function verifyRosterFeeIntent(input: {
  touched:boolean; verified:boolean; studentId:string;
  original: string; selected:RosterFeeRow['status'];
  write:()=>Promise<{auditNoteSaved:boolean}>;
  read:()=>Promise<Pick<RosterFeeRow,'student_id'|'status'>|null>;
}):Promise<{kind:'none'}|{kind:'unchanged'|'changed';status:RosterFeeRow['status'];auditNoteSaved:boolean}> {
  if(!input.touched)return {kind:'none'};
  if(!input.verified||!input.studentId||!['paid','pending','unpaid'].includes(input.original))throw new Error('Fee status unavailable. Refresh before changing payment.');
  const changed=input.original!==input.selected;
  const result=changed?await input.write():{auditNoteSaved:true};
  const current=await input.read();
  if(current?.student_id!==input.studentId||current.status!==input.selected)throw new Error('The requested payment status is not confirmed. Refresh and review the current payment record.');
  return {kind:changed?'changed':'unchanged',status:current.status,auditNoteSaved:result.auditNoteSaved};
}

/** Paid is a financial fact even when the registration workflow is still pending. */
export function rosterPaidBadgeLabel(activeAccount:boolean):string {
  return activeAccount?'Active · Paid':'Paid · registration pending';
}
