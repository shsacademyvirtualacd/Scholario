import type { Env } from '../env';
import {
  createSafeSupabaseClient,
  extractBearerToken,
  resolveAuthenticatedSupabaseClient,
} from './supabaseAuth';

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function isMissingTableError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return code === '42P01' || code === 'PGRST205' || /does not exist|could not find the table/i.test(msg);
}

async function resolveAdminActor(
  request: Request,
  env: Env | Record<string, any>
): Promise<{ db: any; userId: string; role: string; isAdmin: boolean } | { response: Response }> {
  const token = extractBearerToken(request);
  if (!token) {
    return { response: json({ error: 'Unauthorized: Missing sign-in token. Please sign in again.' }, 401) };
  }

  const authResolution = resolveAuthenticatedSupabaseClient(request, env as Env);
  if (!authResolution.auth) {
    return {
      response: json(
        {
          error:
            authResolution.errorMessage ||
            'Server database configuration is incomplete. Unable to verify session.',
          missingVars: authResolution.missingVars,
        },
        500
      ),
    };
  }

  const { supabase: userClient } = authResolution.auth;
  const { data: userData, error: userErr } = await userClient.auth.getUser(token);
  if (userErr || !userData?.user) {
    return { response: json({ error: 'Unauthorized: Session expired or invalid. Please sign in again.' }, 401) };
  }
  const userId = userData.user.id;

  const serviceRes = createSafeSupabaseClient(env as Env, request, {
    useServiceRole: true,
    forwardAuthHeader: false,
  });
  const db: any = serviceRes.supabase || userClient;

  const { data: profile, error: profErr } = await db
    .from('profiles')
    .select('role')
    .eq('id', userId)
    .maybeSingle();

  if (profErr) {
    return { response: json({ error: `Unable to verify account role: ${profErr.message}` }, 500) };
  }

  const role = String(profile?.role || '').trim().toLowerCase();
  const isAdmin = role === 'admin' || role === 'super_admin';
  return { db, userId, role, isAdmin };
}

