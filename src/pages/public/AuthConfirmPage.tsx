import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, Loader2 } from 'lucide-react';
import Logo from '../../components/ui/Logo';
import { consumeEmailLink } from '../../features/auth/emailLink';
import { supabase } from '../../lib/supabase';

export default function AuthConfirmPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const linkKey = `${location.key}:${location.search}:${location.hash}`;
  const attempt = useRef<{ key: string; result: ReturnType<typeof consumeEmailLink> } | null>(null);
  const [error, setError] = useState<string>();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState<'verify' | 'resend'>();
  const operation = useRef(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const lastResend = useRef(0);

  useEffect(() => {
    let mounted = true;
    if (attempt.current?.key !== linkKey) {
      setError(undefined);
      attempt.current = { key: linkKey, result: consumeEmailLink('signup') };
    }
    void attempt.current.result.then((result) => {
      if (!mounted) return;
      if (result.userId) navigate('/', { replace: true });
      else setError(result.error);
    });
    return () => { mounted = false; };
  }, [linkKey, navigate]);

  const verifyCode = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (operation.current || !/^\d{6,10}$/.test(code)) return;
    operation.current = true;
    setBusy('verify');
    setCodeError(undefined);
    setNotice(undefined);
    try {
      const result = await supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code, type: 'signup' });
      if (!result.error && result.data.session && result.data.user?.email_confirmed_at) {
        setCode('');
        navigate('/', { replace: true });
        return;
      }
      setCodeError('This code could not be verified. Check your email address and use the newest code.');
    } catch {
      setCodeError('Verification is temporarily unavailable. Please try again.');
    } finally {
      operation.current = false;
      setBusy(undefined);
    }
  };

  const resend = async () => {
    if (operation.current || !emailInput.current?.reportValidity()) return;
    if (Date.now() - lastResend.current < 45_000) {
      setNotice('Please wait before requesting another verification email.');
      return;
    }
    lastResend.current = Date.now();
    operation.current = true;
    setBusy('resend');
    setCodeError(undefined);
    try {
      await supabase.auth.resend({
        type: 'signup',
        email: email.trim().toLowerCase(),
        options: { emailRedirectTo: `${window.location.origin}/auth/confirm` },
      });
    } catch { /* Keep the response identical regardless of account status. */ }
    finally {
      setNotice('If that address has an unverified signup, look for a new verification email. Use the newest code.');
      operation.current = false;
      setBusy(undefined);
    }
  };

  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-4 bg-[#FAFAFA] dark:bg-[#0D0D0D] text-[#111111] dark:text-white">
      <Link to="/" aria-label="Scholario Home"><Logo size="md" variant="full" /></Link>
      <div className="w-full max-w-md mt-6 p-6 rounded-3xl text-center space-y-4 bg-white dark:bg-[#141416] border border-black/[0.08] dark:border-white/[0.08]">
        {error ? (
          <div className="space-y-4">
            <AlertCircle size={24} className="mx-auto text-amber-600" />
            <h1 className="text-xl font-black">Couldn’t verify this link</h1>
            <p role="alert" className="text-sm">{error}</p>
            <form onSubmit={verifyCode} className="space-y-3 text-left">
              <div>
                <label htmlFor="confirm-email" className="block pb-1 text-sm font-medium">Email address</label>
                <input ref={emailInput} id="confirm-email" type="email" autoComplete="email" required
                  value={email} onChange={(event) => setEmail(event.target.value)}
                  className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#1A1A1A] text-neutral-900 dark:text-white px-3 py-2 text-sm" />
              </div>
              <div>
                <label htmlFor="confirm-code" className="block pb-1 text-sm font-medium">Email verification code</label>
                <input id="confirm-code" type="text" inputMode="numeric" autoComplete="one-time-code"
                  pattern="[0-9]{6,10}" maxLength={10} required value={code}
                  onChange={(event) => setCode(event.target.value.replace(/[^0-9]/g, ''))}
                  className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#1A1A1A] text-neutral-900 dark:text-white px-3 py-2 text-sm" />
              </div>
              {codeError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">{codeError}</p>}
              {notice && <p role="status" className="text-sm text-neutral-700 dark:text-neutral-300">{notice}</p>}
              <button type="submit" disabled={Boolean(busy)} className="min-h-[44px] w-full rounded-xl bg-[#F4C430] px-4 py-2 text-sm font-bold text-neutral-900 disabled:opacity-50">
                {busy === 'verify' ? 'Verifying…' : 'Verify email'}
              </button>
              <button type="button" onClick={resend} disabled={Boolean(busy)} className="min-h-[44px] w-full rounded-xl border border-neutral-300 px-4 py-2 text-sm font-semibold disabled:opacity-50">
                {busy === 'resend' ? 'Requesting…' : 'Resend verification email'}
              </button>
            </form>
            <Link to="/login" className="inline-block px-5 py-3 rounded-xl bg-[#F4C430] text-[#111111] font-bold">
              Go to sign in
            </Link>
          </div>
        ) : (
          <div role="status" className="space-y-3">
            <Loader2 size={24} className="animate-spin mx-auto text-[#F4C430]" />
            <h1 className="text-xl font-black">Verifying your email…</h1>
          </div>
        )}
      </div>
    </main>
  );
}
