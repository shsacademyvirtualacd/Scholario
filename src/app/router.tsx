import React, { Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AuthProvider } from '../features/auth/AuthContext';
import { StudentSectionsProvider } from '../features/auth/StudentSectionsContext';
import TemporaryPasswordGate from '../components/app/TemporaryPasswordGate';
import ProtectedRoute from '../components/app/ProtectedRoute';
import { useAuth } from '../features/auth/AuthContext';
import OnboardingPage from '../pages/student/OnboardingPage';
import RegisterPage from '../pages/public/RegisterPage';
import { TopLoadingBar } from '../components/common/TopLoadingBar';
import { incrementSuspense, decrementSuspense } from '../utils/requestTracker';
import { OfflineBanner } from '../components/common/OfflineBanner';
import { LiveSessionNotificationListener } from '../components/common/LiveSessionNotificationListener';
import { TeacherLiveReminderListener } from '../components/teacher/TeacherLiveReminderListener';
import { AdminLiveNotificationListener } from '../components/admin/AdminLiveNotificationListener';
import { PageContextTracker } from '../components/common/PageContextTracker';
import { lazyWithRetry } from '../utils/lazyWithRetry';

// ─── Public pages (eager loaded — small) ────
import LoginPage from '../pages/public/LoginPage';
import ForgotPasswordPage from '../pages/public/ForgotPasswordPage';
import ResetPasswordPage from '../pages/public/ResetPasswordPage';
import AuthConfirmPage from '../pages/public/AuthConfirmPage';
import UnregisteredPage from '../pages/public/UnregisteredPage';
import PlanComparisonPage from '../pages/public/PlanComparisonPage';
import NotFoundPage from '../pages/public/NotFoundPage';

const ScholarshipIntake = lazyWithRetry(() => import('../components/home/ScholarshipIntake'), 'ScholarshipIntake');
const ScholarshipConfirmPage = lazyWithRetry(() => import('../pages/public/ScholarshipConfirmPage'), 'ScholarshipConfirmPage');

// ─── Legal Pages (lazy) ────────────────────────
const NotificationsPage   = lazyWithRetry(() => import('../pages/common/NotificationsPage'), 'NotificationsPage');
const PoliciesIndexPage = lazyWithRetry(() => import('../pages/public/PoliciesIndexPage'), 'PoliciesIndexPage');
const PolicyDetailPage = lazyWithRetry(() => import('../pages/public/PolicyDetailPage'), 'PolicyDetailPage');
const PrivacyPolicyPage = lazyWithRetry(() => import('../pages/public/PrivacyPolicyPage'), 'PrivacyPolicyPage');
const TermsOfServicePage = lazyWithRetry(() => import('../pages/public/TermsOfServicePage'), 'TermsOfServicePage');
const RefundPolicyPage = lazyWithRetry(() => import('../pages/public/RefundPolicyPage'), 'RefundPolicyPage');
const CookiePolicyPage = lazyWithRetry(() => import('../pages/public/CookiePolicyPage'), 'CookiePolicyPage');
const LeadershipPage = lazyWithRetry(() => import('../pages/public/LeadershipPage'), 'LeadershipPage');
const CommentsPage = lazyWithRetry(() => import('../pages/public/CommentsPage'), 'CommentsPage');
import { CookieConsentBanner } from '../components/common/CookieConsentBanner';

// ─── Marketing page (eager — entry point) ───
import LandingShell from '../pages/public/LandingShell';
const StorePage = lazyWithRetry(() => import('../components/store/StorePage'), 'StorePage');
const StoreStudentShell = React.lazy(()=>import('../components/student/StudentShell'));
const StoreAdminShell = React.lazy(()=>import('../components/admin/AdminShell'));

// ─── Dashboards (lazy) ──────────────────────
const StudentDashboardPage = lazyWithRetry(() => import('../pages/student/StudentDashboardPage'), 'StudentDashboardPage');
const AdminDashboardPage   = lazyWithRetry(() => import('../pages/admin/AdminDashboardPage'), 'AdminDashboardPage');