export async function handleWrittenTestsRequest(
  request: Request,
  env: Env | Record<string, any>,
  normalizedPath: string,
  memoryStore?: Map<string, any>
): Promise<Response> {
  const method = request.method.toUpperCase();

  // GET /api/written-tests
  if (method === 'GET' && normalizedPath === '/api/written-tests') {
    const map = new Map<string, any>();
    if (memoryStore) {
      for (const [k, v] of memoryStore.entries()) map.set(k, v);
    }

    const serviceRes = createSafeSupabaseClient(env as Env, request, {
      useServiceRole: true,
      forwardAuthHeader: false,
    });
    if (serviceRes.supabase) {
      try {
        const { data: rows } = await (serviceRes.supabase as any)
          .from('tests')
          .select('*')
          .in('file_type', ['short_question_proctored', 'long_question_proctored']);

        if (Array.isArray(rows)) {
          for (const row of rows) {
            try {
              const parsed = row.instructions ? JSON.parse(row.instructions) : {};
              map.set(row.id, {
                id: row.id,
                title: row.title,
                type: row.file_type === 'short_question_proctored' ? 'short_question' : 'long_question',
                subject: row.subject,
                grade: String(row.grade || '9'),
                stream: row.stream || 'Biology',
                board: row.board || 'fbise',
                due_date: row.due_date || new Date().toISOString(),
                duration_minutes: row.duration_minutes || 45,
                total_marks: row.total_marks || 25,
                pass_marks: row.pass_marks || 10,
                questions: parsed.questions || [],
                instructions: parsed.user_instructions || '',
                status: row.status || 'published',
                created_at: row.created_at || new Date().toISOString(),
                published_at: row.published_at || row.created_at,
                created_by: row.created_by || '',
                created_by_name: 'Admin',
                is_proctored: true,
                file_type: row.file_type,
              });
            } catch {
              // skip malformed instruction rows
            }
          }
        }
      } catch {
        // fallback to memory store only
      }
    }

    return json({ tests: Array.from(map.values()) });
  }

  // POST /api/written-tests
  if (method === 'POST' && normalizedPath === '/api/written-tests') {
    const actor = await resolveAdminActor(request, env);
    if ('response' in actor) return actor.response;
    if (!actor.isAdmin) {
      return json({ error: 'Forbidden: Only administrators can create or modify written tests.' }, 403);
    }

    let body: any = null;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'Invalid JSON payload.' }, 400);
    }

    if (!body?.id || !body?.title || !body?.subject) {
      return json({ error: 'id, title, and subject are required.' }, 400);
    }

    if (memoryStore) {
      memoryStore.set(String(body.id), body);
    }

    try {
      const { error } = await actor.db.from('tests').upsert(
        {
          id: body.id,
          title: body.title,
          subject: body.subject,
          grade: body.grade || '9',
          stream: body.stream || null,
          board: body.board || 'fbise',
          due_date: body.due_date || new Date().toISOString(),
          duration_minutes: body.duration_minutes || 45,
          total_marks: body.total_marks || 25,
          pass_marks: body.pass_marks || 10,
          file_type:
            body.type === 'short_question' ? 'short_question_proctored' : 'long_question_proctored',
          status: body.status || 'draft',
          instructions: JSON.stringify({
            test_type: body.type,
            is_proctored: true,
            is_written_camera: true,
            questions: body.questions || [],
            user_instructions: body.instructions || '',
          }),
          created_by: body.created_by || actor.userId,
          created_at: body.created_at || new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
      if (error) {
        console.warn('[writtenTestsHandler] upsert warning:', error.message);
      }
    } catch {
      // memory store already updated
    }

    return json({ success: true, test: body });
  }

  // POST /api/written-tests/publish/:id
  const publishMatch = /^\/api\/written-tests\/publish\/([^/]+)$/.exec(normalizedPath);
  if (method === 'POST' && publishMatch?.[1]) {
    const testId = decodeURIComponent(publishMatch[1]);
    const actor = await resolveAdminActor(request, env);
    if ('response' in actor) return actor.response;
    if (!actor.isAdmin) {
      return json({ error: 'Forbidden: Only administrators can publish written tests.' }, 403);
    }

    const existingMem = memoryStore?.get(testId);
    if (existingMem && memoryStore) {
      existingMem.status = 'published';
      existingMem.published_at = new Date().toISOString();
      memoryStore.set(testId, existingMem);
    }

    const { error } = await actor.db
      .from('tests')
      .update({ status: 'published', published_at: new Date().toISOString() })
      .eq('id', testId);

    if (error) {
      return json({ error: 'Could not publish test. Please try again.' }, 500);
    }
    return json({ success: true, id: testId, status: 'published' });
  }

  // DELETE /api/written-tests/:id
  const deleteMatch = /^\/api\/written-tests\/([^/]+)$/.exec(normalizedPath);
  if (method === 'DELETE' && deleteMatch?.[1]) {
    const testId = decodeURIComponent(deleteMatch[1]);
    const actor = await resolveAdminActor(request, env);
    if ('response' in actor) return actor.response;
    if (!actor.isAdmin) {
      return json({ error: 'Forbidden: Only administrators can delete tests.' }, 403);
    }

    const url = new URL(request.url);
    const forceDelete =
      url.searchParams.get('force') === 'true' || url.searchParams.get('confirmed') === 'true';

    const subCountRes = await actor.db
      .from('test_submissions')
      .select('id', { count: 'exact', head: true })
      .eq('test_id', testId);

    if (subCountRes.error && !isMissingTableError(subCountRes.error)) {
      return json({ error: 'Could not verify existing student submissions.' }, 500);
    }
    const submissionCount = Number(subCountRes.count || 0);

    let answerCount = 0;
    const ansCountRes = await actor.db
      .from('test_answers')
      .select('id', { count: 'exact', head: true })
      .eq('test_id', testId);
    if (!ansCountRes.error) {
      answerCount = Number(ansCountRes.count || 0);
    }

    if ((submissionCount > 0 || answerCount > 0) && !forceDelete) {
      const detail = [
        submissionCount > 0 ? `${submissionCount} submission(s)` : null,
        answerCount > 0 ? `${answerCount} answer record(s)` : null,
      ]
        .filter(Boolean)
        .join(' and ');
      return json(
        {
          error: `This test has ${detail}. Confirm permanent deletion to remove them.`,
          code: 'HAS_SUBMISSIONS',
          submissionCount,
          answerCount,
          canForceDelete: actor.isAdmin,
        },
        409
      );
    }

    let deletedViaRpc = false;
    if (forceDelete) {
      const rpcRes = await actor.db.rpc('admin_force_delete_test', { p_test_id: testId });
      if (!rpcRes.error) {
        deletedViaRpc = true;
      } else {
        const rpcCode = String(rpcRes.error?.code || '');
        const rpcMsg = String(rpcRes.error?.message || '');
        const missingRpc =
          rpcCode === '42883' ||
          rpcCode === 'PGRST202' ||
          /could not find the function|function .* does not exist/i.test(rpcMsg);
        if (!missingRpc) {
          return json({ error: 'Could not permanently delete this test and its submissions.' }, 500);
        }

        for (const childTable of ['test_grades', 'test_answers', 'test_submission_files', 'test_submissions']) {
          const { error: childErr } = await actor.db.from(childTable).delete().eq('test_id', testId);
          if (childErr && !isMissingTableError(childErr)) {
            return json({ error: 'Could not remove related student records for this test.' }, 500);
          }
        }
        await actor.db.from('test_sessions').update({ test_id: null }).eq('test_id', testId);
        await actor.db.from('test_schedule_entries').update({ linked_test_id: null }).eq('linked_test_id', testId);
      }
    }

    if (!deletedViaRpc) {
      const { data: deletedRows, error: delErr } = await actor.db
        .from('tests')
        .delete()
        .eq('id', testId)
        .select('id');

      if (delErr) {
        const isFk =
          String(delErr?.code || '') === '23503' || /foreign key/i.test(String(delErr?.message || ''));
        return json(
          {
            error: isFk
              ? 'Could not delete test because related student records still exist.'
              : 'Could not delete test. Please try again.',
          },
          isFk ? 409 : 500
        );
      }
      if (!Array.isArray(deletedRows) || deletedRows.length === 0) {
        return json({ error: 'Test not found or delete blocked by database permissions.' }, 404);
      }
    }

    if (memoryStore) {
      memoryStore.delete(testId);
    }

    return json({
      success: true,
      deletedId: testId,
      removedSubmissions: forceDelete ? submissionCount : 0,
      removedAnswers: forceDelete ? answerCount : 0,
    });
  }

  return json({ error: 'Method or route not found.' }, 404);
}
