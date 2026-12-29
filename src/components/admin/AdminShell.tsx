import { AnimatedDisclosure } from "../common/PortalMotion";
import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  MessageSquare,
  Calendar,
  GraduationCap,
  Users,
  BookMarked,
  FileCheck2,
  ShoppingBag,
  DollarSign,
  UserCheck,
  Coins,
  Bot,
  ClipboardCheck,
  ShieldAlert,
  Megaphone,
  PanelLeftClose,
  PanelLeft,
  ChevronDown,
  ChevronRight,
  Smartphone,
  ShieldCheck,
  MessageSquareQuote,
} from 'lucide-react';
import Logo from '../ui/Logo';
import { useAuth } from '../../features/auth/AuthContext';
import { useUnreadChatCount } from '../../hooks/useUnreadChatCount';
import { useSidebarNav } from '../../hooks/useSidebarNav';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { AnnouncementBanner } from '../common/AnnouncementBanner';
import { APP_VERSION } from '../../utils/version';
import PortalHeader from '../common/PortalHeader';
import PortalMobileNav from '../common/PortalMobileNav';
import PortalDrawer from '../common/PortalDrawer';
import GlobalSearchModal from '../common/GlobalSearchModal';
import { PortalPolicyFooter } from '../common/PortalPolicyFooter';

interface AdminShellProps {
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
      { icon: LayoutDashboard, label: 'Dashboard', path: '/admin' },
      { icon: MessageSquare, label: 'Chat', path: '/admin/chat' },
      { icon: ShieldAlert, label: 'Visibility Requests', path: '/admin/visibility-requests' },
    ],
  },
  {
    title: 'People & Scheduling',
    items: [
      { icon: ClipboardCheck, label: 'Attendance', path: '/admin/attendance' },
      { icon: UserCheck, label: 'Roster Manager', path: '/admin/roster' },
      { icon: Calendar, label: 'Schedule', path: '/admin/schedule' },
      { icon: GraduationCap, label: 'Teachers', path: '/admin/teachers' },
      { icon: Users, label: 'Students', path: '/admin/students' },
    ],
  },
  {
    title: 'Academics',
    items: [
      { icon: BookMarked, label: 'Notes', path: '/admin/notes' },
      { icon: FileCheck2, label: 'Assessment Centre', path: '/admin/tests' },
      { icon: ShoppingBag, label: 'Store', path: '/admin/store' },
    ],
  },
  {
    title: 'Communication',
    items: [
      { icon: Megaphone, label: 'Announcements', path: '/admin/announcements' },
      { icon: MessageSquareQuote, label: 'Comments', path: '/admin/comments' },
    ],
  },
  {
    title: 'Finance & Tools',
    items: [
      { icon: Bot, label: 'Sage', path: '/admin/sage' },
      { icon: DollarSign, label: 'Prices', path: '/admin/prices' },
      { icon: Coins, label: 'Fees', path: '/admin/fees' },
    ],
  },
  {
    title: 'App',
    items: [
      { icon: Smartphone, label: 'Android App', path: '/admin/android-app' },
      { icon: ShieldCheck, label: 'Policies', path: '/dashboard/policies' },
    ],
  },
];