// ─── Student sub-pages (lazy) ────────────────
const NotesPage      = lazyWithRetry(() => import('../pages/student/NotesPage'), 'NotesPage');
const StudentTestsPage = lazyWithRetry(() => import('../pages/student/TestsPage'), 'StudentTestsPage');
const ScholarshipExamPage = lazyWithRetry(() => import('../pages/student/ScholarshipExamPage'), 'ScholarshipExamPage');
const SchedulePage   = lazyWithRetry(() => import('../pages/student/SchedulePage'), 'SchedulePage');
const AttendancePage = lazyWithRetry(() => import('../pages/student/AttendancePage'), 'AttendancePage');
const ProfilePage    = lazyWithRetry(() => import('../pages/student/ProfilePage'), 'StudentProfilePage');
const StudentAnnouncementsPage = lazyWithRetry(() => import('../pages/student/StudentAnnouncementsPage'), 'StudentAnnouncementsPage');
const StudentChatPage = lazyWithRetry(() => import('../pages/student/StudentChatPage'), 'StudentChatPage');

// ─── Teacher Portal (lazy) ──────────────────
const TeacherDashboardPage = lazyWithRetry(() => import('../pages/teacher/TeacherDashboardPage'), 'TeacherDashboardPage');
const TeacherAttendancePage = lazyWithRetry(() => import('../pages/teacher/TeacherAttendancePage'), 'TeacherAttendancePage');
const StaffAttendancePage = lazyWithRetry(() => import('../pages/staff/StaffAttendancePage'), 'StaffAttendancePage');
const TeacherNotesPage = lazyWithRetry(() => import('../pages/teacher/TeacherNotesPage'), 'TeacherNotesPage');
const TeacherTestsPage = lazyWithRetry(() => import('../pages/teacher/TeacherTestsPage'), 'TeacherTestsPage');
const TeacherScholarshipPage = lazyWithRetry(() => import('../pages/teacher/TeacherScholarshipPage'), 'TeacherScholarshipPage');
const TeacherSchedulePage = lazyWithRetry(() => import('../pages/teacher/TeacherSchedulePage'), 'TeacherSchedulePage');
const TeacherAnnouncementsPage = lazyWithRetry(() => import('../pages/teacher/TeacherAnnouncementsPage'), 'TeacherAnnouncementsPage');
const TeacherProfilePage = lazyWithRetry(() => import('../pages/teacher/ProfilePage'), 'TeacherProfilePage');
const TeacherChatPage = lazyWithRetry(() => import('../pages/teacher/TeacherChatPage'), 'TeacherChatPage');

// ─── Fee Pages (lazy) ───────────────────────
const StudentCheckoutPage = lazyWithRetry(() => import('../pages/student/StudentCheckoutPage'), 'StudentCheckoutPage');
const AdminFeesPage = lazyWithRetry(() => import('../pages/admin/AdminFeesPage'), 'AdminFeesPage');

// ─── Sage AI Pages (lazy) ───────────────────
const StudentSagePage = lazyWithRetry(() => import('../pages/student/StudentSagePage'), 'StudentSagePage');
const TeacherSagePage = lazyWithRetry(() => import('../pages/teacher/TeacherSagePage'), 'TeacherSagePage');
const AdminSagePage   = lazyWithRetry(() => import('../pages/admin/AdminSagePage'), 'AdminSagePage');

