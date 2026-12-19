import type { EventContext } from '@cloudflare/workers-types';
import type { Env } from '../../../env';
import {
  createSafeSupabaseClient,
  extractBearerToken,
  resolveAuthenticatedSupabaseClient,
} from '../../../_lib/supabaseAuth';

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function isMissingTableError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return code === '42P01' || code === 'PGRST205' || /does not exist|could not find the table/i.test(msg);
}

export async function onRequestDelete(context: EventContext<Env, any, any>): Promise<Response> {
  const { request, env, params } = context;
  const testId = Array.isArray(params.testId) ? params.testId[0] : params.testId;
  if (!testId) {
    return json({ error: 'Test ID missing' }, 400);
  }

  const token = extractBearerToken(request);
  if (!token) {
    return json({ error: 'Unauthorized: Missing sign-in token. Please sign in again.' }, 401);
  }

  const authResolution = resolveAuthenticatedSupabaseClient(request, env);
  if (!authResolution.auth) {
    console.error('[tests/del] Auth client init failed:', {
      missingVars: authResolution.missingVars,
    });
    return json(
      {
        error:
          authResolution.errorMessage ||
          'Server database configuration is incomplete. Unable to verify session.',
        missingVars: authResolution.missingVars,
      },
      500
    );
  }

  const { supabase: userClient } = authResolution.auth;
  const { data: userData, error: userErr } = await userClient.auth.getUser(token);
  if (userErr || !userData?.user) {
    return json({ error: 'Unauthorized: Session expired or invalid. Please sign in again.' }, 401);
  }
  const userId = userData.user.id;

  // Use service role (only after verifying caller JWT) for reliable role check & delete audit
  const serviceRes = createSafeSupabaseClient(env, request, {
    useServiceRole: true,
    forwardAuthHeader: false,
  });
  const db: any = serviceRes.supabase || userClient;

  // Strictly select only profiles.role (live profiles has no email/grade columns)
  const { data: profile, error: profErr } = await db
    .from('profiles')
    .select('role')
    .eq('id', userId)
    .maybeSingle();

  if (profErr) {
    return json({ error: `Unable to verify account role: ${profErr.message}` }, 500);
  }

  const role = String(profile?.role || '').trim().toLowerCase();
  const isAdmin = role === 'admin' || role === 'super_admin';
  const isTeacher = role === 'teacher';

  if (!isAdmin && !isTeacher) {
    return json({ error: 'Forbidden: Only administrators or test owners can delete tests.' }, 403);
  }

  const { data: test, error: fetchErr } = await db
    .from('tests')
    .select('*')
    .eq('id', testId)
    .maybeSingle();

  if (fetchErr) {
    return json({ error: `Failed to load test: ${fetchErr.message}` }, 500);
  }
  if (!test) {
    return json({ error: 'Test not found.' }, 404);
  }

  if (!isAdmin) {
    const ownerIds = new Set(
      [test.created_by, test.teacher_id].filter((v) => typeof v === 'string' && v.trim().length > 0)
    );
    if (!ownerIds.has(userId)) {
      return json(
        { error: 'Forbidden: Teachers can only delete tests they created or are assigned to.' },
        403
      );
    }
  }

  const url = new URL(request.url);
  const forceDelete =
    url.searchParams.get('force') === 'true' || url.searchParams.get('confirmed') === 'true';

  // Preserve student records unless admin explicitly confirms force deletion
  let submissionCount = 0;
  const subCountRes = await db
    .from('test_submissions')
    .select('id', { count: 'exact', head: true })
    .eq('test_id', testId);
  if (subCountRes.error && !isMissingTableError(subCountRes.error)) {
    console.error('[tests/del] submission count error:', subCountRes.error);
    return json({ error: 'Could not verify existing student submissions.' }, 500);
  }
  submissionCount = Number(subCountRes.count || 0);

  let answerCount = 0;
  const ansCountRes = await db
    .from('test_answers')
    .select('id', { count: 'exact', head: true })
    .eq('test_id', testId);
  if (!ansCountRes.error) {
    answerCount = Number(ansCountRes.count || 0);
  } else if (!isMissingTableError(ansCountRes.error)) {
    console.warn('[tests/del] test_answers count check skipped:', ansCountRes.error.message);
  }

  if ((submissionCount > 0 || answerCount > 0) && (!forceDelete || !isAdmin)) {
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
        canForceDelete: isAdmin,
      },
      409
    );
  }

  let deletedViaRpc = false;
  if (forceDelete && isAdmin) {
    // Prefer single-transaction RPC when installed in Supabase
    const rpcRes = await db.rpc('admin_force_delete_test', { p_test_id: testId });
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
        console.error('[tests/del] admin_force_delete_test RPC error:', rpcRes.error);
        return json({ error: 'Could not permanently delete this test and its submissions.' }, 500);
      }

      // Fallback ordered cleanup when RPC migration has not been run yet
      for (const childTable of ['test_grades', 'test_answers', 'test_submission_files', 'test_submissions']) {
        const { error: childErr } = await db.from(childTable).delete().eq('test_id', testId);
        if (childErr && !isMissingTableError(childErr)) {
          console.error(`[tests/del] failed clearing ${childTable}:`, childErr);
          return json({ error: 'Could not remove related student records for this test.' }, 500);
        }
      }
      // Safely unlink schedule references if present
      await db.from('test_sessions').update({ test_id: null }).eq('test_id', testId);
      await db.from('test_schedule_entries').update({ linked_test_id: null }).eq('linked_test_id', testId);
    }
  }

  if (!deletedViaRpc) {
    const { data: deletedRows, error: delErr } = await db
      .from('tests')
      .delete()
      .eq('id', testId)
      .select('id');

    if (delErr) {
      console.error('[tests/del] database delete error:', delErr);
      const isFk = String(delErr?.code || '') === '23503' || /foreign key/i.test(String(delErr?.message || ''));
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
      return json({ error: 'Delete blocked by database permissions.' }, 403);
    }
  }

  // Delete R2 asset only AFTER the database row is confirmed removed
  if (test.file_path && env.NOTES_BUCKET) {
    try {
      await env.NOTES_BUCKET.delete(test.file_path);
    } catch (e) {
      console.warn('R2 file deletion warning:', e);
    }
  }

  return json({
    success: true,
    deletedId: testId,
    removedSubmissions: forceDelete && isAdmin ? submissionCount : 0,
    removedAnswers: forceDelete && isAdmin ? answerCount : 0,
  });
}
