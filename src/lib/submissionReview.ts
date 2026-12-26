// Hold a grading draft against the exact answer sheet and grading version that was reviewed.
// Replacing a file keeps the submission id, but always changes its file path and timestamp.
export interface SubmissionReview {
  id: string;
  test_id: string;
  student_id: string;
  file_path: string | null;
  file_type: 'pdf' | 'image' | 'doc';
  submitted_at: string;
  status: 'submitted' | 'graded' | 'pending';
  graded_at: string | null;
}

export function captureSubmissionReview(row: any): SubmissionReview | null {
  if (!row || !['pdf', 'image', 'doc'].includes(row.file_type) ||
      !['submitted', 'graded', 'pending'].includes(row.status) ||
      typeof row.id !== 'string' || !row.id ||
      typeof row.test_id !== 'string' || !row.test_id ||
      typeof row.student_id !== 'string' || !row.student_id ||
      typeof row.submitted_at !== 'string' || !Number.isFinite(Date.parse(row.submitted_at)) ||
      (row.file_path != null && typeof row.file_path !== 'string') ||
      (row.graded_at != null && typeof row.graded_at !== 'string')) return null;
  return {
    id: row.id, test_id: row.test_id, student_id: row.student_id,
    file_path: row.file_path ?? null, file_type: row.file_type,
    submitted_at: row.submitted_at, status: row.status, graded_at: row.graded_at ?? null,
  };
}

export function submissionReviewKey(row: any): string {
  const review = captureSubmissionReview(row);
  return review ? JSON.stringify(review) : '';
}

// A view/download request must only display the file described by its row snapshot.
// The grade state is intentionally omitted: grading must not invalidate subsequent downloads.
export function submissionFileReviewKey(row: {file_path?: string | null; submitted_at?: string}): string {
  if (!row || typeof row.submitted_at !== 'string' || !Number.isFinite(Date.parse(row.submitted_at))) return '';
  return JSON.stringify([row.file_path ?? null, row.submitted_at]);
}

export function submissionFileReviewQuery(row: {file_path?: string | null; submitted_at?: string}): string {
  const key = submissionFileReviewKey(row);
  return key ? '?review=' + encodeURIComponent(key) : '';
}
