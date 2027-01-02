import React, { useState, useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowRight,
  ShieldCheck,
  KeyRound,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { consumeEmailLink } from '../../features/auth/emailLink';
import Logo from '../../components/ui/Logo';
import { evaluatePasswordStrength, mapAuthError } from '../../utils/authErrors';

export const ResetPasswordPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const linkKey = `${location.key}:${location.search}:${location.hash}`;

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [recoveryUserId, setRecoveryUserId] = useState<string>();
  const [linkError, setLinkError] = useState<string>();
  const linkAttempt = useRef<{ key: string; result: ReturnType<typeof consumeEmailLink> } | null>(null);
  const [checkingRecovery, setCheckingRecovery] = useState(true);
  const [resetEmail, setResetEmail] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [codeError, setCodeError] = useState<string>();
  const codeInFlight = useRef(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // Strength evaluation
  const strength = evaluatePasswordStrength(password);
  const doPasswordsMatch = password.length > 0 && confirmPassword.length > 0 && password === confirmPassword;

  useEffect(() => {
    let mounted = true;
    // A mounted route may be exercised twice by React StrictMode, but the OTP is single-use.
    if (linkAttempt.current?.key !== linkKey) {
      setRecoveryUserId(undefined);
      setCheckingRecovery(true);
      linkAttempt.current = { key: linkKey, result: consumeEmailLink('recovery') };
    }
    void linkAttempt.current.result.then(({ userId, error }) => {
      if (!mounted) return;
      setRecoveryUserId(userId);
      setLinkError(error);
      setCheckingRecovery(false);
    });
    return () => { mounted = false; };
  }, [linkKey]);

  const handleVerifyResetCode = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (codeInFlight.current || checkingRecovery || recoveryUserId) return;
    const email = resetEmail.trim();
    const token = resetCode.trim();
    if (!email || !/^\d{6,10}$/.test(token)) return;
    codeInFlight.current = true;
    setVerifyingCode(true);
    setCodeError(undefined);
    try {
      const { data, error } = await supabase.auth.verifyOtp({ email, token, type: 'recovery' });
      if (error || !data.session) {
        setCodeError(error ? mapAuthError(error).message : 'This reset code could not be verified. Request a new one and try again.');
        return;
      }
      setResetCode('');
      setLinkError(undefined);
      setRecoveryUserId(data.session.user.id);
    } catch (error) {
      setCodeError(mapAuthError(error).message);
    } finally {
      codeInFlight.current = false;
      setVerifyingCode(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recoveryUserId || submitting) return;
    setErrorMessage(null);

    if (!strength.hasMinLength) {
      setErrorMessage('Password must be at least 8 characters long.');
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage('Passwords do not match. Please re-enter.');
      return;
    }

    setSubmitting(true);
    try {
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (data.session?.user.id !== recoveryUserId) {
        setRecoveryUserId(undefined);
        setLinkError('This recovery session is no longer active. Please request a new link.');
        return;
      }

      const { error } = await supabase.auth.updateUser({
        password,
      });

      if (error) {
        const mapped = mapAuthError(error);
        setErrorMessage(mapped.message);
        return;
      }

      setSuccess(true);
      // Clean up recovery session and navigate to login after brief display
      setTimeout(async () => {
        try {
          await supabase.auth.signOut();
        } catch {}
        navigate('/login', {
          replace: true,
          state: { message: 'Password updated successfully! Please sign in with your new password.' },
        });
      }, 2500);
    } catch (err: any) {
      const mapped = mapAuthError(err);
      setErrorMessage(mapped.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#0D0D0D] text-[#111111] dark:text-[#E5E5E5] flex flex-col justify-between items-center px-4 sm:px-8 py-10 sm:py-12 page-transition">
      {/* Top Header */}
      <div className="w-full max-w-md flex items-center justify-between">
        <Link
          to="/"
          className="inline-flex items-center gap-2 focus-visible:ring-2 focus-visible:ring-[#7C3AED] rounded-lg p-1 transition-transform active:scale-95"
          aria-label="Scholario Home"
        >
          <Logo size="md" variant="full" />
        </Link>
        <Link
          to="/login"
          className="text-xs font-semibold text-[#737373] dark:text-[#A3A3A3] hover:text-[#111111] dark:hover:text-white transition-colors"
        >
          ← Back to Sign In
        </Link>
      </div>

      {/* Main Container */}
      <div className="w-full max-w-md my-auto py-8">
        {checkingRecovery ? (
          <div className="py-12 flex flex-col items-center justify-center gap-3 text-[#737373]">
            <Loader2 size={24} className="animate-spin text-[#7C3AED]" />
            <span className="text-xs font-medium">Verifying password recovery session...</span>
          </div>
        ) : success ? (
          /* Success Screen */
          <div className="p-6 sm:p-8 rounded-3xl bg-white dark:bg-[#141416] border border-black/[0.08] dark:border-white/[0.08] shadow-sm text-center space-y-4 animate-fade-in">
            <div className="w-14 h-14 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
              <CheckCircle2 size={32} />
            </div>
            <h2 className="text-xl font-black text-[#111111] dark:text-white">
              Password Updated Successfully!
            </h2>
            <p className="text-xs text-[#737373] dark:text-[#A3A3A3] leading-relaxed">
              Your password has been changed. Redirecting you to the sign-in page...
            </p>
            <div className="pt-2">
              <Link
                to="/login"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#7C3AED] text-white font-bold text-xs hover:bg-[#6D28D9] transition-colors shadow-xs"
              >
                <span>Sign In Now</span>
                <ArrowRight size={14} />
              </Link>
            </div>
          </div>
        ) : !recoveryUserId ? (
          /* Expired or Missing Link Notice */
          <div className="p-6 sm:p-8 rounded-3xl bg-white dark:bg-[#141416] border border-black/[0.08] dark:border-white/[0.08] shadow-sm text-center space-y-4 animate-fade-in">
            <div className="w-14 h-14 rounded-2xl bg-violet-50 dark:bg-amber-950/40 text-[#6D28D9] dark:text-[#7C3AED] flex items-center justify-center mx-auto">
              <KeyRound size={28} />
            </div>
            <h2 className="text-xl font-black text-[#111111] dark:text-white">
              Reset Link Required
            </h2>
            <p className="text-xs text-[#737373] dark:text-[#A3A3A3] leading-relaxed">
              {linkError || 'Please request a fresh password reset link.'}
            </p>
            <form onSubmit={handleVerifyResetCode} className="space-y-3 text-left">
              <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">Have a reset code from your email?</p>
              <div>
                <label htmlFor="reset-email" className="block pb-1 text-sm font-medium">Email address</label>
                <input id="reset-email" type="email" autoComplete="email" required value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#1A1A1A] text-neutral-900 dark:text-white px-3 py-2 text-sm" />
              </div>
              <div>
                <label htmlFor="reset-code" className="block pb-1 text-sm font-medium">One-time reset code</label>
                <input id="reset-code" type="text" inputMode="numeric" autoComplete="one-time-code" required
                  pattern="[0-9]{6,10}" maxLength={10} value={resetCode}
                  onChange={(e) => setResetCode(e.target.value.replace(/[^0-9]/g, ''))}
                  className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#1A1A1A] text-neutral-900 dark:text-white px-3 py-2 text-sm" />
              </div>
              {codeError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">{codeError}</p>}
              <button type="submit" disabled={verifyingCode}
                className="min-h-[44px] w-full rounded-xl bg-[#7C3AED] px-4 py-2 text-sm font-bold text-neutral-900 disabled:opacity-50">
                {verifyingCode ? 'Verifying code…' : 'Verify reset code'}
              </button>
            </form>
            <div className="pt-2 flex flex-col sm:flex-row gap-2 justify-center">
              <Link
                to="/forgot-password"
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#7C3AED] text-white font-bold text-xs hover:bg-[#6D28D9] transition-colors shadow-xs"
              >
                <span>Request a new link</span>
                <ArrowRight size={14} />
              </Link>
            </div>
          </div>
        ) : (
          /* Reset Password Form */
          <div className="space-y-6">
            <div className="text-left">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#7C3AED]/10 text-[#6D28D9] dark:text-[#7C3AED] text-xs font-bold mb-3">
                <ShieldCheck size={14} />
                <span>Account Security</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-black text-[#111111] dark:text-white tracking-tight mb-2">
                Choose a new password
              </h1>
              <p className="text-xs sm:text-sm text-[#737373] dark:text-[#A3A3A3] leading-relaxed">
                Create a strong password with at least 8 characters to secure your Scholario LMS account.
              </p>
            </div>

            {errorMessage && (
              <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300 animate-fade-in">
                <AlertCircle size={16} className="shrink-0 mt-0.5" />
                <span className="font-medium leading-relaxed">{errorMessage}</span>
              </div>
            )}

            <form onSubmit={handleUpdatePassword} className="space-y-4">
              {/* New Password */}
              <div>
                <label htmlFor="recovery-password" className="block text-xs font-bold uppercase tracking-wider text-[#525252] dark:text-[#A3A3A3] mb-1.5">
                  New Password
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[#737373]">
                    <Lock size={16} />
                  </div>
                  <input
                    id="recovery-password"
                    autoComplete="new-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter new password"
                    required
                    disabled={submitting}
                    className="w-full h-12 pl-10 pr-11 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#D4D4D4] dark:border-[#333333] text-sm text-[#111111] dark:text-white placeholder-[#A3A3A3] focus:outline-hidden focus:border-[#7C3AED] focus:ring-2 focus:ring-[#7C3AED]/20 transition-all font-medium"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-[#737373] hover:text-[#111111] dark:hover:text-white transition-colors cursor-pointer"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>

                {/* Inline password strength indicator */}
                {password.length > 0 && (
                  <div className="mt-2 space-y-1.5 animate-fade-in">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#737373]">Password strength:</span>
                      <span
                        className={`font-bold ${
                          strength.score >= 3
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : strength.score === 2
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {strength.feedback}
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden flex gap-1">
                      {[1, 2, 3, 4].map((step) => (
                        <div
                          key={step}
                          className={`flex-1 h-full rounded-full transition-all duration-300 ${
                            strength.score >= step
                              ? strength.score >= 3
                                ? 'bg-emerald-500'
                                : strength.score === 2
                                ? 'bg-violet-600'
                                : 'bg-rose-500'
                              : 'bg-transparent'
                          }`}
                        />
                      ))}
                    </div>
                    <p className="text-[11px] text-[#737373]">
                      Use at least 8 characters. A mix of letters, numbers and symbols is optional.
                    </p>
                  </div>
                )}
              </div>

              {/* Confirm Password */}
              <div>
                <label htmlFor="recovery-confirm-password" className="block text-xs font-bold uppercase tracking-wider text-[#525252] dark:text-[#A3A3A3] mb-1.5">
                  Confirm New Password
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[#737373]">
                    <Lock size={16} />
                  </div>
                  <input
                    id="recovery-confirm-password"
                    autoComplete="new-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    required
                    disabled={submitting}
                    className="w-full h-12 pl-10 pr-11 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#D4D4D4] dark:border-[#333333] text-sm text-[#111111] dark:text-white placeholder-[#A3A3A3] focus:outline-hidden focus:border-[#7C3AED] focus:ring-2 focus:ring-[#7C3AED]/20 transition-all font-medium"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-[#737373] hover:text-[#111111] dark:hover:text-white transition-colors cursor-pointer"
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                  >
                    {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {confirmPassword.length > 0 && (
                  <p
                    className={`mt-1 text-[11px] font-medium ${
                      doPasswordsMatch
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {doPasswordsMatch ? '✓ Passwords match' : '✗ Passwords do not match'}
                  </p>
                )}
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={submitting || !strength.hasMinLength || !doPasswordsMatch}
                className="w-full min-h-[48px] mt-2 flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl bg-[#7C3AED] hover:bg-[#6D28D9] active:scale-[0.99] transition-all font-extrabold text-sm text-white shadow-md disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-[#7C3AED]"
              >
                {submitting ? (
                  <>
                    <Loader2 size={18} className="animate-spin text-[#111111]" />
                    <span>Updating password…</span>
                  </>
                ) : (
                  <span>Update Password</span>
                )}
              </button>
            </form>
          </div>
        )}
      </div>

      {/* Footer info */}
      <div className="w-full max-w-md pt-6 border-t border-[#F0F0F0] dark:border-[#1F1F1F] text-center">
        <p className="text-[11px] text-[#A3A3A3] dark:text-[#525252]">
          © {new Date().getFullYear()} Scholario · SHS Virtual Academy · Rawalpindi, Pakistan
        </p>
      </div>
    </div>
  );
};

export default ResetPasswordPage;
