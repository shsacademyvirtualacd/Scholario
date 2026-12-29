import type { TestPaper, TestSubmission } from '../types';
import type { WrittenTest, WrittenSubmission } from '../types/writtenTest';

type Attempt = { id: string; test_id: string; submitted_at: string; status: string };
export type AssessmentPair<T, S> = { tests: T[]; submissions: S[] };
export type ReadResult<T> = { ok: true; data: T } | { ok: false };

async function read<T>(load: () => Promise<T>): Promise<ReadResult<T>> {
  try {
    return { ok: true, data: await load() };
  } catch {
    return { ok: false };
  }
}

async function readPair<T, S>(loadTests: () => Promise<T[]>, loadSubmissions: () => Promise<S[]>): Promise<ReadResult<AssessmentPair<T, S>>> {
  return read(async () => {
    const [tests, submissions] = await Promise.all([loadTests(), loadSubmissions()]);
    if (!Array.isArray(tests) || !Array.isArray(submissions)) throw new Error('Assessment data unavailable');
    return { tests, submissions };
  });
}

export interface StudentAssessmentState<O> {
  standard: AssessmentPair<TestPaper, TestSubmission> | null;
  written: AssessmentPair<WrittenTest, WrittenSubmission> | null;
  standardFailed: boolean;
  writtenFailed: boolean;
  offerings: O[];
}

export function emptyStudentAssessmentState<O>(): StudentAssessmentState<O> {
  return { standard: null, written: null, standardFailed: false, writtenFailed: false, offerings: [] };
}

export async function loadStudentAssessmentState<O>(loads: {
  standardTests: () => Promise<TestPaper[]>;
  standardSubmissions: () => Promise<TestSubmission[]>;
  writtenTests: () => Promise<WrittenTest[]>;
  writtenSubmissions: () => Promise<WrittenSubmission[]>;
  offerings: () => Promise<O[]>;
}) {
  const [standard, written, offerings] = await Promise.all([
    readPair(loads.standardTests, loads.standardSubmissions),
    readPair(loads.writtenTests, loads.writtenSubmissions),
    read(loads.offerings),
  ]);
  return { standard, written, offerings };
}

// Each request is scoped to the mounted student's assessment view. Only the
// newest version may update data, error state, or loading state.
export class StudentAssessmentRequestGate {
  private version = 0;
  begin() { return ++this.version; }
  invalidate() { this.version++; }
  isCurrent(version: number) { return version === this.version; }
}

export function upsertStudentAttempt<S extends Attempt>(rows: S[], receipt: S): S[] {
  return [receipt, ...rows.filter(row => row.test_id !== receipt.test_id)];
}

// Protect a newly confirmed upload against an immediately stale read. The
// receipt remains until the server confirms that attempt or a newer one.
export function isStudentAttemptAcknowledged<S extends Attempt>(rows: S[], receipt: S): boolean {
  const receiptTime = Date.parse(receipt.submitted_at);
  return rows.some(row =>
    row.test_id === receipt.test_id && (
      (row.id === receipt.id && (row.submitted_at === receipt.submitted_at ||
        (Number.isFinite(receiptTime) && Date.parse(row.submitted_at) === receiptTime))) ||
      (Number.isFinite(receiptTime) && Date.parse(row.submitted_at) > receiptTime)
    )
  );
}

export function mergeConfirmedStudentAttempts<S extends Attempt>(rows: S[], confirmed: readonly S[]): S[] {
  let current = rows;
  for (const receipt of confirmed) {
    if (!isStudentAttemptAcknowledged(rows, receipt)) current = upsertStudentAttempt(current, receipt);
  }
  return current;
}

export function commitStudentAssessmentState<O>(
  previous: StudentAssessmentState<O>,
  result: Awaited<ReturnType<typeof loadStudentAssessmentState<O>>>,
  confirmedStandard: readonly TestSubmission[],
  confirmedWritten: readonly WrittenSubmission[],
): StudentAssessmentState<O> {
  return {
    standard: result.standard.ok ? {
      ...result.standard.data,
      submissions: mergeConfirmedStudentAttempts(result.standard.data.submissions, confirmedStandard),
    } : previous.standard,
    written: result.written.ok ? {
      ...result.written.data,
      submissions: mergeConfirmedStudentAttempts(result.written.data.submissions, confirmedWritten),
    } : previous.written,
    standardFailed: !result.standard.ok,
    writtenFailed: !result.written.ok,
    offerings: result.offerings.ok ? result.offerings.data : previous.offerings,
  };
}


// A completed HTTP upload is not sufficient evidence of an accepted answer.
// Require the exact durable receipt, bound to the student and paper.
export function verifiedStandardSubmissionReceipt(
  result: unknown, studentId: string, testId: string, expectedBytes: number,
): TestSubmission {
  const response = result as { success?: unknown; submission?: TestSubmission } | null;
  const row = response?.submission;
  if (response?.success !== true || !row || typeof row.id !== 'string' || !row.id ||
    row.student_id !== studentId || row.test_id !== testId || row.status !== 'submitted' ||
    !['pdf', 'image', 'doc'].includes(String(row.file_type)) ||
    typeof row.file_path !== 'string' || !row.file_path.startsWith('submissions/' + studentId + '/') ||
    !Number.isFinite(Date.parse(row.submitted_at)) || !Number.isSafeInteger(expectedBytes) ||
    expectedBytes <= 0 || Number(row.file_size_bytes) !== expectedBytes) {
    throw new Error('Submission not confirmed. Keep your original answer file and check Submitted before retrying.');
  }
  return row;
}

export type StudentUploadNotice = { testId: string; title: string; phase: 'uploading' | 'failed'; message?: string };
export function updateStudentUploadNotice(
  previous: Record<string, StudentUploadNotice>, testId: string, notice: StudentUploadNotice | null,
): Record<string, StudentUploadNotice> {
  const next = { ...previous };
  if (notice === null) delete next[testId];
  else next[testId] = notice;
  return next;
}
