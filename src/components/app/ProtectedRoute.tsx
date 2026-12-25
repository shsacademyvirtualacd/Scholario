import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../features/auth/AuthContext';
import { useStudentSections } from '../../features/auth/StudentSectionsContext';
import { canOpenStudentPath } from '../../lib/studentSections';
import type { Role } from '../../types';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requiredRole?: Role;
}

const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children, requiredRole }) => {
  const { session, profile, loading, feeStatus, refreshProfile } = useAuth();
  const { sections, checking } = useStudentSections();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAFAFA]">
        <div className="flex flex-col items-center gap-4">
          <div
            className="w-10 h-10 rounded-full border-2 border-[#E5E5E5] border-t-[#F4C430] animate-spin"
          />
          <span className="text-sm text-[#737373] font-medium">Loading…</span>
        </div>
      </div>
    );
  }

  if (!session) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (!profile) {
    return <Navigate to="/unregistered" replace />;
  }

  const userRole = String(profile?.role || '').trim().toLowerCase() as Role;

  if (requiredRole && userRole !== requiredRole) {
    // Redirect to their correct dashboard
    const destination =
      userRole === 'admin'
        ? '/admin'
        : userRole === 'teacher'
          ? '/teacher'
          : '/student';
    return <Navigate to={destination} replace />;
  }

  // Student authorization gating (fee-based + extra section grants) — students only
  if (
    userRole === 'student' &&
    !canOpenStudentPath(location.pathname, feeStatus === 'paid', sections)
  ) {
    if (checking) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#FAFAFA]">
          <div className="flex flex-col items-center gap-4">
            <div className="w-10 h-10 rounded-full border-2 border-[#E5E5E5] border-t-[#F4C430] animate-spin" />
            <span className="text-sm text-[#737373] font-medium">Checking access…</span>
          </div>
        </div>
      );
    }
    if (feeStatus === null) {
      return <main role="alert" className="text-center p-6">
        <p>Could not confirm your account status. Please retry.</p>
        <button type="button" className="rounded-xl p-3 border" onClick={() => void refreshProfile()}>Retry</button>
      </main>;
    }
    return <Navigate to="/student/checkout" replace />;
  }

  return <>{children}</>;
};

export default ProtectedRoute;
