import type { EventContext } from '@cloudflare/workers-types';
import type { Env } from '../../../../env';
import { resolveStandardActor, readStandardPaper, standardAccessError } from '../../../../_lib/standardTestAccess';

export async function onRequestGet(context: EventContext<Env, any, any>): Promise<Response> {
  const { request, env, params } = context;
  const testId = Array.isArray(params.testId) ? params.testId[0] : params.testId;
  if (!testId) return new Response('Test ID missing', { status: 400 });
  try {
    const actor = await resolveStandardActor(request, env);
    if (!actor.isAdmin && actor.role !== 'teacher') return new Response('Answer keys are restricted to assigned staff.', { status: 403 });
    const { paper } = await readStandardPaper(actor, testId);
    // Never infer a fallback key when the authorized paper lookup/path fails.
    // Stored legacy keys are still recognized when they exactly match this paper.
    const key = typeof paper.answer_key_path === 'string' && paper.answer_key_path ? paper.answer_key_path : (paper.has_answer_key===true ? `tests/${testId}/answer-key.pdf` : '');
    if (!key.startsWith(`tests/${testId}/answer-key`) || key.includes('..') || !env.NOTES_BUCKET) {
      return new Response('Answer key unavailable', { status: 404 });
    }
    const object = await env.NOTES_BUCKET.get(key);
    if (!object) return new Response('Answer key not found', { status: 404 });
    const headers = new Headers();
    object.writeHttpMetadata(headers as any);
    headers.set('Content-Type', 'application/pdf');
    const title = String(paper.answer_key_name || `${paper.title || 'test'}_Answer_Key.pdf`).replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0,160);
    headers.set('Content-Disposition', `attachment; filename="${title || 'answer-key.pdf'}"`);
    headers.set('Content-Length', String(object.size));
    headers.set('Cache-Control', 'private, no-cache, no-store, must-revalidate');
    return new Response(object.body as any, { status: 200, headers: headers as any });
  } catch (error) { return standardAccessError(error); }
}
