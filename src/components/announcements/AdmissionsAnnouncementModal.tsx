import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  X,
  Megaphone,
  ArrowRight,
  Layers,
  PhoneCall,
  ExternalLink,
} from 'lucide-react';
import { useAuth } from '../../features/auth/AuthContext';
import { getEnrollmentsForStudent, getFeeStatus } from '../../lib/db';
import { getAcademicConfig } from '../../lib/academicConfig';

import RevisionTestSession, { REVISION_TEST_SESSION_VERSION } from '../home/RevisionTestSession';

const SHS_LOGO_URL = 'https://pub-51ccade1f191417389ac7df61830c670.r2.dev/IMG-20260627-WA0049.jpg';
const DISMISS_KEY = 'scholario_admissions_dismissed_until';
const DISMISS_VERSION_KEY = 'scholario_admissions_dismissed_version';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export const AdmissionsAnnouncementModal: React.FC = () => {
  const { session, profile } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [isOpen, setIsOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [config] = useState(getAcademicConfig());
  const announcementVersion = config.announcementVersion + '-' + REVISION_TEST_SESSION_VERSION;
  const modalContainerRef = useRef<HTMLDivElement>(null);

  // Set mounted client-side for React portal
  useEffect(() => {
    setMounted(true);
  }, []);

  // Check if current route is an excluded path (login, register, checkout, onboarding)
  const isExcludedRoute = useCallback((pathname: string) => {
    const p = pathname.toLowerCase();
    return (
      p.includes('/login') ||
      p.includes('/register') ||
      p.includes('/checkout') ||
      p.includes('/unregistered') ||
      p.includes('/onboarding')
    );
  }, []);

  // Visibility logic:
  // - Show only to logged-out visitors and students with no active enrollment.
  // - Never show to enrolled or paid students, teachers, or admins.
  // - Show once, remember dismissal for 7 days (unless new version published).
  // - Open after a 2-second delay.
  // - Never on excluded routes.
  useEffect(() => {
    if (!mounted) return;

    if (isExcludedRoute(location.pathname)) {
      setIsOpen(false);
      return;
    }

    // Never show to staff or admins
    if (profile?.role === 'admin' || profile?.role === 'teacher') {
      setIsOpen(false);
      return;
    }

    // Check dismissal cookie/localStorage
    try {
      const dismissedUntil = localStorage.getItem(DISMISS_KEY);
      const dismissedVersion = localStorage.getItem(DISMISS_VERSION_KEY);
      const now = Date.now();

      // If dismissed within 7 days and version matches, suppress
      if (
        dismissedUntil &&
        dismissedVersion === announcementVersion &&
        now < parseInt(dismissedUntil, 10)
      ) {
        setIsOpen(false);
        return;
      }
    } catch {}

    let isCancelled = false;

    // If student is logged in, check if they have active enrollment or paid status
    if (session && profile?.id) {
      Promise.all([
        getEnrollmentsForStudent(profile.id).catch(() => []),
        getFeeStatus(profile.id).catch(() => null),
      ]).then(([enrolls, feeStat]) => {
        if (isCancelled) return;
        const hasEnrollments = Array.isArray(enrolls) && enrolls.length > 0;
        const isPaid = feeStat?.status === 'paid';

        if (hasEnrollments || isPaid) {
          setIsOpen(false);
          return;
        }

        // Student has no active enrollments: show after 2-second delay
        const timer = setTimeout(() => {
          if (!isCancelled) setIsOpen(true);
        }, 2000);
        return () => clearTimeout(timer);
      });
    } else if (!session) {
      // Logged out visitor: show after 2-second delay
      const timer = setTimeout(() => {
        if (!isCancelled) setIsOpen(true);
      }, 2000);
      return () => clearTimeout(timer);
    }

    return () => {
      isCancelled = true;
    };
  }, [mounted, session, profile, location.pathname, announcementVersion, isExcludedRoute]);

  // Lock body scroll when modal is active
  useEffect(() => {
    if (isOpen && mounted) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = originalOverflow;
      };
    }
  }, [isOpen, mounted]);

  // Close handler: remembers dismissal for 7 days
  const handleClose = useCallback(() => {
    setIsOpen(false);
    try {
      localStorage.setItem(DISMISS_KEY, (Date.now() + SEVEN_DAYS_MS).toString());
      localStorage.setItem(DISMISS_VERSION_KEY, announcementVersion);
    } catch {}
  }, [announcementVersion]);

  // ESC key closes modal
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, handleClose]);

  // Focus trap implementation
  useEffect(() => {
    if (!isOpen || !modalContainerRef.current) return;
    const modal = modalContainerRef.current;
    const focusableElements = modal.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    );
    const firstElement = focusableElements[0];
    const lastElement = focusableElements[focusableElements.length - 1];

    if (firstElement) {
      firstElement.focus();
    }

    const handleTabKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      if (e.shiftKey) {
        if (document.activeElement === firstElement) {
          lastElement.focus();
          e.preventDefault();
        }
      } else {
        if (document.activeElement === lastElement) {
          firstElement.focus();
          e.preventDefault();
        }
      }
    };

    modal.addEventListener('keydown', handleTabKey);
    return () => modal.removeEventListener('keydown', handleTabKey);
  }, [isOpen]);

  if (!isOpen || !mounted) return null;

  const handleApplyNow = () => {
    handleClose();
    navigate('/register');
  };

  const handleLogin = () => {
    handleClose();
    navigate('/login');
  };

  const handleWhatsApp = () => {
    window.open(config.whatsappDirectLink, '_blank', 'noopener,noreferrer');
  };

  const modalElement = (
    <div
      className="fixed inset-0 z-[99999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-xs overscroll-contain animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admissions-announcement-title"
    >
      {/* Click outside to close backdrop */}
      <div
        className="fixed inset-0"
        onClick={handleClose}
        aria-hidden="true"
      />

      {/* Main Dialog Container: Mobile bottom sheet (max 85% height), Desktop centered modal (max 560px) */}
      <div
        ref={modalContainerRef}
        className="relative w-full sm:max-w-[560px] bg-white dark:bg-[#0B1120] rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[85dvh] sm:max-h-[88vh] animate-in slide-in-from-bottom sm:zoom-in-95 duration-200 z-10"
      >
        {/* Mobile handle indicator */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-[#F5F3FF]">
          <div className="w-10 h-1 bg-[#C4B5FD] rounded-full" />
        </div>

        {/* ─── 1. Header Bar (Light Violet Surface) ─── */}
        <div className="bg-gradient-to-r from-[#F5F3FF] to-[#EDE9FE] border-b border-[#DDD6FE] px-4 py-3 sm:px-6 sm:py-3.5 flex items-center justify-between text-[#1E1B2E] shrink-0 shadow-xs">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-full bg-[#7C3AED] flex items-center justify-center text-white shrink-0">
              <Megaphone size={14} className="animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1
                  id="admissions-announcement-title"
                  className="text-xs sm:text-sm font-black tracking-wider uppercase text-[#1E1B2E]"
                >
                  Admissions {config.sessionLabel} Now Open
                </h1>
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-black tracking-wide uppercase bg-[#16a34a] text-white">
                  <span className="w-1 h-1 rounded-full bg-white animate-ping" />
                  Open
                </span>
              </div>
            </div>
          </div>
          <button
            onClick={handleClose}
            className="p-1.5 rounded-lg bg-white hover:bg-[#EDE9FE] text-[#4C1D95] border border-[#DDD6FE] transition-all cursor-pointer min-w-[36px] min-h-[36px] flex items-center justify-center"
            aria-label="Close Announcement"
            title="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* ─── Scrollable Modal Body ─── */}
        <div className="overflow-y-auto p-4 sm:p-5 space-y-4 text-slate-800 dark:text-slate-200 select-text overscroll-contain flex-1">
          <RevisionTestSession compact />
          {/* ─── 2. Hero Card (Light Lavender Surface) ─── */}
          <div className="relative rounded-2xl bg-gradient-to-br from-[#F7F5FF] to-[#EDE9FE] border border-[#DDD6FE] p-4 text-[#1E1B2E] overflow-hidden shadow-xs">
            {/* Ambient violet corner flare */}
            <div className="absolute -top-12 -right-12 w-32 h-32 bg-[#7C3AED]/10 rounded-full blur-2xl pointer-events-none" />

            {/* Top row: SHS Academy branding & Badge */}
            <div className="flex items-center justify-between gap-3 mb-2.5 relative">
              <div className="flex items-center gap-2">
                <img
                  src={SHS_LOGO_URL}
                  alt="SHS Virtual Academy"
                  className="w-7 h-7 rounded-full object-cover border border-[#7C3AED]"
                  referrerPolicy="no-referrer"
                />
                <span className="text-xs font-black tracking-tight text-[#1E1B2E]">
                  SHS Virtual Academy
                </span>
              </div>
            </div>

            {/* Hook Line */}
            <p className="text-xs text-[#334155] mb-3 leading-relaxed relative">
              <span className="font-bold text-[#1E1B2E]">Live classes, notes, attendance and tests.</span> Enroll 100% online.
              <span className="block text-[11px] text-[#64748B] mt-0.5">
                Boards: FBISE, Punjab, Sindh, KPK, Balochistan, A/O Levels, IELTS prep.
              </span>
            </p>

            {/* ─── 3. Fee Cards from Config: Side by side on tablet/desktop ─── */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 relative">
              {/* Matric Card */}
              <div className="bg-white border border-[#E4DDF8] rounded-xl p-3 flex flex-col justify-between shadow-2xs">
                <div className="flex items-center justify-between gap-1 mb-1">
                  <span className="text-xs font-black text-[#6D28D9] uppercase tracking-wide">
                    {config.feeGroups.matric.name}
                  </span>
                </div>
                <div className="text-sm font-extrabold text-[#1E1B2E]">
                  All Subjects: PKR {config.feeGroups.matric.allSubjectsFee.toLocaleString()}
                  <span className="text-[10px] text-[#64748B] font-normal"> /{config.billingLabel}</span>
                </div>
                <div className="text-[11px] text-[#64748B] mt-0.5">
                  Per Subject: <span className="text-[#1E1B2E] font-semibold">PKR {config.feeGroups.matric.perSubjectFee.toLocaleString()}</span>
                </div>
              </div>

              {/* FSC Card */}
              <div className="bg-white border border-[#E4DDF8] rounded-xl p-3 flex flex-col justify-between shadow-2xs">
                <div className="flex items-center justify-between gap-1 mb-1">
                  <span className="text-xs font-black text-[#6D28D9] uppercase tracking-wide">
                    {config.feeGroups.fsc.name}
                  </span>
                </div>
                <div className="text-sm font-extrabold text-[#1E1B2E]">
                  All Subjects: PKR {config.feeGroups.fsc.allSubjectsFee.toLocaleString()}
                  <span className="text-[10px] text-[#64748B] font-normal"> /{config.billingLabel}</span>
                </div>
                <div className="text-[11px] text-[#64748B] mt-0.5">
                  Per Subject: <span className="text-[#1E1B2E] font-semibold">PKR {config.feeGroups.fsc.perSubjectFee.toLocaleString()}</span>
                </div>
              </div>
            </div>
          </div>

          {/* ─── 5. How to Enroll: ONE compact 4-step stepper ─── */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div className="flex items-center gap-2 mb-3">
              <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 flex items-center justify-center shrink-0">
                <Layers size={15} />
              </div>
              <h3 className="text-xs sm:text-sm font-black text-slate-900 dark:text-white">
                How to Enroll in 4 Easy Steps
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {/* Step 1 */}
              <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-[#7C3AED] text-white text-[10px] font-black flex items-center justify-center shrink-0 mt-0.5">
                  1
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#1E1B2E]">
                    Sign in with Google
                  </div>
                  <div className="text-[11px] text-[#64748B] mt-0.5 leading-snug">
                    Continue with your Google account to create your student profile.
                  </div>
                </div>
              </div>

              {/* Step 2 */}
              <div className="p-2.5 rounded-xl border border-[#E4DDF8] bg-[#F7F5FF]/70 flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-[#7C3AED] text-white text-[10px] font-black flex items-center justify-center shrink-0 mt-0.5">
                  2
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#1E1B2E]">
                    Choose Board &amp; Subjects
                  </div>
                  <div className="text-[11px] text-[#64748B] mt-0.5 leading-snug">
                    Select your academic board, grade, and subjects or full package.
                  </div>
                </div>
              </div>

              {/* Step 3 */}
              <div className="p-2.5 rounded-xl border border-[#E4DDF8] bg-[#F7F5FF]/70 flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-[#7C3AED] text-white text-[10px] font-black flex items-center justify-center shrink-0 mt-0.5">
                  3
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#1E1B2E]">
                    Pay &amp; Upload Receipt
                  </div>
                  <div className="text-[11px] text-[#64748B] mt-0.5 leading-snug">
                    Transfer fee via Easypaisa or JazzCash and upload proof screenshot.
                  </div>
                </div>
              </div>

              {/* Step 4 */}
              <div className="p-2.5 rounded-xl border border-[#E4DDF8] bg-[#F7F5FF]/70 flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-[#7C3AED] text-white text-[10px] font-black flex items-center justify-center shrink-0 mt-0.5">
                  4
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#1E1B2E]">
                    Dashboard Unlocks
                  </div>
                  <div className="text-[11px] text-[#64748B] mt-0.5 leading-snug">
                    Class timetable, lecture vaults, and Sage AI unlock upon verification.
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* ─── 6. Help Row: WhatsApp Hotline ─── */}
          <div className="p-3 bg-slate-100 dark:bg-slate-800/60 rounded-xl flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2">
              <PhoneCall size={15} className="text-[#082B5C] dark:text-blue-400 shrink-0" />
              <span className="text-slate-700 dark:text-slate-300 text-[11px] sm:text-xs">
                Questions? Message admissions on WhatsApp.
              </span>
            </div>
            <button
              type="button"
              onClick={handleWhatsApp}
              className="px-3 py-1.5 rounded-lg bg-[#25D366] hover:bg-[#20ba59] text-white font-bold text-[11px] transition-all flex items-center gap-1 shrink-0 cursor-pointer min-h-[36px]"
            >
              <span>WhatsApp</span>
              <ExternalLink size={11} />
            </button>
          </div>
        </div>

        {/* ─── 7. Sticky Footer: Primary Register & Apply + Sign In + Maybe Later ─── */}
        <div className="bg-slate-50 dark:bg-[#080E1A] border-t border-slate-200 dark:border-slate-800 p-3 sm:p-4 flex flex-col sm:flex-row items-center justify-between gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleClose}
            className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 py-1.5 px-3 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors order-3 sm:order-1 cursor-pointer"
          >
            Maybe later
          </button>

          <div className="flex items-center gap-2 w-full sm:w-auto order-1 sm:order-2">
            <button
              type="button"
              onClick={handleLogin}
              className="flex-1 sm:flex-initial px-4 py-2.5 rounded-xl border border-[#DDD6FE] text-[#6D28D9] hover:bg-[#EDE9FE] text-xs font-bold transition-all text-center cursor-pointer min-h-[44px] flex items-center justify-center"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={handleApplyNow}
              className="flex-1 sm:flex-initial px-6 py-2.5 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-black shadow-sm transition-all flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px]"
            >
              <span>Register &amp; Apply</span>
              <ArrowRight size={13} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(modalElement, document.body);
};

export default AdmissionsAnnouncementModal;
