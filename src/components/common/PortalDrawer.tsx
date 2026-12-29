import { AnimatedDisclosure } from "./PortalMotion";
import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useModalScrollLock } from '../../hooks/useModalScrollLock';
import { drawerViewportBounds, drawerSwipeIntent, type DrawerViewport } from '../../lib/drawerViewport';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Search,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import Logo from '../ui/Logo';
import type { Profile } from '../../types';

export interface PortalNavItem {
  icon: any;
  label: string;
  path: string;
  badge?: number | string | null;
  badgeColor?: 'gold' | 'amber' | 'neutral';
  disabled?: boolean;
}

export interface PortalNavGroup {
  title: string;
  items: PortalNavItem[];
}

export interface PortalDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  role: 'admin' | 'teacher' | 'student';
  profile: Profile | null;
  navGroups: PortalNavGroup[];
  onOpenSearch: () => void;
  onSignOut?: () => Promise<void> | void;
  isSigningOut?: boolean;
  activePath?: string;
  extraFooterAction?: React.ReactNode;
}

export const PortalDrawer: React.FC<PortalDrawerProps> = ({
  isOpen,
  onClose,
  role,
  profile: _profile,
  navGroups,
  onOpenSearch,
  activePath,
  extraFooterAction,
}) => {
  const navigate = useNavigate();
  const location = useLocation();

  const currentPath = activePath || location.pathname;

  const drawerRef = useRef<HTMLElement>(null);
  const previousActiveElementRef = useRef<HTMLElement | null>(null);

  // Both layers use the same visual viewport when mobile browser chrome moves.
  const [viewport,setViewport]=useState<DrawerViewport|null>(null);
  const [mobile,setMobile]=useState(()=>typeof window==='undefined'||!window.matchMedia('(min-width: 1024px)').matches);
  const mobileOpen=isOpen&&mobile;
  useModalScrollLock(mobileOpen);
  useLayoutEffect(()=>{
    if(typeof window==='undefined')return;
    const query=window.matchMedia('(min-width: 1024px)');
    const refresh=()=>setMobile(!query.matches);
    refresh();query.addEventListener('change',refresh);
    return ()=>query.removeEventListener('change',refresh);
  },[]);
  useEffect(()=>{if(isOpen&&!mobile)onClose();},[isOpen,mobile,onClose]);
  useLayoutEffect(()=>{
    if(!mobileOpen)return;
    const vv=window.visualViewport;
    let frame=0;
    const update=()=>{
      const bounds=drawerViewportBounds(vv,{width:window.innerWidth,height:window.innerHeight});
      setViewport(previous=>bounds&&previous&&Object.keys(bounds).every(key=>bounds[key as keyof DrawerViewport]===previous[key as keyof DrawerViewport])?previous:bounds);
    };
    const queue=()=>{if(frame)window.cancelAnimationFrame(frame);frame=window.requestAnimationFrame(()=>{frame=0;update();});};
    update();
    window.addEventListener('resize',queue);
    vv?.addEventListener('resize',queue);
    vv?.addEventListener('scroll',queue);
    return ()=>{
      if(frame)window.cancelAnimationFrame(frame);
      window.removeEventListener('resize',queue);
      vv?.removeEventListener('resize',queue);
      vv?.removeEventListener('scroll',queue);
    };
  },[mobileOpen]);

  // Swipe left closes; vertical menu scrolling never closes the drawer.
  const touchStartRef = useRef<{x:number;y:number}|null>(null);
  const handleTouchStart = (e: React.TouchEvent) => {
    if(e.touches.length!==1){touchStartRef.current=null;return;}
    touchStartRef.current={x:e.touches[0].clientX,y:e.touches[0].clientY};
  };
  const handleTouchMove = (e: React.TouchEvent) => {
    const from=touchStartRef.current;if(!from||e.touches.length!==1)return;
    const dx=from.x-e.touches[0].clientX,dy=Math.abs(from.y-e.touches[0].clientY);
    const intent=drawerSwipeIntent(dx,dy);
    if(intent==='vertical'){touchStartRef.current=null;return;}
    if(intent==='close'){touchStartRef.current=null;onClose();}
  };
  const handleTouchEnd=()=>{touchStartRef.current=null;};

  // Close on route change
  useEffect(() => {
    onClose();
  }, [location.pathname]);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // Close on phone Back button (popstate)
  useEffect(() => {
    if (!isOpen) return;
    const handlePopState = () => {
      onClose();
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [isOpen, onClose]);

  // Focus without jumping the underlying page. The shared hook owns scroll lock.
  useEffect(() => {
    if(!mobileOpen)return;
    previousActiveElementRef.current=document.activeElement as HTMLElement;
    const focusable=()=>Array.from(drawerRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )||[]).filter(el=>!el.closest('[inert], [aria-hidden="true"]'));
    focusable()[0]?.focus({preventScroll:true});
    const handleTrapTab=(e:KeyboardEvent)=>{
      if(e.key!=='Tab')return;
      const elements=focusable(),first=elements[0],last=elements.at(-1);
      if(!first||!last)return;
      if(e.shiftKey&&document.activeElement===first){last.focus({preventScroll:true});e.preventDefault();}
      else if(!e.shiftKey&&document.activeElement===last){first.focus({preventScroll:true});e.preventDefault();}
    };
    window.addEventListener('keydown',handleTrapTab);
    return ()=>{
      window.removeEventListener('keydown',handleTrapTab);
      if(previousActiveElementRef.current?.isConnected)previousActiveElementRef.current.focus({preventScroll:true});
    };
  },[mobileOpen]);

  // Collapsible group state (saved per role in localStorage)
  const storageKey = `scholario_${role}_drawer_collapsed_groups`;
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const toggleGroup = (title: string) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [title]: !prev[title] };
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const handleNav = (path: string) => {
    onClose();
    navigate(path);
  };

  const isPathActive = (path: string) => {
    if (path === `/${role}`) {
      return currentPath === `/${role}`;
    }
    if (path === '/dashboard/policies') {
      return (
        currentPath.startsWith('/dashboard/policies') ||
        currentPath.startsWith('/policies') ||
        currentPath === '/privacy' ||
        currentPath === '/privacy-policy' ||
        currentPath === '/terms' ||
        currentPath === '/terms-of-service' ||
        currentPath === '/refund' ||
        currentPath === '/refund-policy' ||
        currentPath === '/cookies' ||
        currentPath === '/cookie-policy' ||
        currentPath === '/fee-policy'
      );
    }
    return currentPath.startsWith(path);
  };

  if(typeof document==='undefined')return null;
  return createPortal(
    <div className="portal-drawer-viewport lg:hidden" style={viewport||undefined} aria-hidden={!mobileOpen} inert={!mobileOpen}>
      {/* ── Backdrop Overlay (Visible on phones & tablets, hidden on desktop lg:) ── */}
      <div
        className={`absolute inset-0 bg-black/60 backdrop-blur-xs portal-drawer-backdrop ${
          mobileOpen
            ? 'is-open'
            : 'is-closed'
        }`}
        onClick={onClose}
        aria-hidden="true"
      />

      {/* ── Slide-in Navigation Overlay Drawer (Phone: 85vw up to 320px, Tablet: 280px wide, Hidden on desktop lg:) ── */}
      <aside
        ref={drawerRef}
        id="portal-sidebar-nav"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        aria-hidden={!mobileOpen}
        inert={!mobileOpen}
        role="dialog"
        aria-modal={mobileOpen?true:undefined}
        aria-label="Navigation drawer"
        className={`absolute inset-y-0 left-0 w-[min(85vw,320px)] md:w-[280px] bg-white dark:bg-[#111111] border-r border-black/[0.08] dark:border-white/[0.12] rounded-r-[28px] shadow-2xl flex flex-col overflow-hidden min-h-0 portal-drawer-motion ${
          mobileOpen ? 'translate-x-0 pointer-events-auto' : '-translate-x-full pointer-events-none'
        }`}
        style={{
          backdropFilter: 'blur(28px)',
          WebkitBackdropFilter: 'blur(28px)',
        }}
      >
        {/* ── Header: Logo + 44px Close button (divider line removed, spacious padding) ── */}
        <div className="min-h-[72px] py-3.5 px-4 flex items-center justify-between shrink-0 pt-[calc(0.875rem+env(safe-area-inset-top,0px))]">
          <div className="flex items-center gap-2 min-w-0 pr-2">
            <Logo size="sm" variant="full" />
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-3 min-h-[44px] min-w-[44px] text-xs font-semibold flex items-center justify-center rounded-xl text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#F2C230] transition-colors cursor-pointer shrink-0"
            aria-label="Close navigation drawer"
          >
            Close
          </button>
        </div>

        {/* ── Search Bar Trigger (Placed directly under Logo header with clean 12-16px spacing) ── */}
        <div className="px-4 pb-3 pt-0 shrink-0">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSearch();
            }}
            className="w-full h-12 px-3.5 rounded-xl bg-neutral-100 dark:bg-white/[0.06] border border-black/[0.06] dark:border-white/[0.10] flex items-center justify-between text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/60 dark:hover:bg-white/[0.10] active:scale-[0.99] transition-all cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#F2C230]"
          >
            <div className="flex items-center gap-2.5">
              <Search size={16} className="text-neutral-400" />
              <span>Search anything...</span>
            </div>
            <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-[10px] font-mono text-neutral-500 shadow-2xs">
              /
            </kbd>
          </button>
        </div>

        {/* ── Navigation Links (Fills freed space, Independent Scrolling, 52px Touch Height, Bottom Safe Area Padding) ── */}
        <nav className="portal-drawer-scroll flex-1 overflow-y-auto p-2.5 space-y-3 custom-scrollbar min-h-0 pb-[calc(2rem+env(safe-area-inset-bottom,0px))]">
          {navGroups.map((group, groupIdx) => {
            const hasActiveChild = group.items.some(
              (item) => !item.disabled && isPathActive(item.path)
            );
            const isCollapsed = !hasActiveChild && Boolean(collapsedGroups[group.title]);

            return (
              <div key={groupIdx} className="space-y-1">
                {/* Group Heading */}
                <button
                  type="button"
                  onClick={() => toggleGroup(group.title)}
                  className="w-full flex items-center justify-between px-3 pt-1.5 pb-1 text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200 transition-colors cursor-pointer"
                >
                  <span>{group.title}</span>
                  <div className={`transition-transform duration-200 ${isCollapsed ? '' : 'rotate-0'}`}>
                    {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  </div>
                </button>

                {/* Group Nav Items */}
                <AnimatedDisclosure open={!isCollapsed}>{() => (
<div className="space-y-1">
                    {group.items.map(({ icon: Icon, label, path, badge, badgeColor, disabled }) => {
                      const isActive = !disabled && isPathActive(path);

                      return (
                        <button
                          key={path}
                          type="button"
                          onClick={() => !disabled && handleNav(path)}
                          disabled={disabled}
                          className={`w-full h-[52px] min-h-[52px] flex items-center justify-between px-3.5 rounded-xl font-semibold transition-all relative cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#F2C230] ${
                            isActive
                              ? 'bg-[rgba(242,194,48,0.14)] dark:bg-[rgba(242,194,48,0.16)] text-neutral-900 dark:text-white font-bold before:absolute before:left-0 before:top-2.5 before:bottom-2.5 before:w-[3px] before:bg-[#F2C230] before:rounded-r'
                              : disabled
                              ? 'text-neutral-400 dark:text-neutral-600 opacity-50 cursor-not-allowed'
                              : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800/70'
                          }`}
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            <Icon
                              size={22}
                              className={`shrink-0 transition-colors ${
                                isActive
                                  ? 'text-[#8A6A00] dark:text-[#F2C230]'
                                  : 'text-neutral-400'
                              }`}
                            />
                            <span className="text-[15px] truncate tracking-tight text-left">
                              {label}
                            </span>
                          </div>

                          {/* Right Badge */}
                          {badge !== undefined && badge !== null && (
                            <span
                              className={`px-2 py-0.5 text-xs font-bold rounded-full leading-none shrink-0 ${
                                badgeColor === 'amber'
                                  ? 'bg-amber-500 text-white'
                                  : 'bg-[#F2C230] text-[#111111]'
                              }`}
                            >
                              {badge}
                            </span>
                          )}

                          {disabled && (
                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-500 border border-neutral-200 dark:border-neutral-700">
                              Soon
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

          {extraFooterAction && (
            <div className="pt-2 px-1">
              {extraFooterAction}
            </div>
          )}
        </nav>
      </aside>
    </div>,
    document.body
  );
};

export default PortalDrawer;
