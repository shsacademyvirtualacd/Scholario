import React from 'react';
import Navbar from '../layout/Navbar';
import Footer from '../layout/Footer';
import StudentShell from '../student/StudentShell';
import TeacherShell from '../teacher/TeacherShell';
import AdminShell from '../admin/AdminShell';
import { useAuth } from '../../features/auth/AuthContext';
import type { PolicyDefinition } from '../../config/policies';

export interface PolicyContextInfo {
  isLoggedIn: boolean;
  loading: boolean;
  role: 'student' | 'teacher' | 'admin' | null;
  dashboardHomePath: string;
  policiesIndexPath: string;
  getPolicyHref: (policy: PolicyDefinition) => string;
  acceptedDateLabel: string | null;
}

export function usePolicyContext(): PolicyContextInfo {
  const { session, profile, loading, rosterRejected, suspended } = useAuth();

  const isLoggedIn = Boolean(
    session &&
      profile &&
      !rosterRejected &&
      !suspended &&
      (profile.role === 'student' || profile.role === 'teacher' || profile.role === 'admin')
  );

  const role = isLoggedIn && profile ? profile.role : null;

  const dashboardHomePath =
    role === 'admin' ? '/admin' : role === 'teacher' ? '/teacher' : '/student';

  const policiesIndexPath = isLoggedIn ? '/dashboard/policies' : '/policies';

  const getPolicyHref = (policy: PolicyDefinition) =>
    isLoggedIn ? `/dashboard/policies/${policy.id}` : policy.path;

  let acceptedDateLabel: string | null = null;
  if (isLoggedIn && profile?.terms_accepted_at) {
    const parsed = new Date(profile.terms_accepted_at);
    if (!Number.isNaN(parsed.getTime())) {
      acceptedDateLabel = parsed.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    }
  }

  return {
    isLoggedIn,
    loading,
    role,
    dashboardHomePath,
    policiesIndexPath,
    getPolicyHref,
    acceptedDateLabel,
  };
}

interface PolicyShellProps {
  children: React.ReactNode;
}

/**
 * Auth-aware wrapper for all Scholario policy pages:
 * - Logged-in users (student / teacher / admin): renders inside their portal shell
 *   (dashboard header, sidebar/hamburger drawer, dashboard theme, no landing navbar/footer).
 * - Public visitors: renders with the public floating Navbar and marketing Footer,
 *   with proper top/bottom spacing so the floating navbar never overlaps headings.
 */
export const PolicyShell: React.FC<PolicyShellProps> = ({ children }) => {
  const { isLoggedIn, loading, role } = usePolicyContext();

  if (loading) {
    return (
      <div
        className="min-h-screen flex items-center justify-center bg-[var(--policy-canvas)] text-[var(--policy-text-primary)] transition-colors"
        style={{ fontFamily: 'Plus Jakarta Sans, sans-serif' }}
      >
        <div className="flex flex-col items-center gap-3">
          <div className="w-9 h-9 rounded-full border-2 border-[var(--policy-border)] border-t-[#F2C230] animate-spin" />
          <span className="text-xs font-semibold text-[var(--policy-text-muted)]">
            Loading policies…
          </span>
        </div>
      </div>
    );
  }

  if (isLoggedIn && role === 'student') {
    return (
      <StudentShell>
        <div className="w-full max-w-6xl mx-auto">{children}</div>
      </StudentShell>
    );
  }

  if (isLoggedIn && role === 'teacher') {
    return (
      <TeacherShell>
        <div className="w-full max-w-6xl mx-auto">{children}</div>
      </TeacherShell>
    );
  }

  if (isLoggedIn && role === 'admin') {
    return (
      <AdminShell>
        <div className="w-full max-w-6xl mx-auto">{children}</div>
      </AdminShell>
    );
  }

  return (
    <div
      className="min-h-screen bg-[var(--policy-canvas)] text-[var(--policy-text-primary)] flex flex-col transition-colors"
      style={{ fontFamily: 'Plus Jakarta Sans, sans-serif' }}
    >
      <Navbar />

      <main className="flex-1 pt-28 sm:pt-32 pb-16 sm:pb-24 relative">
        {/* Subtle warm-gold top wash that looks clean in both light & dark modes */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-72 opacity-50 dark:opacity-45"
          style={{
            background:
              'radial-gradient(60% 55% at 50% 0%, rgba(242, 194, 48, 0.16) 0%, rgba(242, 194, 48, 0) 100%)',
          }}
        />

        <div className="relative max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">{children}</div>
      </main>

      <Footer />
    </div>
  );
};

export default PolicyShell;
