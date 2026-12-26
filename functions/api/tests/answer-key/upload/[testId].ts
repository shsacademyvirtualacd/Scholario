import type { EventContext } from '@cloudflare/workers-types';
import type { Env } from '../../../../env';
import { resolveStandardActor, readStandardPaper, standardAccessError } from '../../../../_lib/standardTestAccess';
const fail = (status: number, error: string) => Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });

export async function onRequestPost(context: EventContext<Env, any, any>): Promise<Response> {
  const { request, env, params } = context;
  const testId = Array.isArray(params.testId) ? params.testId[0] : params.testId;
  if (!testId) return fail(400, 'Test ID missing');
  try {
    const actor = await resolveStandardActor(request, env);
    if (!actor.isAdmin && actor.role !== 'teacher') return fail(403, 'Answer keys are restricted to assigned staff.');
    const { paper } = await readStandardPaper(actor, testId);
    const publishTime = Date.parse(paper.published_at || paper.created_at || '');
    if (!Number.isFinite(publishTime) || Date.now() < publishTime || Date.now() - publishTime > 5 * 60 * 1000 || paper.answer_key_window_locked) {
      return fail(403, 'Answer key upload window (5 minutes post-publication) is closed.');
    }
    if (!env.NOTES_BUCKET) return fail(503, 'Cloud storage unavailable');
    let form: FormData;
    try { form = await request.formData(); } catch { return fail(400, 'Malformed form data'); }
    const file = form.get('answer_key');
    if (!(file instanceof File) || file.size < 5 || file.size > 25 * 1024 * 1024) return fail(400, 'Select a valid nonempty PDF (maximum 25 MB).');
    const signature = new TextDecoder().decode(await file.slice(0, 5).arrayBuffer());
    if (signature !== '%PDF-') return fail(415, 'The answer key must be a PDF.');
    const key = `tests/${testId}/answer-key-${crypto.randomUUID()}.pdf`;
    const bucket = env.NOTES_BUCKET;
    try {
      const receipt = await bucket.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: 'application/pdf' }, customMetadata: { testId, uploadedBy: actor.userId, type: 'answer_key' } });
      if (!receipt) return fail(503, 'Answer key storage did not confirm the upload.');
    } catch { return fail(503, 'Could not upload answer key.'); }
    try {
      const fresh = await readStandardPaper(actor, testId);
      if (fresh.paper.answer_key_path !== paper.answer_key_path || fresh.paper.published_at !== paper.published_at ||
          fresh.paper.answer_key_window_locked || Date.now() - publishTime > 5 * 60 * 1000) {
        await bucket.delete(key).catch(() => {});
        return fail(409, 'Paper or answer key changed. Refresh before retrying.');
      }
      let q = actor.db.from('tests').update({
        has_answer_key: true, answer_key_path: key,
        answer_key_name: file.name.slice(0, 180), answer_key_url: `/api/tests/answer-key/view/${testId}`,
        answer_key_size: file.size, answer_key_type: 'application/pdf', answer_key_uploaded_by: actor.userId, answer_key_uploaded_at: new Date().toISOString(),
      }).eq('id', testId);
      q = paper.answer_key_path == null ? q.is('answer_key_path', null) : q.eq('answer_key_path', paper.answer_key_path);
      q = paper.published_at == null ? q.is('published_at', null) : q.eq('published_at', paper.published_at);
      const { data, error } = await q.select('*').single();
      if (error || data?.answer_key_path !== key) {
        // A known rejection can be cleaned; uncertainty must retain the bytes.
        if (error?.code && /^[0-9A-Z]{5}$/.test(error.code)) await bucket.delete(key).catch(() => {});
        return fail(409, 'Answer key update not confirmed. Refresh and retry.');
      }
      // Keep old bytes, so a stale reader or another legacy reference never
      // loses an already verified answer key. A separate safe cleanup can run.
      return Response.json({ success: true, test: data }, { headers: { 'Cache-Control': 'no-store' } });
    } catch { return fail(503, 'Answer key update not confirmed. Refresh and retry.'); }
  } catch (error) { return standardAccessError(error); }
}
