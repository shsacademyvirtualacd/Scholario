import { useState, type ReactNode } from 'react';
import { useAuth } from '../../features/auth/AuthContext';
import { supabase } from '../../lib/supabase';

export default function TemporaryPasswordGate({ children }: { children: ReactNode }) {
  const { session, signOut } = useAuth();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);

  const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
  if (
    !session ||
    session.user.app_metadata.scholario_must_change_password !== true ||
    pathname === '/reset-password' ||
    pathname === '/auth/confirm'
  ) {
    return <>{children}</>;
  }

  async function leave() {
    await signOut();
    window.location.replace('/login');
  }

  return <main className="grid min-h-screen place-items-center bg-neutral-50 p-4 dark:bg-neutral-950">
    <form className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 text-neutral-900 shadow dark:bg-neutral-900 dark:text-white"
      onSubmit={async e => {
        e.preventDefault();
        if (busy || !session) return;
        setError('');
        if (password !== again) { setError('The passwords don’t match.'); return; }
        setBusy(true);
        try {
          const r = await fetch('/api/auth/change-temporary-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
            body: JSON.stringify({ password }),
          });
          const data = await r.json().catch(() => null);
          if (!r.ok || data?.ok !== true) { setError(data?.error || 'Could not change your password.'); return; }
          setChanged(true);
          await supabase.auth.signOut({ scope: 'global' });
          window.location.replace('/login');
        } catch { setError('Could not complete this step. Please sign out and try again.'); }
        finally { setPassword(''); setAgain(''); setBusy(false); }
      }}>
      <h1 className="text-xl font-bold">{changed ? 'Password changed' : 'Choose your own password'}</h1>
      <p className="text-sm text-neutral-500 dark:text-neutral-400">
        {changed ? 'Sign in again using your new password.' : 'You signed in with a temporary password. Choose a new one before continuing to Scholario.'}
      </p>
      {!changed && <>
        <label className="block text-sm">New password (at least 12 characters)
          <input className="mt-1 w-full rounded-lg border border-neutral-400 bg-transparent px-3 py-2" type="password" autoComplete="new-password"
            required minLength={12} maxLength={72} value={password} onChange={e => setPassword(e.target.value)} />
        </label>
        <label className="block text-sm">Confirm new password
          <input className="mt-1 w-full rounded-lg border border-neutral-400 bg-transparent px-3 py-2" type="password" autoComplete="new-password"
            required minLength={12} maxLength={72} value={again} onChange={e => setAgain(e.target.value)} />
        </label>
      </>}
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
      <div className="flex items-center justify-between gap-2">
        <button type="button" disabled={busy} onClick={() => void leave()} className="text-sm underline">Sign out</button>
        {!changed && <button type="submit" disabled={busy} className="rounded-lg bg-[#F4C430] px-4 py-2 text-sm font-bold text-neutral-900 disabled:opacity-50">
          {busy ? 'Changing…' : 'Save new password'}
        </button>}
      </div>
    </form>
  </main>;
}