// ─── Admin sub-pages (lazy) ──────────────────
const ScheduleManagerPage  = lazyWithRetry(() => import('../pages/admin/ScheduleManagerPage'), 'ScheduleManagerPage');
const TeachersPage         = lazyWithRetry(() => import('../pages/admin/TeachersPage'), 'TeachersPage');
const StudentsAdminPage    = lazyWithRetry(() => import('../pages/admin/StudentsAdminPage'), 'StudentsAdminPage');
const NotesManagerPage     = lazyWithRetry(() => import('../pages/admin/NotesManagerPage'), 'NotesManagerPage');
const AdminTestsPage       = lazyWithRetry(() => import('../pages/admin/AdminTestsPage'), 'AdminTestsPage');
const ScholarshipExamAdminPage = lazyWithRetry(() => import('../pages/admin/ScholarshipExamAdminPage'), 'ScholarshipExamAdminPage');
const AttendanceAdminPage  = lazyWithRetry(() => import('../pages/admin/AttendanceAdminPage'), 'AttendanceAdminPage');
const AdminAnnouncementsPage = lazyWithRetry(() => import('../pages/admin/AdminAnnouncementsPage'), 'AdminAnnouncementsPage');
const SiteAnnouncementsPage = lazyWithRetry(() => import('../pages/admin/SiteAnnouncementsPage'), 'SiteAnnouncementsPage');
const AdminProfilePage     = lazyWithRetry(() => import('../pages/admin/ProfilePage'), 'AdminProfilePage');
const PriceManagerPage     = lazyWithRetry(() => import('../pages/admin/PriceManagerPage'), 'PriceManagerPage');
const RosterManagerPage    = lazyWithRetry(() => import('../pages/admin/RosterManagerPage'), 'RosterManagerPage');
const AdminChatPage        = lazyWithRetry(() => import('../pages/admin/AdminChatPage'), 'AdminChatPage');
const AdminVisibilityRequestsPage = lazyWithRetry(() => import('../pages/admin/AdminVisibilityRequestsPage'), 'AdminVisibilityRequestsPage');
const AdminAndroidAppPage  = lazyWithRetry(() => import('../pages/admin/AdminAndroidAppPage'), 'AdminAndroidAppPage');
const AdminCommentsPage    = lazyWithRetry(() => import('../pages/admin/AdminCommentsPage'), 'AdminCommentsPage');

// ─── Page loader ────────────────────────────
const PageLoader: React.FC = () => {
  useEffect(() => {
    incrementSuspense();
    return () => decrementSuspense();
  }, []);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F7F5FF]">
      <div className="flex flex-col items-center gap-4">
        <div className="w-10 h-10 rounded-full border-2 border-violet-200 border-t-violet-600 animate-spin" />
        <span className="text-sm text-slate-600 font-medium">Loading…</span>
      </div>
    </div>
  );
};

// ─── Root redirect ──────────────────────────────────────────────────────────
// Logic:
//   rosterRejected  → /unregistered (user tried to log in but isn't on roster)
//   no session      → landing page  (normal public visitor)
//   session+profile+needsOnboarding → /student/onboarding (first-time student)
//   session+profile → role dashboard
//   session+no profile → /unregistered (safe fallback — roster check failed)
const RootRedirect: React.FC = () => {
  const { session, profile, loading, rosterRejected, needsOnboarding } = useAuth();

  if (loading) return <PageLoader />;
  if (rosterRejected) return <Navigate to="/unregistered" replace />;
  if (!session) {
    // Previous signup emails redirected to root. An expired verification link
    // deserves the same recovery instructions as the new dedicated callback.
    const hasExpiredEmailLink = [window.location.search.slice(1), window.location.hash.slice(1)]
      .some((value) => new URLSearchParams(value).get('error_code') === 'otp_expired');
    if (hasExpiredEmailLink) return <Navigate to="/auth/confirm#error_code=otp_expired" replace />;
    return <LandingShell />;
  }
  if (!profile) return <Navigate to="/unregistered" replace />;
  if (profile.role === 'admin') return <Navigate to="/admin" replace />;
  if (profile.role === 'teacher') return <Navigate to="/teacher" replace />;
  // Student: check onboarding before going to dashboard
  if (needsOnboarding) return <Navigate to="/student/onboarding" replace />;
  return <Navigate to="/student" replace />;
};

