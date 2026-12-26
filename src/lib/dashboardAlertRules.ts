export const formatAlertCountdown = (deadline: number, now: number) => {
  if (!Number.isFinite(deadline) || !Number.isFinite(now) || deadline <= now) return null;
  const seconds = Math.ceil((deadline - now) / 1000);
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor(seconds % 3600 / 60);
  const secs = seconds % 60;
  return hours > 0 ? `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};
export const isDashboardAlertRoute = (pathname: string, role: string) => {
  const prefix = role === 'super_admin' ? 'admin' : role;
  return ['student', 'teacher', 'admin'].includes(prefix)
    && (pathname === `/${prefix}` || pathname.startsWith(`/${prefix}/`))
    && !pathname.startsWith('/student/onboarding');
};