export const AdminShell: React.FC<AdminShellProps> = ({ children }) => {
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
  } = useSidebarNav('admin');

  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('scholario_admin_collapsed_groups');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const toggleGroup = (title: string) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [title]: !prev[title] };
      try {
        localStorage.setItem('scholario_admin_collapsed_groups', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const [isSigningOut, setIsSigningOut] = useState(false);
  const [pendingVisibilityCount, setPendingVisibilityCount] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);

  const drawerNavGroups = React.useMemo(() => {
    return NAV_GROUPS.map((group) => ({
      title: group.title,
      items: group.items.map((item) => ({
        icon: item.icon,
        label: item.label,
        path: item.path,
        disabled: item.disabled,
        badge:
          item.path === '/admin/chat' && unreadCount > 0
            ? unreadCount > 99
              ? '99+'
              : unreadCount
            : item.path === '/admin/visibility-requests' && pendingVisibilityCount > 0
            ? pendingVisibilityCount > 99
              ? '99+'
              : pendingVisibilityCount
            : undefined,
        badgeColor:
          item.path === '/admin/visibility-requests'
            ? ('amber' as const)
            : ('gold' as const),
      })),
    }));
  }, [unreadCount, pendingVisibilityCount]);

  useEffect(() => {
    let isMounted = true;
    const fetchPending = async () => {
      try {
        const res = await fetch('/api/admin/visibility-requests');
        if (res.ok) {
          const data: any = await res.json();
          if (isMounted) setPendingVisibilityCount(data?.pendingCount || 0);
        }
      } catch (err) {
        console.warn('[AdminShell] Failed to fetch pending visibility requests:', err);
      }
    };
    fetchPending();

    let channel: any = null;
    if (isSupabaseConfigured) {
      channel = supabase
        .channel('admin-shell-visibility-requests')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'visibility_requests' }, () => {
          fetchPending();
        })
        .subscribe();
    }

    return () => {
      isMounted = false;
      if (channel) {
        supabase.removeChannel(channel);
      }
    };
  }, []);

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
    if (path === '/admin') {
      return activeNav === '/admin';
    }
    if (path.startsWith('/admin/attendance')) {
      return activeNav.startsWith('/admin/attendance');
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
    <div className="portal-workspace min-h-screen flex" style={{ fontFamily: 'Plus Jakarta Sans, sans-serif' }}>
      {/* ── Overlay Navigation Drawer (Phone & Tablet, hidden on Desktop lg:) ── */}
      <PortalDrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        role="admin"
        profile={profile}
        navGroups={drawerNavGroups}
        onOpenSearch={() => setSearchOpen(true)}
        onSignOut={handleSignOut}
        isSigningOut={isSigningOut}
      />

      {/* ── Desktop Persistent Sidebar (>=1024px, 72px rail when collapsed, 256px when expanded) ── */}
      <aside
        className={`portal-desktop-sidebar hidden lg:flex fixed inset-y-0 left-0 z-40 bg-white border-r border-[#dedbd4] flex-col transition-all duration-300 ${
          isRailCollapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        {/* Top Header: Logo + Collapse Toggle */}
        <div className="h-14 sm:h-16 flex items-center justify-between px-3.5 border-b border-[#eeeae2] shrink-0">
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

        {/* Small Admin Panel Badge */}
        <div className={`px-4 py-2.5 border-b border-[#eeeae2] ${isRailCollapsed ? 'hidden' : 'flex'} items-center justify-between`}>
          <span className="text-xs font-semibold text-[#765900] bg-[#fcf4db] border border-[#eadfb9] px-2.5 py-0.5 rounded-md">
            Admin Panel
          </span>
          <span className="text-xs text-slate-500 font-medium">{APP_VERSION}</span>
        </div>

        {/* Scrolling Navigation (Independent scroll) */}
        <nav className="flex-1 overflow-y-auto p-2.5 space-y-4 min-h-0 hide-scrollbar">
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
                      const isChat = path === '/admin/chat';
                      const isVisibility = path === '/admin/visibility-requests';

                      return (
                        <button
                          key={path}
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
                              size={20}
                              className={`shrink-0 transition-colors ${
                                isActive ? 'text-[#8a6a00]' : 'text-slate-400 group-hover:text-[#8a6a00]'
                              }`}
                            />
                            <span className={`truncate tracking-tight ${isRailCollapsed ? 'hidden' : 'inline'}`}>{label}</span>
                          </div>

                          {/* Right Badges */}
                          <div className={`items-center gap-1.5 shrink-0 ml-2 ${isRailCollapsed ? 'hidden' : 'flex'}`}>
                            {isChat && unreadCount > 0 && !disabled && (
                              <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-[#F2C230] text-[#171c25] leading-none">
                                {unreadCount > 99 ? '99+' : unreadCount}
                              </span>
                            )}

                            {isVisibility && pendingVisibilityCount > 0 && !disabled && (
                              <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-[#F2C230] text-[#171c25] leading-none">
                                {pendingVisibilityCount > 99 ? '99+' : pendingVisibilityCount}
                              </span>
                            )}

                            {disabled && (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-500 border border-neutral-200 dark:border-neutral-700">
                                Soon
                              </span>
                            )}
                          </div>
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

      {/* ── Main Layout Container (Desktop adapts smoothly: 72px rail vs 256px expanded; Tablet & Mobile ml-0) ── */}
      <div
        className={`portal-content-shell flex-1 flex flex-col min-h-screen min-w-0 max-w-full overflow-x-clip transition-all duration-300 ml-0 ${
          isRailCollapsed ? 'lg:ml-[72px]' : 'lg:ml-64'
        }`}
      >
        {/* Site Announcement Banner */}
        <AnnouncementBanner />

        {/* ── Shared Unified Portal Header ── */}
        <PortalHeader
          role="admin"
          sidebarOpen={isExpandedOrOpen}
          onToggleSidebar={toggleSidebar}
          onOpenSearch={() => setSearchOpen(true)}
          profile={profile}
          onSignOut={handleSignOut}
          isSigningOut={isSigningOut}
        />

        {/* Content Area */}
        <main className={`portal-page-content ${location.pathname === '/admin' || location.pathname.startsWith('/admin/profile') ? '' : 'portal-inner-page'} flex-1 p-4 sm:p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-6 admin-page max-w-full`}>
          {children}
        </main>

        <PortalPolicyFooter />
      </div>

      <PortalMobileNav
        role="admin"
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
        role="admin"
        onSignOut={handleSignOut}
      />
    </div>
  );
};

export default AdminShell;
