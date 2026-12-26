import {downloadHeaders} from '../../../_lib/download';
import type { EventContext } from '@cloudflare/workers-types';
import type { Env } from '../../../env';
import { getAuthenticatedSupabaseClient } from '../../../_lib/supabaseAuth';

export async function onRequestGet(context: EventContext<Env, any, any>): Promise<Response> {
  const { request, env, params } = context;
  const noteId = Array.isArray(params.noteId) ? params.noteId[0] : params.noteId;
  if (!noteId) {
    return new Response('Note ID missing', { status: 400 });
  }

  const auth = getAuthenticatedSupabaseClient(request, env);
  if (!auth) {
    return new Response('Note not found', { status: 404 });
  }
  const { supabase } = auth;

  // Query notes WHERE id = noteId enforcing exact RLS policies
  const { data: note, error } = await supabase
    .from('notes')
    .select('id, file_path, file_type, title')
    .eq('id', noteId)
    .single();

  if (error || !note || !note.file_path) {
    return new Response('Note not found', { status: 404 });
  }

  // Always fetch full object ignoring Range header for downloads
  const object = await env.NOTES_BUCKET.get(note.file_path);
  if (!object) {
    return new Response('Note file not found in storage', { status: 404 });
  }

  const headers=downloadHeaders(note.file_path,note.title,object.size);
  return new Response(object.body as any, {
    status: 200,
    headers: headers as any,
  });
}
