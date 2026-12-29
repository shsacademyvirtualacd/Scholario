import { AnimatedDisclosure } from "../common/PortalMotion";
import React, { useState, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  MessageSquare,
  ClipboardCheck,
  Calendar,
  Clock,
  BookMarked,
  FileCheck2,
  Bell,
  Bot,
  PanelLeftClose,
  PanelLeft,
  ChevronDown,
  ChevronRight,
  ShieldCheck,
} from 'lucide-react';
import Logo from '../ui/Logo';
import { useAuth } from '../../features/auth/AuthContext';
import { useUnreadChatCount } from '../../hooks/useUnreadChatCount';
import { useSidebarNav } from '../../hooks/useSidebarNav';
import { AnnouncementBanner } from '../common/AnnouncementBanner';
import PortalHeader from '../common/PortalHeader';
import PortalMobileNav from '../common/PortalMobileNav';
import PortalDrawer from '../common/PortalDrawer';
import GlobalSearchModal from '../common/GlobalSearchModal';
import { PortalPolicyFooter } from '../common/PortalPolicyFooter';

interface TeacherShellProps {
  children: React.ReactNode;
}

interface NavItem {
  icon: any;
  label: string;
  path: string;
  disabled?: boolean;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Overview',
    items: [
      { icon: LayoutDashboard, label: 'Dashboard', path: '/teacher' },
      { icon: MessageSquare, label: 'Chat', path: '/teacher/chat' },
      { icon: Bell, label: 'Announcements', path: '/teacher/announcements' },
    ],
  },
  {
    title: 'People & Scheduling',
    items: [
      { icon: ClipboardCheck, label: 'Student attendance', path: '/teacher/attendance' },
      { icon: Clock, label: 'My timecard', path: '/teacher/timecard' },
      { icon: Calendar, label: 'Schedule', path: '/teacher/schedule' },
    ],
  },
  {
    title: 'Academics',
    items: [
      { icon: BookMarked, label: 'Notes Manager', path: '/teacher/notes' },
      { icon: FileCheck2, label: 'Assessment Centre', path: '/teacher/tests' },
      { icon: Bot, label: 'Sage', path: '/teacher/sage' },
      { icon: ShieldCheck, label: 'Policies', path: '/dashboard/policies' },
    ],
  },
];

