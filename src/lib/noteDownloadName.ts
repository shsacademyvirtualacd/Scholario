const extensionByMime: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-powerpoint': 'ppt', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.ms-excel': 'xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'text/plain': 'txt',
};
const supported = /^(?:pdf|jpe?g|png|webp|gif|docx?|pptx?|xlsx?|txt)$/i;
const suffix = (value: string) => value.split('.').pop()?.toLowerCase() || '';
const safeBase = (value: string) => value.replace(/\.(?:pdf|jpe?g|png|webp|gif|docx?|pptx?|xlsx?|txt|bin)$/i, '')
  .replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || 'download';

export function noteDownloadName(note: { title?: string; file_path?: string; file_type?: string }, disposition: string | null, mime: string): string {
  // The private download handler provides the sanitized filename and actual
  // extension. Do not turn DOCX, PNG, etc. into files labeled PDF.
  const headerName = disposition?.match(/(?:^|;)\s*filename="([^"\r\n]+)"/i)?.[1];
  if (headerName && /^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(headerName) &&
      (supported.test(suffix(headerName)) || suffix(headerName) === 'bin')) return headerName;
  const pathSuffix = suffix(note.file_path || '');
  const type = (note.file_type || '').toLowerCase();
  const ext = extensionByMime[mime.split(';')[0].trim().toLowerCase()] ||
    (supported.test(pathSuffix) ? pathSuffix : supported.test(type) ? type : 'bin');
  return safeBase(note.title || '') + '.' + ext;
}
