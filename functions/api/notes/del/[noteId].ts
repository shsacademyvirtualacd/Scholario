import type { EventContext } from '@cloudflare/workers-types';
import type { Env } from '../../../env';
import { getAuthenticatedSupabaseClient } from '../../../_lib/supabaseAuth';

const json = (body: object, status: number) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export async function onRequestDelete(context: EventContext<Env, any, any>): Promise<Response> {
  const { request, env, params } = context;
  const noteId = Array.isArray(params.noteId) ? params.noteId[0] : params.noteId;
  if (!noteId) return json({ error: 'Note ID missing' }, 400);
  // Mutations require an explicit authenticated request, not a view/download URL token.
  if (!request.headers.get('Authorization')?.startsWith('Bearer ')) {
    return json({ error: 'Unauthorized' }, 401);
  }
  try {
    const auth = getAuthenticatedSupabaseClient(request, env);
    if (!auth) return json({ error: 'Unauthorized' }, 401);
    const { supabase, token } = auth;
    const { data: identity, error: identityError } = await supabase.auth.getUser(token);
    if (identityError || !identity?.user?.id) return json({ error: 'Unauthorized' }, 401);

    // Delete only the exact note with the caller's RLS privileges. A no-error
    // empty response (for example a policy-blocked DELETE) is NOT a receipt.
    const { data: removed, error: deleteError } = await supabase
      .from('notes')
      .delete()
      .eq('id', noteId)
      .select('id,file_path')
      .maybeSingle();
    if (deleteError) return json({ error: 'Note deletion was rejected by the database.' }, 409);
    if (!removed || removed.id !== noteId) {
      return json({ error: 'No confirmed deletion. Refresh notes and check your access.' }, 409);
    }

    // R2 and Postgres do not share a transaction. The path can also be shared
    // by multiple notes. Removing the bytes here would risk breaking another
    // record or losing the original before a rollback. The deleted row can no
    // longer grant access through the private Worker view/download routes.
    // Keep the file for separately verified unreferenced-object cleanup.
    return json({ success: true, id: removed.id, storageCleanupPending: Boolean(removed.file_path) }, 200);
  } catch {
    return json({ error: 'Note deletion could not be confirmed. Refresh and try again.' }, 503);
  }
}
