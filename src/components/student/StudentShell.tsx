import React, { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  MessageSquare,
  Calendar,
  BookMarked,
  FileCheck2,
  Bell,
  CreditCard,
  ShoppingBag,
  Bot,
  ClipboardCheck,
  PanelLeftClose,
  PanelLeft,
  HelpCircle,
  LogOut,
  ShieldCheck,
  MessageSquareQuote,
} from 'lucide-react';
import Logo from '../ui/Logo';
import { useAuth } from '../../features/auth/AuthContext';
import { useUnreadChatCount } from '../../hooks/useUnreadChatCount';
import { useSidebarNav } from '../../hooks/useSidebarNav';
import { useStudentSections } from '../../features/auth/StudentSectionsContext';
import { canOpenStudentPath, unpaidStudentHome } from '../../lib/studentSections';
import PremiumBookletShelf from './PremiumBookletShelf';
import { AnnouncementBanner } from '../common/AnnouncementBanner';
import { formatProperName, formatBoardLabel } from '../../utils/studentFormatting';
import QuickStartModal from './QuickStartModal';
import PortalHeader from '../common/PortalHeader';
import PortalMobileNav from '../common/PortalMobileNav';
import PortalDrawer from '../common/PortalDrawer';
import GlobalSearchModal from '../common/GlobalSearchModal';
import { PortalPolicyFooter } from '../common/PortalPolicyFooter';

interface StudentShellProps {
  children: React.ReactNode;
}

