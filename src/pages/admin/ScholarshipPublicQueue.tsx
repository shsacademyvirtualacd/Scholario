import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../features/auth/AuthContext';

type Application = {
  id: string;
  full_name: string;
  email: string;
  grade: string;
  stream_key: string;
  motivation: string;
  status: string;
  approval_email_sent_at?: string | null;
};

type Status = 'pending' | 'approved' | 'declined';
const endpoint = '/api/admin/scholarship-intake';

export default function ScholarshipPublicQueue() {
  const { session } = useAuth();
  const token = session?.access_token;
  const [status, setStatus] = useState<Status>('pending');
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<{ applications: Application[]; count: number }>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const call = useCallback(
    async (path: string, body?: { id: string; decision: Status }, signal?: AbortSignal) => {
      const res = await fetch(endpoint + path, {
        signal,
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Scholarship request failed.');
      return data;
    },
    [token]
  );

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      setResult(await call('?status=' + status + '&offset=' + offset, undefined, signal));
    },
    [call, status, offset]
  );

  useEffect(() => {
    if (!token) return;
    const c = new AbortController();
    void refresh(c.signal).catch((e) => {
      if (!c.signal.aborted) setNotice(e.message);
    });
    return () => c.abort();
  }, [token, refresh]);

  async function decide(id: string, decision: Status, isResend = false) {
    if (
      !isResend &&
      !window.confirm(
        decision === 'approved'
          ? 'Approve this applicant, automatically create their student account (with board, grade and stream), and email their temporary password and login link? No paid access is granted.'
          : 'Decline this applicant and email them your decision?'
      )
    ) {
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      const data = await call('', { id, decision });
      const baseMsg = isResend
        ? 'Email delivery retried without creating a duplicate account.'
        : decision === 'approved'
          ? 'Applicant approved and student account provisioned.'
          : 'Application declined.';
      const mailMsg = data.emailAccepted
        ? decision === 'approved'
          ? ' Temporary password and login link emailed to the student.'
          : ' Applicant decision email sent.'
        : ` Applicant email failed (${data.emailError || 'delivery error'}). You can retry safely from the Approved tab without creating another account.`;
      const adminMsg = data.adminEmailAccepted ? '' : ' Admin notification email could not be sent.';
      setNotice(baseMsg + mailMsg + adminMsg);
      await refresh();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto max-w-4xl space-y-4 text-neutral-900 dark:text-neutral-100">
      <h1 className="text-2xl font-black">Front-page applications</h1>
      <p className="text-sm text-neutral-700 dark:text-neutral-300">
        Only email-confirmed public applications appear here. Approving creates the student’s Scholario account (board, grade, and stream) and emails them a random temporary password with their login link, without granting paid classes or booklets.
      </p>
      <div className="flex flex-wrap gap-2">
        {(['pending', 'approved', 'declined'] as const).map((s) => (
          <button
            type="button"
            key={s}
            disabled={busy}
            aria-pressed={status === s}
            className="min-h-11 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-4 capitalize text-sm aria-pressed:border-neutral-950 dark:aria-pressed:border-[#F4C430] aria-pressed:font-bold"
            onClick={() => {
              if (status !== s) {
                setStatus(s);
                setOffset(0);
                setResult(undefined);
                setNotice('');
              }
            }}
          >
            {s}
          </button>
        ))}
      </div>
      {notice && (
        <p role="status" className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 text-sm">
          {notice}
        </p>
      )}
      {!result && !notice && <p className="text-sm">Loading…</p>}
      {result?.applications.length === 0 && <p className="text-sm">No {status} applications on this page.</p>}
      {result?.applications.map((row) => (
        <article
          key={row.id}
          className="space-y-2 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-bold">{row.full_name}</p>
            {status === 'approved' && (
              <span
                className={
                  row.approval_email_sent_at
                    ? 'rounded-lg bg-emerald-100 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-300 px-2.5 py-0.5 text-xs font-bold'
                    : 'rounded-lg bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-300 px-2.5 py-0.5 text-xs font-bold'
                }
              >
                {row.approval_email_sent_at ? 'Temp password email sent ✓' : 'Email pending — retry below'}
              </span>
            )}
          </div>
          <p className="break-all text-sm text-neutral-700 dark:text-neutral-300">{row.email}</p>
          <p className="text-sm text-neutral-700 dark:text-neutral-300">
            {row.grade === 'IELTS' ? 'IELTS' : 'Grade ' + row.grade} · {row.stream_key.replace(/-/g, ' ')}
          </p>
          <p className="whitespace-pre-wrap break-words text-sm">{row.motivation}</p>
          {status === 'pending' ? (
            <div className="flex flex-wrap gap-3 pt-1">
              <button
                className="min-h-11 rounded-xl bg-neutral-950 dark:bg-[#F4C430] px-4 text-sm font-bold text-white dark:text-neutral-950 disabled:opacity-50"
                disabled={busy}
                onClick={() => void decide(row.id, 'approved')}
              >
                Approve &amp; Create Account
              </button>
              <button
                className="min-h-11 rounded-xl border border-neutral-300 dark:border-neutral-700 px-4 text-sm font-semibold disabled:opacity-50"
                disabled={busy}
                onClick={() => void decide(row.id, 'declined')}
              >
                Decline
              </button>
            </div>
          ) : (
            <button
              className="min-h-11 text-sm font-semibold underline disabled:opacity-50"
              disabled={busy}
              onClick={() => void decide(row.id, status, true)}
            >
              {status === 'approved' ? 'Retry temporary password email' : 'Retry decision email'}
            </button>
          )}
        </article>
      ))}
      {result && (
        <div className="flex gap-4">
          <button
            className="min-h-11 text-sm font-semibold underline disabled:opacity-40"
            disabled={busy || !offset}
            onClick={() => {
              setResult(undefined);
              setOffset((n) => n - 25);
            }}
          >
            Previous
          </button>
          <button
            className="min-h-11 text-sm font-semibold underline disabled:opacity-40"
            disabled={busy || offset + 25 >= result.count}
            onClick={() => {
              setResult(undefined);
              setOffset((n) => n + 25);
            }}
          >
            Next
          </button>
        </div>
      )}
    </section>
  );
}
