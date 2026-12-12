import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, Loader2 } from 'lucide-react';
import Logo from '../../components/ui/Logo';
import { consumeEmailLink } from '../../features/auth/emailLink';

export default function AuthConfirmPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const linkKey = `${location.key}:${location.search}:${location.hash}`;
  const attempt = useRef<{ key: string; result: ReturnType<typeof consumeEmailLink> } | null>(null);
  const [error, setError] = useState<string>();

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

  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-4 bg-[#FAFAFA] dark:bg-[#0D0D0D] text-[#111111] dark:text-white">
      <Link to="/" aria-label="Scholario Home"><Logo size="md" variant="full" /></Link>
      <div className="w-full max-w-md mt-6 p-6 rounded-3xl text-center space-y-4 bg-white dark:bg-[#141416] border border-black/[0.08] dark:border-white/[0.08]">
        {error ? (
          <div role="alert" className="space-y-4">
            <AlertCircle size={24} className="mx-auto text-amber-600" />
            <h1 className="text-xl font-black">Couldn’t verify this link</h1>
            <p className="text-sm">{error}</p>
            <Link to="/login" className="inline-block px-5 py-3 rounded-xl bg-[#F4C430] text-[#111111] font-bold">
              Go to sign in
            </Link>
            <p className="text-xs text-[#737373] dark:text-[#A3A3A3]">
              Sign in to request a fresh link if your email hasn’t been verified yet.
            </p>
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