// ─── Router ──────────────────────────────────
const AppRouter: React.FC = () => (
  <BrowserRouter>
    <PageContextTracker />
    <OfflineBanner />
    <TopLoadingBar />
    <CookieConsentBanner />
    <Toaster position="top-right" richColors closeButton />
    <AuthProvider>
     <TemporaryPasswordGate>
      <StudentSectionsProvider>
      <LiveSessionNotificationListener />
      <TeacherLiveReminderListener />
      <AdminLiveNotificationListener />
      <Suspense fallback={<PageLoader />}>
        <Routes>
          {/* Public Pages */}
          <Route path="/" element={<RootRedirect />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/store" element={<StorePage/>}/>
          <Route path="/student/store" element={<ProtectedRoute requiredRole="student"><StoreStudentShell><StorePage/></StoreStudentShell></ProtectedRoute>}/>
          <Route path="/admin/store" element={<ProtectedRoute requiredRole="admin"><StoreAdminShell><StorePage/></StoreAdminShell></ProtectedRoute>}/>
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/auth/confirm" element={<AuthConfirmPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/unregistered" element={<UnregisteredPage />} />
          <Route path="/scholarship/apply" element={<ScholarshipIntake standalone />} />
          <Route path="/scholarship" element={<Navigate to="/scholarship/apply" replace />} />
          <Route path="/scholarship/confirm" element={<ScholarshipConfirmPage />} />
          <Route path="/enrollment/compare" element={<PlanComparisonPage />} />
          <Route path="/policies" element={<PoliciesIndexPage />} />
          <Route path="/dashboard/policies" element={<PoliciesIndexPage />} />
          <Route path="/dashboard/policies/:slug" element={<PolicyDetailPage />} />
          <Route path="/privacy" element={<PrivacyPolicyPage />} />
          <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
          <Route path="/policies/privacy" element={<PrivacyPolicyPage />} />
          <Route path="/terms" element={<TermsOfServicePage />} />
          <Route path="/terms-of-service" element={<TermsOfServicePage />} />
          <Route path="/policies/terms" element={<TermsOfServicePage />} />
          <Route path="/policies/fees" element={<PolicyDetailPage policyId="fees" />} />
          <Route path="/fee-policy" element={<PolicyDetailPage policyId="fees" />} />
          <Route path="/refund" element={<RefundPolicyPage />} />
          <Route path="/refund-policy" element={<RefundPolicyPage />} />
          <Route path="/policies/refund" element={<RefundPolicyPage />} />
          <Route path="/policies/conduct" element={<PolicyDetailPage policyId="conduct" />} />
          <Route path="/policies/live-classes" element={<PolicyDetailPage policyId="live-classes" />} />
          <Route path="/policies/attendance-tests" element={<PolicyDetailPage policyId="attendance-tests" />} />
          <Route path="/policies/fair-use" element={<PolicyDetailPage policyId="fair-use" />} />
          <Route path="/policies/copyright" element={<PolicyDetailPage policyId="copyright" />} />
          <Route path="/policies/ai-usage" element={<PolicyDetailPage policyId="ai-usage" />} />
          <Route path="/policies/child-safety" element={<PolicyDetailPage policyId="child-safety" />} />
          <Route path="/policies/grievance" element={<PolicyDetailPage policyId="grievance" />} />
          <Route path="/policies/complaints" element={<PolicyDetailPage policyId="grievance" />} />
          <Route path="/policies/support" element={<PolicyDetailPage policyId="grievance" />} />
          <Route path="/cookies" element={<CookiePolicyPage />} />
          <Route path="/cookie-policy" element={<CookiePolicyPage />} />
          <Route path="/policies/cookies" element={<CookiePolicyPage />} />
          <Route path="/leadership" element={<LeadershipPage />} />
          <Route path="/comments" element={<CommentsPage />} />

          {/* Student Portal */}
          <Route
            path="/student"
            element={<ProtectedRoute requiredRole="student"><StudentDashboardPage /></ProtectedRoute>}
          />
          <Route
            path="/student/chat"
            element={<ProtectedRoute requiredRole="student"><StudentChatPage /></ProtectedRoute>}
          />
          <Route
            path="/student/notes"
            element={<ProtectedRoute requiredRole="student"><NotesPage /></ProtectedRoute>}
          />
          <Route
            path="/student/tests"
            element={<ProtectedRoute requiredRole="student"><StudentTestsPage /></ProtectedRoute>}
          />
          <Route
            path="/student/test-sessions"
            element={<Navigate to="/student/tests?tab=test-sessions" replace />}
          />
          <Route
            path="/test-sessions"
            element={<Navigate to="/student/tests?tab=test-sessions" replace />}
          />
          <Route
            path="/student/scholarship-test"
            element={<ProtectedRoute requiredRole="student"><ScholarshipExamPage /></ProtectedRoute>}
          />
          <Route
            path="/student/scholarship"
            element={<Navigate to="/student/scholarship-test" replace />}
          />
          <Route
            path="/student/self-testing"
            element={<Navigate to="/student" replace />}
          />
          <Route
            path="/student/mcqs"
            element={<Navigate to="/student" replace />}
          />
          <Route
            path="/mcqs"
            element={<Navigate to="/student" replace />}
          />
          <Route
            path="/student/schedule"
            element={<ProtectedRoute requiredRole="student"><SchedulePage /></ProtectedRoute>}
          />
          <Route
            path="/student/attendance"
            element={<ProtectedRoute requiredRole="student"><AttendancePage /></ProtectedRoute>}
          />
          <Route
            path="/student/profile"
            element={<ProtectedRoute requiredRole="student"><ProfilePage /></ProtectedRoute>}
          />
          <Route
            path="/student/announcements"
            element={<ProtectedRoute requiredRole="student"><StudentAnnouncementsPage /></ProtectedRoute>}
          />
          <Route
            path="/student/comments"
            element={<ProtectedRoute requiredRole="student"><CommentsPage /></ProtectedRoute>}
          />
          <Route
            path="/student/notifications"
            element={<ProtectedRoute requiredRole="student"><NotificationsPage /></ProtectedRoute>}
          />
          <Route
            path="/student/sage"
            element={<ProtectedRoute requiredRole="student"><StudentSagePage /></ProtectedRoute>}
          />
          <Route
            path="/student/checkout"
            element={<ProtectedRoute requiredRole="student"><StudentCheckoutPage /></ProtectedRoute>}
          />
          <Route
            path="/student/onboarding"
            element={<ProtectedRoute requiredRole="student"><OnboardingPage /></ProtectedRoute>}
          />

          {/* Admin Panel */}
          <Route
            path="/admin"
            element={<ProtectedRoute requiredRole="admin"><AdminDashboardPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/chat"
            element={<ProtectedRoute requiredRole="admin"><AdminChatPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/roster"
            element={<ProtectedRoute requiredRole="admin"><RosterManagerPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/schedule"
            element={<ProtectedRoute requiredRole="admin"><ScheduleManagerPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/teachers"
            element={<ProtectedRoute requiredRole="admin"><TeachersPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/students"
            element={<ProtectedRoute requiredRole="admin"><StudentsAdminPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/notes"
            element={<ProtectedRoute requiredRole="admin"><NotesManagerPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/tests"
            element={<ProtectedRoute requiredRole="admin"><AdminTestsPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/test-sessions"
            element={<Navigate to="/admin/tests?tab=test-sessions" replace />}
          />
          <Route
            path="/admin/scholarship-test"
            element={<ProtectedRoute requiredRole="admin"><ScholarshipExamAdminPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/question-bank"
            element={<Navigate to="/admin" replace />}
          />
          <Route
            path="/admin/mcqs"
            element={<Navigate to="/admin" replace />}
          />
          <Route
            path="/admin/attendance"
            element={<ProtectedRoute requiredRole="admin"><AttendanceAdminPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/attendance/:classId"
            element={<ProtectedRoute requiredRole="admin"><AttendanceAdminPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/announcements"
            element={<ProtectedRoute requiredRole="admin"><SiteAnnouncementsPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/comments"
            element={<ProtectedRoute requiredRole="admin"><AdminCommentsPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/modal-announcements"
            element={<ProtectedRoute requiredRole="admin"><AdminAnnouncementsPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/notices"
            element={<ProtectedRoute requiredRole="admin"><AdminAnnouncementsPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/notifications"
            element={<ProtectedRoute requiredRole="admin"><NotificationsPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/sage"
            element={<ProtectedRoute requiredRole="admin"><AdminSagePage /></ProtectedRoute>}
          />
          <Route
            path="/admin/profile"
            element={<ProtectedRoute requiredRole="admin"><AdminProfilePage /></ProtectedRoute>}
          />
          <Route
            path="/admin/prices"
            element={<ProtectedRoute requiredRole="admin"><PriceManagerPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/fees"
            element={<ProtectedRoute requiredRole="admin"><AdminFeesPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/visibility-requests"
            element={<ProtectedRoute requiredRole="admin"><AdminVisibilityRequestsPage /></ProtectedRoute>}
          />
          <Route
            path="/admin/android-app"
            element={<ProtectedRoute requiredRole="admin"><AdminAndroidAppPage /></ProtectedRoute>}
          />

          {/* Teacher Portal */}
          <Route
            path="/teacher"
            element={<ProtectedRoute requiredRole="teacher"><TeacherDashboardPage /></ProtectedRoute>}
          />
          <Route
            path="/teacher/chat"
            element={<ProtectedRoute requiredRole="teacher"><TeacherChatPage /></ProtectedRoute>}
          />
          <Route
            path="/teacher/attendance"
            element={<ProtectedRoute requiredRole="teacher"><TeacherAttendancePage /></ProtectedRoute>}
          />
          <Route
            path="/teacher/timecard"
            element={<Navigate to="/teacher" replace />}
          />
          <Route
            path="/staff/attendance"
            element={<StaffAttendancePage />}
          />
          <Route
            path="/teacher/notes"
            element={<ProtectedRoute requiredRole="teacher"><TeacherNotesPage /></ProtectedRoute>}
          />
          <Route
            path="/teacher/tests"
            element={<ProtectedRoute requiredRole="teacher"><TeacherTestsPage /></ProtectedRoute>}
          />
          <Route
            path="/teacher/test-sessions"
            element={<Navigate to="/teacher/tests?tab=test-sessions" replace />}
          />
          <Route
            path="/teacher/scholarship-test"
            element={<ProtectedRoute requiredRole="teacher"><TeacherScholarshipPage /></ProtectedRoute>}
          />
          <Route
            path="/teacher/schedule"
            element={<ProtectedRoute requiredRole="teacher"><TeacherSchedulePage /></ProtectedRoute>}
          />
          <Route
            path="/teacher/announcements"
            element={<ProtectedRoute requiredRole="teacher"><TeacherAnnouncementsPage /></ProtectedRoute>}
          />
          <Route
            path="/teacher/notifications"
            element={<ProtectedRoute requiredRole="teacher"><NotificationsPage /></ProtectedRoute>}
          />
          <Route
            path="/teacher/sage"
            element={<ProtectedRoute requiredRole="teacher"><TeacherSagePage /></ProtectedRoute>}
          />
          <Route
            path="/teacher/profile"
            element={<ProtectedRoute requiredRole="teacher"><TeacherProfilePage /></ProtectedRoute>}
          />
          <Route
            path="/notifications"
            element={<ProtectedRoute><NotificationsPage /></ProtectedRoute>}
          />

          {/* Catch-all */}
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
      </StudentSectionsProvider>
     </TemporaryPasswordGate>
    </AuthProvider>
  </BrowserRouter>
);

export default AppRouter;
