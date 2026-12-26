/** Read Sage's existing newline-delimited SSE data frames. A successful response
 * always terminates with data: [DONE]; closure alone is not success.
 */
export async function consumeSageStream(
  body: ReadableStream<Uint8Array>,
  onText: (text: string) => void,
  onModel: (model: string) => void,
): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let complete = false;
  function processLine(line: string) {
    if (!line.startsWith('data:') || complete) return;
    const payload = line.slice(5).trim();
    if (payload === '[DONE]') { complete = true; return; }
    if (!payload) return;
    const event = JSON.parse(payload);
    if (event?.error) throw new Error(String(event.error));
    if (typeof event?.model === 'string') onModel(event.model);
    if (typeof event?.text === 'string') {
      text += event.text;
      onText(text);
    }
  }
  try {
    while (!complete) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) processLine(line.trim());
      if (done) { if (buffer.trim()) processLine(buffer.trim()); break; }
    }
    if (!complete || !text.trim()) throw new Error('Response interrupted. Any partial text is retained; please retry.');
    return text.trim();
  } finally {
    // Once the protocol is complete or fails, do not wait on an open connection.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** A small ownership gate for FileReader and upload callbacks. Stale callbacks
 * must never overwrite a newer attachment or one the user removed. */
export class LatestSageAttachment {
  private current: { controller: AbortController; reader: FileReader; previewUrl?: string } | null = null;
  begin(reader: FileReader, previewUrl?: string) {
    this.clear();
    this.current = { controller: new AbortController(), reader, previewUrl };
    return this.current;
  }
  isCurrent(task: { controller: AbortController; reader: FileReader; previewUrl?: string }) {
    return this.current === task;
  }
  clear(keepPreview = false) {
    const task = this.current;
    this.current = null;
    if (!task) return;
    task.controller.abort();
    if (task.reader.readyState === 1) task.reader.abort();
    if (!keepPreview && task.previewUrl) URL.revokeObjectURL(task.previewUrl);
  }
}