export const TeacherShell: React.FC<TeacherShellProps> = ({ children }) => {
  const { profile, signOut } = useAuth();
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
  } = useSidebarNav('teacher');

  const [searchOpen, setSearchOpen] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('scholario_teacher_collapsed_groups');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const toggleGroup = (title: string) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [title]: !prev[title] };
      try {
        localStorage.setItem('scholario_teacher_collapsed_groups', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const drawerNavGroups = useMemo(() => {
    return NAV_GROUPS.map((group) => ({
      title: group.title,
      items: group.items.map((item) => ({
        icon: item.icon,
        label: item.label,
        path: item.path,
        disabled: item.disabled,
        badge:
          item.path === '/teacher/chat' && unreadCount > 0
            ? unreadCount > 99
              ? '99+'
              : unreadCount
            : undefined,
      })),
    }));
  }, [unreadCount]);

  const handleSignOut = async () => {
    setIsSigningOut(true);
    try {
      await signOut();
    } finally {
      setIsSigningOut(false);
    }
  };

  const activeNav = location.pathname;

  const handleNav = (path: string) => {
    setDrawerOpen(false);
    navigate(path);
  };

  const isPathActive = (path: string) => {
    if (path === '/teacher') {
      return activeNav === '/teacher';
    }
    if (path === '/dashboard/policies') {
      return (
        activeNav.startsWith('/dashboard/policies') ||
        activeNav.startsWith('/policies') ||
        activeNav === '/privacy' ||
        activeNav === '/privacy-policy' ||
        activeNav === '/terms' ||
        activeNav === '/terms-of-service' ||
        activeNav === '/refund' ||
        activeNav === '/refund-policy' ||
        activeNav === '/cookies' ||
        activeNav === '/cookie-policy' ||
        activeNav === '/fee-policy'
      );
    }
    return activeNav.startsWith(path);
  };

  return (
    <div className="portal-workspace min-h-screen teacher-page flex" style={{ fontFamily: 'Plus Jakarta Sans, sans-serif' }}>
      {/* ── Overlay Navigation Drawer (Phone & Tablet, hidden on Desktop lg:) ── */}
      <PortalDrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        role="teacher"
        profile={profile}
        navGroups={drawerNavGroups}
        onOpenSearch={() => setSearchOpen(true)}
        onSignOut={handleSignOut}
        isSigningOut={isSigningOut}
      />

      {/* ── Desktop Persistent Sidebar (>= 1024px, 72px rail when collapsed, 256px when expanded) ── */}
      <aside
        className={`portal-desktop-sidebar hidden lg:flex fixed inset-y-0 left-0 z-40 bg-white flex-col border-r border-[#dedbd4] transition-all duration-300 ${
          isRailCollapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        {/* Top Header: Logo + Collapse Toggle */}
        <div className="h-16 flex items-center justify-between px-4 border-b border-[#eeeae2] shrink-0">
          <div className={`${isRailCollapsed ? 'hidden' : 'flex'} items-center gap-2 overflow-hidden`}>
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

        {/* Teacher badge */}
        <div className={`px-4 py-3 border-b border-[#eeeae2] ${isRailCollapsed ? 'hidden' : 'flex'} justify-center`}>
          <span className="inline-flex items-center rounded-full bg-[#fcf4db] text-[#765900] border border-[#eadfb9] text-xs px-3.5 py-1 font-bold tracking-wide">
            Teacher Portal
          </span>
        </div>

        {/* Navigation (Independent scrolling with collapsible section headers) */}
        <nav className="flex-1 overflow-y-auto p-2.5 space-y-4 custom-scrollbar min-h-0">
          {NAV_GROUPS.map((group, groupIdx) => {
            const hasActiveChild = group.items.some((item) => !item.disabled && isPathActive(item.path));
            const isCollapsed = !hasActiveChild && Boolean(collapsedGroups[group.title]);

            return (
              <div key={groupIdx} className="space-y-1">
                {/* Group Heading (only in expanded desktop mode) */}
                <button
                  type="button"
                  onClick={() => toggleGroup(group.title)}
                  className={`w-full ${isRailCollapsed ? 'hidden' : 'flex'} items-center justify-between px-3 pt-1.5 pb-1 text-xs font-bold uppercase tracking-wider text-slate-400 hover:text-[#765900] transition-colors cursor-pointer`}
                >
                  <span>{group.title}</span>
                  <div className="transition-transform duration-200">
                    {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  </div>
                </button>

                {/* Group Nav Items */}
                <AnimatedDisclosure open={!isCollapsed}>{() => (
<div className="space-y-0.5">
                    {group.items.map(({ icon: Icon, label, path, disabled }) => {
                      const isActive = !disabled && isPathActive(path);
                      const isChat = path === '/teacher/chat';

                      return (
                        <button
                          key={path}
                          type="button"
                          onClick={() => !disabled && handleNav(path)}
                          disabled={disabled}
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
                              : 'text-slate-600 hover:text-[#765900] hover:bg-[#fcf4db]/70'
                          }`}
                        >
                          <div className={`flex items-center gap-3 min-w-0 ${isRailCollapsed ? 'justify-center' : ''}`}>
                            <Icon
                              size={19}
                              className={`shrink-0 transition-colors ${
                                isActive ? 'text-[#8a6a00]' : 'text-slate-400 group-hover:text-[#8a6a00]'
                              }`}
                            />
                            <span className={`truncate ${isRailCollapsed ? 'hidden' : 'inline'}`}>{label}</span>
                          </div>

                          {isChat && unreadCount > 0 && (
                            <span className={`shrink-0 px-2 py-0.5 text-[10px] font-bold rounded-full bg-[#F2C230] text-[#171c25] leading-none shadow-xs ${
                              isRailCollapsed ? 'hidden' : 'inline-block'
                            }`}>
                              {unreadCount > 99 ? '99+' : unreadCount}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
)}</AnimatedDisclosure>
              </div>
            );
          })}
        </nav>
      </aside>

      {/* ── Main Container (Desktop adapts smoothly: 72px rail vs 256px expanded; Tablet & Mobile ml-0) ── */}
      <div
        className={`portal-content-shell flex-1 flex flex-col min-h-screen min-w-0 max-w-full overflow-x-clip transition-all duration-300 ml-0 ${
          isRailCollapsed ? 'lg:ml-[72px]' : 'lg:ml-64'
        }`}
      >
        {/* Site Announcement Banner */}
        <AnnouncementBanner />

        {/* ── Shared Unified Portal Header ── */}
        <PortalHeader
          role="teacher"
          sidebarOpen={isExpandedOrOpen}
          onToggleSidebar={toggleSidebar}
          onOpenSearch={() => setSearchOpen(true)}
          profile={profile}
          onSignOut={handleSignOut}
          isSigningOut={isSigningOut}
        />

        {/* Page body */}
        <main className={`portal-page-content ${location.pathname === '/teacher' || location.pathname.startsWith('/teacher/profile') ? '' : 'portal-inner-page'} flex-1 p-4 sm:p-6 space-y-3 sm:space-y-6 mx-auto w-full page-transition pb-[calc(1.5rem+env(safe-area-inset-bottom))]`}>
          {children}
        </main>

        <PortalPolicyFooter />
      </div>

      <PortalMobileNav
        role="teacher"
        onNavigate={handleNav}
        isPathActive={isPathActive}
        drawerOpen={drawerOpen}
        onOpenMore={() => setDrawerOpen(true)}
        hidden={searchOpen}
      />

      {/* ── Global Search Modal ── */}
      <GlobalSearchModal
        isOpen={searchOpen}
        onClose={() => setSearchOpen(false)}
        role="teacher"
        onSignOut={handleSignOut}
      />
    </div>
  );
};

export default TeacherShell;