interface NavItem {
  icon: any;
  label: string;
  path: string;
  badge?: number | string | null;
  disabled?: boolean;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

export const StudentShell: React.FC<StudentShellProps> = ({ children }) => {
  const { profile, signOut, feeStatus } = useAuth();
  const { sections } = useStudentSections();
  const { unreadCount } = useUnreadChatCount();
  const navigate = useNavigate();
  const location = useLocation();

  // Unified single source of truth for sidebar state
  const {
    isRailCollapsed,
    drawerOpen,
    setDrawerOpen,
    toggleSidebar,
    isExpandedOrOpen,
  } = useSidebarNav('student');

  const [searchOpen, setSearchOpen] = useState(false);
  const [quickStartOpen, setQuickStartOpen] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  // DashboardNoticeModal owns the automatic onboarding walkthrough.
  // Keep the shell guide available only through its explicit Quick Start button.

  const handleSignOut = async () => {
    setIsSigningOut(true);
    try {
      await signOut();
    } finally {
      setIsSigningOut(false);
    }
  };

  const activeNav = location.pathname;

  const isPolicyPath = (p: string) =>
    p.startsWith('/dashboard/policies') ||
    p.startsWith('/policies') ||
    p === '/privacy' ||
    p === '/privacy-policy' ||
    p === '/terms' ||
    p === '/terms-of-service' ||
    p === '/refund' ||
    p === '/refund-policy' ||
    p === '/cookies' ||
    p === '/cookie-policy' ||
    p === '/fee-policy';

  const isPathActive = (path: string) => {
    if (path === '/student') {
      return activeNav === '/student';
    }
    if (path === '/dashboard/policies') {
      return isPolicyPath(activeNav);
    }
    return activeNav.startsWith(path);
  };

  const handleNav = (path: string) => {
    setDrawerOpen(false);
    navigate(path);
  };

  // Student academic summary
  const studentName = formatProperName(profile?.full_name);
  const studentGradeRaw = profile?.class?.grade || (profile as any)?.grade || '10';
  const cleanGrade = studentGradeRaw.replace(/^grade\s+/i, '').trim();
  const rawBoard = profile?.board_id || (typeof profile?.board === 'string' ? profile.board : profile?.board?.id) || profile?.class?.board_id || 'Sindh';
  const studentBoard = formatBoardLabel(rawBoard);
  const studentAcademicLabel = `Grade ${cleanGrade} · ${studentBoard} Board`;

  // Navigation Groups
  const NAV_GROUPS: NavGroup[] = React.useMemo(() => [
    {
      title: 'OVERVIEW',
      items: [
        { icon: LayoutDashboard, label: 'Dashboard', path: '/student' },
        { icon: Calendar, label: 'Schedule', path: '/student/schedule' },
        { icon: ClipboardCheck, label: 'Attendance', path: '/student/attendance' },
      ],
    },
    {
      title: 'LEARNING',
      items: [
        { icon: BookMarked, label: 'Notes', path: '/student/notes' },
        { icon: FileCheck2, label: 'Assessment Centre', path: '/student/tests' },
        { icon: Bot, label: 'Sage', path: '/student/sage' },
      ],
    },
    {
      title: 'COMMUNICATION',
      items: [
        {
          icon: MessageSquare,
          label: 'Chat',
          path: '/student/chat',
          badge: unreadCount > 0 ? (unreadCount > 99 ? '99+' : unreadCount) : null,
        },
        { icon: Bell, label: 'Announcements', path: '/student/announcements' },
        { icon: MessageSquareQuote, label: 'Comments', path: '/comments' },
      ],
    },
    {
      title: 'ACCOUNT',
      items: [
        { icon: CreditCard, label: 'Tuition & Fees', path: '/student/checkout' },
        { icon: ShoppingBag, label: 'Store', path: '/student/store' },
        { icon: ShieldCheck, label: 'Policies', path: '/dashboard/policies' },
      ],
    },
  ], [unreadCount]);

  const drawerNavGroups = React.useMemo(() => {
    return NAV_GROUPS.map((group) => ({
      title: group.title,
      items: group.items.map((item) => {
        const isBlocked = !canOpenStudentPath(item.path, feeStatus === 'paid', sections);
        return {
          icon: item.icon,
          label: item.label,
          path: item.path,
          badge: item.badge,
          disabled: item.disabled || isBlocked,
        };
      }),
    }));
  }, [NAV_GROUPS, feeStatus, sections]);

  return (
    <div className="portal-workspace min-h-screen flex" style={{ fontFamily: 'Plus Jakarta Sans, sans-serif' }}>
      {/* ── Overlay Navigation Drawer (Phone & Tablet, hidden on Desktop lg:) ── */}
      <PortalDrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        role="student"
        profile={profile}
        navGroups={drawerNavGroups}
        onOpenSearch={() => setSearchOpen(true)}
        onSignOut={handleSignOut}
        isSigningOut={isSigningOut}
        extraFooterAction={
          <button
            type="button"
            onClick={() => {
              setDrawerOpen(false);
              setQuickStartOpen(true);
            }}
            className="min-h-[44px] min-w-[44px] w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-slate-600 hover:text-[#765900] hover:bg-[#fcf4db] rounded-xl transition-colors cursor-pointer"
          >
            <HelpCircle size={16} className="text-[#8a6a00]" />
            <span>Quick Start Guide</span>
          </button>
        }
      />

      {/* ── Desktop Persistent Sidebar (>=1024px, 72px rail when collapsed, 256px when expanded) ── */}
      <aside
        className={`portal-desktop-sidebar hidden lg:flex fixed inset-y-0 left-0 z-40 bg-white border-r border-[#dedbd4] flex-col transition-all duration-300 ${
          isRailCollapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        {/* Top Header: Logo + Collapse Toggle */}
        <div className="h-16 flex items-center justify-between px-4 border-b border-[#eeeae2] shrink-0">
          <div className={`${isRailCollapsed ? 'hidden' : 'flex'} flex-col overflow-hidden`}>
            <Logo size="sm" variant="full" />
          </div>
          <div className={`${isRailCollapsed ? 'flex' : 'hidden'} mx-auto`}>
            <Logo size="sm" variant="icon" />
          </div>

          {/* Desktop Rail Collapse Toggle */}
          <button
            type="button"
            onClick={toggleSidebar}
            className={`p-1.5 rounded-lg text-slate-500 hover:text-[#765900] hover:bg-[#fcf4db] transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#8a6a00] ${
              isRailCollapsed ? 'hidden' : 'flex'
            }`}
            title={isRailCollapsed ? 'Expand sidebar' : 'Collapse to icon rail'}
            aria-label={isRailCollapsed ? 'Expand sidebar' : 'Collapse to icon rail'}
          >
            {isRailCollapsed ? <PanelLeft size={18} /> : <PanelLeftClose size={18} />}
          </button>
        </div>

        {/* Navigation (Independent scrolling) */}
        <nav className="flex-1 overflow-y-auto p-2.5 space-y-4 min-h-0 custom-scrollbar">
          {NAV_GROUPS.map((group, groupIdx) => (
            <div key={groupIdx} className="space-y-1">
              <span className={`px-3 text-[10px] font-bold text-slate-400 tracking-wider uppercase block ${isRailCollapsed ? 'hidden' : 'block'}`}>
                {group.title}
              </span>

              <div className="space-y-0.5">
                {group.items.map(({ icon: Icon, label, path, badge, disabled }) => {
                  const isActive = isPathActive(path);
                  const isBlocked = !canOpenStudentPath(path, feeStatus === 'paid', sections);
                  const isDisabled = disabled || isBlocked;

                  return (
                    <button
                      key={path}
                      type="button"
                      onClick={() => !isDisabled && handleNav(path)}
                      disabled={isDisabled}
                      title={label}
                      aria-label={label}
                          aria-current={isActive ? 'page' : undefined}
                      className={`portal-desktop-nav-item w-full flex items-center rounded-xl font-semibold transition-all relative group cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#8a6a00] ${
                        isRailCollapsed
                          ? 'min-h-[44px] justify-center p-2.5 text-xs'
                          : 'min-h-[44px] justify-between px-3 py-2.5 text-xs'
                      } ${
                        isActive
                          ? 'bg-[#fcf4db] text-[#765900] font-bold before:absolute before:left-0 before:top-2 before:bottom-2 before:w-[3px] before:bg-[#F2C230] before:rounded-r'
                          : isDisabled
                          ? 'text-slate-300 opacity-60 cursor-not-allowed'
                          : 'text-slate-600 hover:text-[#765900] hover:bg-[#fcf4db]/70'
                      }`}
                    >
                      <div className={`flex items-center gap-3 min-w-0 ${isRailCollapsed ? 'justify-center' : ''}`}>
                        <Icon
                          size={19}
                          className={`shrink-0 transition-colors ${
                            isActive
                              ? 'text-[#8a6a00]'
                              : 'text-slate-400 group-hover:text-[#8a6a00]'
                          }`}
                        />
                        <span className={`truncate tracking-tight ${isRailCollapsed ? 'hidden' : 'inline'}`}>
                          {label}
                        </span>
                      </div>

                      {/* Badges */}
                      <div className={`items-center gap-1.5 shrink-0 ml-2 ${isRailCollapsed ? 'hidden' : 'flex'}`}>
                        {badge !== undefined && badge !== null && !isDisabled && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-[#F2C230] text-[#171c25] leading-none">
                            {badge}
                          </span>
                        )}
                        {isBlocked && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                            Locked
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* User Card & Footer in Sidebar */}
        <div className="p-3 border-t border-[#eeeae2] bg-[#fcf4db]/40 space-y-2 shrink-0">
          <div className={`flex items-center gap-3 p-1.5 ${isRailCollapsed ? 'justify-center' : ''}`}>
            <div className="w-9 h-9 rounded-full bg-[#f8edc7] text-[#765900] border border-[#eadfb9] flex items-center justify-center font-black text-sm shrink-0">
              {studentName.charAt(0) || 'S'}
            </div>
            <div className={`min-w-0 flex-1 ${isRailCollapsed ? 'hidden' : 'block'}`}>
              <p className="text-xs font-bold text-[#1E1B2E] truncate">{studentName}</p>
              <p className="text-[11px] text-slate-500 truncate mt-0.5">
                {studentAcademicLabel}
              </p>
            </div>
          </div>

          {/* Quick Start Guide Button */}
          <button
            type="button"
            onClick={() => setQuickStartOpen(true)}
            className={`min-h-[44px] min-w-[44px] w-full flex items-center gap-2 p-2 text-xs font-medium text-slate-600 hover:text-[#765900] hover:bg-[#f8edc7]/70 rounded-xl transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#8a6a00] ${
              isRailCollapsed ? 'justify-center' : 'px-3'
            }`}
            title="Quick Start Guide"
            aria-label="Quick Start Guide"
          >
            <HelpCircle size={16} className="shrink-0 text-[#8a6a00]" />
            <span className={`${isRailCollapsed ? 'hidden' : 'inline'} truncate`}>
              Quick Start Guide
            </span>
          </button>

          {/* Sign Out Button */}
          <button
            type="button"
            onClick={handleSignOut}
            disabled={isSigningOut}
            className={`min-h-[44px] min-w-[44px] w-full flex items-center gap-2 p-2 text-xs font-medium text-slate-600 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#8a6a00] ${
              isRailCollapsed ? 'justify-center' : 'px-3'
            }`}
            title="Log out"
            aria-label="Log out"
          >
            <LogOut size={16} className="shrink-0" />
            <span className={`${isRailCollapsed ? 'hidden' : 'inline'} truncate`}>
              {isSigningOut ? 'Signing out...' : 'Log out'}
            </span>
          </button>
        </div>
      </aside>

      {/* ── Main Content Area (Desktop adapts smoothly: 72px rail vs 256px expanded; Tablet & Mobile ml-0) ── */}
      <div
        className={`portal-content-shell flex-1 flex flex-col min-h-screen min-w-0 max-w-full overflow-x-clip transition-all duration-300 ml-0 ${
          isRailCollapsed ? 'lg:ml-[72px]' : 'lg:ml-64'
        }`}
      >
        {/* Global Site Announcement Banner */}
        <AnnouncementBanner />

        {/* ── Shared Unified Portal Header ── */}
        <PortalHeader
          role="student"
          sidebarOpen={isExpandedOrOpen}
          onToggleSidebar={toggleSidebar}
          onOpenSearch={() => setSearchOpen(true)}
          profile={profile}
          onSignOut={handleSignOut}
          isSigningOut={isSigningOut}
        />

        {/* Main Viewport */}
        <main className={`portal-page-content ${location.pathname === '/student' || location.pathname.startsWith('/student/profile') ? '' : 'portal-inner-page'} flex-1 p-4 sm:p-6 lg:p-8 space-y-6 max-w-full`}>
          {children}
          {feeStatus !== 'paid' && location.pathname === unpaidStudentHome(sections).split('?')[0] && <PremiumBookletShelf />}
        </main>

        <PortalPolicyFooter />
      </div>

      {/* Quick Start Walkthrough Modal */}
      <QuickStartModal isOpen={quickStartOpen} onClose={() => setQuickStartOpen(false)} />

      <PortalMobileNav
        role="student"
        onNavigate={handleNav}
        isPathActive={isPathActive}
        canNavigate={(path) => canOpenStudentPath(path, feeStatus === 'paid', sections)}
        drawerOpen={drawerOpen}
        onOpenMore={() => setDrawerOpen(true)}
        hidden={searchOpen || quickStartOpen}
      />

      {/* ── Global Search Modal ── */}
      <GlobalSearchModal
        isOpen={searchOpen}
        onClose={() => setSearchOpen(false)}
        role="student"
        onSignOut={handleSignOut}
      />
    </div>
  );
};

export default StudentShell;
