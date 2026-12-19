import React, { useState, useEffect, useRef } from 'react';
import { ShoppingBag, Menu, X, LogIn, UserPlus, ExternalLink, Download, Smartphone } from 'lucide-react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../features/auth/AuthContext';
import { useLatestApk } from '../../hooks/useLatestApk';
import { isRedesignEnabled } from '../../lib/featureFlags';
import { NavbarOld } from './NavbarOld';
import { AboutModal } from '../ui/AboutModal';
import { ContactModal } from '../ui/ContactModal';

interface NavbarProps {
  onNavigate?: (page: string) => void;
  onOpenAbout?: () => void;
  onOpenContact?: () => void;
}

const Navbar: React.FC<NavbarProps> = ({ onNavigate, onOpenAbout, onOpenContact }) => {
  if (!isRedesignEnabled()) {
    return <NavbarOld onNavigate={onNavigate} />;
  }

  const [menuOpen, setMenuOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const navContainerRef = useRef<HTMLDivElement>(null);
  const menuCardRef = useRef<HTMLDivElement>(null);

  const { session, profile } = useAuth();
  const { apkInfo, isIos } = useLatestApk();
  const navigate = useNavigate();
  const location = useLocation();

  // Close menu automatically if window is resized to desktop (>= 1024px)
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth >= 1024 && menuOpen) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [menuOpen]);

  // Lock body scroll while menu is open
  useEffect(() => {
    if (menuOpen) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = originalOverflow;
      };
    }
  }, [menuOpen]);

  // Close menu on outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent | TouchEvent) => {
      if (
        menuOpen &&
        navContainerRef.current &&
        !navContainerRef.current.contains(e.target as Node) &&
        menuCardRef.current &&
        !menuCardRef.current.contains(e.target as Node)
      ) {
        setMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
    };
  }, [menuOpen]);

  // Close menu on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && menuOpen) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [menuOpen]);

  // Close menu on route change
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  const handleAuthAction = () => {
    setMenuOpen(false);
    if (session) {
      if (profile?.role === 'admin') navigate('/admin');
      else if (profile?.role === 'teacher') navigate('/teacher');
      else navigate('/student');
      return;
    }
    if (onNavigate) {
      onNavigate('login');
    } else {
      navigate('/login');
    }
  };

  const handleOpenAbout = () => {
    setMenuOpen(false);
    if (onOpenAbout) {
      onOpenAbout();
    } else {
      setAboutOpen(true);
    }
  };

  const handleOpenContact = () => {
    setMenuOpen(false);
    if (onOpenContact) {
      onOpenContact();
    } else {
      setContactOpen(true);
    }
  };

  const handleHomeClick = (e: React.MouseEvent) => {
    setMenuOpen(false);
    if (location.pathname === '/') {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <>
      {/* ── Dim Backdrop: light dim rgba(0,0,0,0.25) + 6px blur in light, rgba(0,0,0,0.30) with NO blur in dark ── */}
      <div
        id="nav-backdrop"
        aria-hidden="true"
        onClick={() => setMenuOpen(false)}
        className={`fixed inset-0 z-40 transition-all duration-300 ease-out nav-backdrop ${
          menuOpen ? 'opacity-100 pointer-events-auto visible' : 'opacity-0 pointer-events-none invisible'
        }`}
      />

      {/* ── Floating Header & Dropdown Container ── */}
      <header className="fixed top-3.5 sm:top-4 inset-x-4 sm:inset-x-6 lg:inset-x-8 z-50 mx-auto w-auto max-w-full sm:max-w-[720px] lg:max-w-[1200px] pointer-events-none flex flex-col items-center">
        {/* Floating Pill Navbar */}
        <nav
          ref={navContainerRef}
          id="main-navbar-pill"
          aria-label="Main Navigation"
          className="pointer-events-auto w-full transition-all duration-300 ease-out bg-white lg:bg-white/90 lg:backdrop-blur-[16px] text-[#111111] dark:text-white rounded-[28px] sm:rounded-[32px] border border-black/[0.08] shadow-[0_8px_32px_rgba(0,0,0,0.08)]"
        >
          <div className="flex items-center justify-between h-14 sm:h-16 px-4 sm:px-6">
            {/* Left: Scholario logo & wordmark */}
            <Link
              to="/"
              onClick={handleHomeClick}
              className="flex items-center gap-2.5 shrink-0 rounded-2xl p-1 -ml-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7C3AED] active:scale-95 transition-transform"
              aria-label="Scholario — Home"
            >
              {/* Logo icon tile with subtle gold-tinted background and border (not cropped) */}
              <div
                style={{
                  backgroundColor: 'rgba(124, 58, 237,0.12)',
                  borderColor: 'rgba(124, 58, 237,0.35)',
                }}
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-[10px] border p-1 shrink-0 shadow-xs flex items-center justify-center"
              >
                <img
                  src="/logo.svg"
                  alt="Scholario"
                  className="w-full h-full object-contain"
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).src = '/favicon.svg';
                  }}
                />
              </div>

              {/* Wordmark & Tagline */}
              <div className="flex flex-col leading-tight">
                <span className="font-extrabold tracking-tight text-base sm:text-lg text-[#111111] dark:text-white">
                  Scholario
                </span>
                <span className="hidden md:inline-block text-[8px] font-bold tracking-[0.16em] uppercase text-[#737373] dark:text-[#A3A3A3]">
                  LEARN · GROW · ACHIEVE
                </span>
              </div>
            </Link>

            {/* Desktop Center: Inline Links (Home, About Us, Leadership, Contact with gold underline on active) */}
            <div className="hidden lg:flex items-center gap-8">
              <Link
                to="/"
                onClick={handleHomeClick}
                className={`text-[14px] font-bold transition-all pb-1 ${
                  location.pathname === '/'
                    ? 'text-[#111111] dark:text-white border-b-2 border-[#7C3AED]'
                    : 'text-[#666666] dark:text-[#A3A3A3] hover:text-[#111111] dark:hover:text-white border-b-2 border-transparent'
                }`}
              >
                Home
              </Link>
              <button
                type="button"
                onClick={handleOpenAbout}
                className="text-[14px] font-bold text-[#666666] dark:text-[#A3A3A3] hover:text-[#111111] dark:hover:text-white transition-all pb-1 cursor-pointer border-b-2 border-transparent"
              >
                About Us
              </button>
              <Link
                id="desktop-nav-leadership"
                to="/leadership"
                className={`text-[14px] font-bold transition-all pb-1 ${
                  location.pathname === '/leadership'
                    ? 'text-[#111111] dark:text-white border-b-2 border-[#7C3AED]'
                    : 'text-[#666666] dark:text-[#A3A3A3] hover:text-[#111111] dark:hover:text-white border-b-2 border-transparent'
                }`}
              >
                Leadership
              </Link>
              <button
                type="button"
                onClick={handleOpenContact}
                className="text-[14px] font-bold text-[#666666] dark:text-[#A3A3A3] hover:text-[#111111] dark:hover:text-white transition-all pb-1 cursor-pointer border-b-2 border-transparent"
              >
                Contact
              </button>
              <Link
                id="nav-policies-desktop-link"
                to="/policies"
                className={`text-[14px] font-bold transition-all pb-1 border-b-2 ${
                  location.pathname.startsWith('/policies') ||
                  location.pathname === '/privacy' ||
                  location.pathname === '/terms' ||
                  location.pathname === '/refund' ||
                  location.pathname === '/cookies'
                    ? 'text-[#111111] dark:text-white border-[#7C3AED]'
                    : 'text-[#666666] dark:text-[#A3A3A3] hover:text-[#111111] dark:hover:text-white border-transparent'
                }`}
              >
                Policies
              </Link>
              <Link
                id="nav-comments-desktop-link"
                to="/comments"
                className={`text-[14px] font-bold transition-all pb-1 border-b-2 ${
                  location.pathname === '/comments'
                    ? 'text-[#111111] border-[#7C3AED]'
                    : 'text-[#666666] hover:text-[#111111] border-transparent'
                }`}
              >
                Comments
              </Link>
            </div>

            <Link to="/store" className="hidden lg:inline-flex items-center gap-1.5 font-bold text-sm px-2 py-2 text-slate-900"><ShoppingBag size={16}/>Store</Link>
            {/* Desktop Right: Sign in, Register & Apply */}
            <div className="hidden lg:flex items-center gap-3">
              {/* Get the app outlined button on desktop (hidden if no apk metadata) */}
              {apkInfo && apkInfo.url && (
                isIos ? (
                  <span className="hidden xl:inline-flex h-10 px-3.5 rounded-full border border-black/15 dark:border-white/15 text-xs font-bold text-neutral-400 items-center justify-center select-none">
                    Android only
                  </span>
                ) : (
                  <a
                    href={apkInfo.url}
                    download={apkInfo.fileName || `scholario-${apkInfo.version}.apk`}
                    className="h-10 px-3.5 rounded-full border border-black/20 dark:border-white/20 hover:border-[#7C3AED] dark:hover:border-[#7C3AED] text-xs font-bold text-[#111111] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:scale-[0.98] transition-all flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7C3AED]"
                    title={`Download Scholario App (v${apkInfo.version})`}
                  >
                    <Download size={14} className="text-[#8A6A00] dark:text-[#7C3AED]" />
                    <span>Get the app</span>
                  </a>
                )
              )}

              {/* Sign in outlined pill */}
              <button
                type="button"
                onClick={handleAuthAction}
                className="h-10 px-4 rounded-full border border-black/20 dark:border-white/20 hover:border-black dark:hover:border-white text-xs sm:text-sm font-bold text-[#111111] dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:scale-[0.98] transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7C3AED]"
              >
                {session ? 'Dashboard' : 'Sign in'}
              </button>

              {/* Register & Apply gold pill */}
              <Link
                to="/register"
                className="h-10 px-5 rounded-full bg-[#7C3AED] hover:bg-[#6D28D9] text-white font-extrabold text-xs sm:text-sm shadow-xs active:scale-[0.98] transition-all flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black"
              >
                Register &amp; Apply
              </Link>
            </div>

            {/* Mobile / Tablet Right: Hamburger / X button ONLY (Hidden on Desktop) */}
            <div className="flex items-center lg:hidden">
              <button
                id="mobile-menu-toggle"
                type="button"
                aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((prev: boolean) => !prev)}
                className="w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center text-[#111111] dark:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:scale-90 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7C3AED]"
              >
                {menuOpen ? (
                  <X size={22} className="stroke-[2.5]" />
                ) : (
                  <Menu size={22} className="stroke-[2.5]" />
                )}
              </button>
            </div>
          </div>
        </nav>

        {/* ── Compact Floating Dropdown Card: Frosted glass (Full width on mobile, max-width 420px aligned to the right on tablet, hidden on desktop) ── */}
        <div
          ref={menuCardRef}
          id="mobile-nav-card"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation Menu"
          style={{
            backdropFilter: 'blur(16px)',
            WebkitBackdropFilter: 'blur(16px)',
          }}
          className={`pointer-events-auto mt-2 w-full sm:self-end sm:max-w-[420px] lg:hidden bg-white/95 text-[#111111] dark:text-white rounded-[28px] border border-black/[0.08] shadow-[0_8px_32px_rgba(0,0,0,0.12)] max-h-[calc(100dvh-120px)] overflow-y-auto overscroll-contain transition-all duration-300 ease-out origin-top ${
            menuOpen
              ? 'opacity-100 translate-y-0 visible scale-100'
              : 'opacity-0 -translate-y-2 pointer-events-none invisible scale-[0.98]'
          }`}
        >
          <div className="p-5 flex flex-col">
            {/* 1. Navigation Links: Home, About Us, Leadership, Contact */}
            <nav aria-label="Overlay links" className="flex flex-col space-y-3 sm:space-y-3.5">
              {/* Home */}
              <div
                className={`transition-all duration-300 ease-out ${
                  menuOpen ? 'opacity-100 translate-y-0 delay-75' : 'opacity-0 translate-y-2'
                }`}
              >
                <Link
                  to="/"
                  onClick={handleHomeClick}
                  className={`w-full min-h-[48px] py-1 flex items-center justify-between text-left text-2xl sm:text-[26px] font-extrabold tracking-tight group active:scale-[0.98] transition-colors nav-card-link-item ${
                    location.pathname === '/'
                      ? 'text-[#6D28D9] dark:text-[#7C3AED] is-active'
                      : 'text-[#111111] dark:text-white/95 hover:text-[#6D28D9] dark:hover:text-[#7C3AED]'
                  }`}
                >
                  <span>Home</span>
                  <span
                    className={`text-xl sm:text-2xl group-hover:translate-x-1 transition-all nav-card-arrow ${
                      location.pathname === '/'
                        ? 'text-[#6D28D9] dark:text-[#7C3AED] is-active'
                        : 'text-[#A3A3A3] dark:text-white/60 group-hover:text-[#6D28D9] dark:group-hover:text-[#7C3AED]'
                    }`}
                  >
                    →
                  </span>
                </Link>
              </div>

              {/* About Us */}
              <div
                className={`transition-all duration-300 ease-out ${
                  menuOpen ? 'opacity-100 translate-y-0 delay-100' : 'opacity-0 translate-y-2'
                }`}
              >
                <button
                  type="button"
                  onClick={handleOpenAbout}
                  className="w-full min-h-[48px] py-1 flex items-center justify-between text-left text-2xl sm:text-[26px] font-extrabold tracking-tight text-[#111111] dark:text-white/95 hover:text-[#6D28D9] dark:hover:text-[#7C3AED] group active:scale-[0.98] transition-colors cursor-pointer nav-card-link-item"
                >
                  <span>About Us</span>
                  <span className="text-xl sm:text-2xl text-[#A3A3A3] dark:text-white/60 group-hover:text-[#6D28D9] dark:group-hover:text-[#7C3AED] group-hover:translate-x-1 transition-all nav-card-arrow">
                    →
                  </span>
                </button>
              </div>

              {/* Leadership */}
              <div
                className={`transition-all duration-300 ease-out ${
                  menuOpen ? 'opacity-100 translate-y-0 delay-[125ms]' : 'opacity-0 translate-y-2'
                }`}
              >
                <Link
                  id="nav-leadership-link"
                  to="/leadership"
                  onClick={() => setMenuOpen(false)}
                  className={`w-full min-h-[48px] py-1 flex items-center justify-between text-left text-2xl sm:text-[26px] font-extrabold tracking-tight group active:scale-[0.98] transition-colors nav-card-link-item ${
                    location.pathname === '/leadership'
                      ? 'text-[#6D28D9] dark:text-[#7C3AED] is-active'
                      : 'text-[#111111] dark:text-white/95 hover:text-[#6D28D9] dark:hover:text-[#7C3AED]'
                  }`}
                >
                  <span>Leadership</span>
                  <span
                    className={`text-xl sm:text-2xl group-hover:translate-x-1 transition-all nav-card-arrow ${
                      location.pathname === '/leadership'
                        ? 'text-[#6D28D9] dark:text-[#7C3AED] is-active'
                        : 'text-[#A3A3A3] dark:text-white/60 group-hover:text-[#6D28D9] dark:group-hover:text-[#7C3AED]'
                    }`}
                  >
                    →
                  </span>
                </Link>
              </div>

              {/* Contact */}
              <div
                className={`transition-all duration-300 ease-out ${
                  menuOpen ? 'opacity-100 translate-y-0 delay-150' : 'opacity-0 translate-y-2'
                }`}
              >
                <button
                  type="button"
                  onClick={handleOpenContact}
                  className="w-full min-h-[48px] py-1 flex items-center justify-between text-left text-2xl sm:text-[26px] font-extrabold tracking-tight text-[#111111] dark:text-white/95 hover:text-[#6D28D9] dark:hover:text-[#7C3AED] group active:scale-[0.98] transition-colors cursor-pointer nav-card-link-item"
                >
                  <span>Contact</span>
                  <span className="text-xl sm:text-2xl text-[#A3A3A3] dark:text-white/60 group-hover:text-[#6D28D9] dark:group-hover:text-[#7C3AED] group-hover:translate-x-1 transition-all nav-card-arrow">
                    →
                  </span>
                </button>
              </div>

              {/* Policies */}
              <div
                className={`transition-all duration-300 ease-out ${
                  menuOpen ? 'opacity-100 translate-y-0 delay-[165ms]' : 'opacity-0 translate-y-2'
                }`}
              >
                <Link
                  id="nav-policies-link"
                  to="/policies"
                  onClick={() => setMenuOpen(false)}
                  className={`w-full min-h-[48px] py-1 flex items-center justify-between text-left text-2xl sm:text-[26px] font-extrabold tracking-tight group active:scale-[0.98] transition-colors nav-card-link-item ${
                    location.pathname.startsWith('/policies') ||
                    location.pathname === '/privacy' ||
                    location.pathname === '/terms' ||
                    location.pathname === '/refund' ||
                    location.pathname === '/cookies'
                      ? 'text-[#6D28D9] dark:text-[#7C3AED] is-active'
                      : 'text-[#111111] dark:text-white/95 hover:text-[#6D28D9] dark:hover:text-[#7C3AED]'
                  }`}
                >
                  <span>Policies</span>
                  <span
                    className={`text-xl sm:text-2xl group-hover:translate-x-1 transition-all nav-card-arrow ${
                      location.pathname.startsWith('/policies') ||
                      location.pathname === '/privacy' ||
                      location.pathname === '/terms' ||
                      location.pathname === '/refund' ||
                      location.pathname === '/cookies'
                        ? 'text-[#6D28D9] dark:text-[#7C3AED] is-active'
                        : 'text-[#A3A3A3] dark:text-white/60 group-hover:text-[#6D28D9] dark:group-hover:text-[#7C3AED]'
                    }`}
                  >
                    →
                  </span>
                </Link>
              </div>

              {/* Comments */}
              <div
                className={`transition-all duration-300 ease-out ${
                  menuOpen ? 'opacity-100 translate-y-0 delay-[175ms]' : 'opacity-0 translate-y-2'
                }`}
              >
                <Link
                  id="nav-comments-link"
                  to="/comments"
                  onClick={() => setMenuOpen(false)}
                  className={`w-full min-h-[48px] py-1 flex items-center justify-between text-left text-2xl sm:text-[26px] font-extrabold tracking-tight group active:scale-[0.98] transition-colors nav-card-link-item ${
                    location.pathname === '/comments'
                      ? 'text-[#6D28D9] is-active'
                      : 'text-[#111111] hover:text-[#6D28D9]'
                  }`}
                >
                  <span>Comments</span>
                  <span
                    className={`text-xl sm:text-2xl group-hover:translate-x-1 transition-all nav-card-arrow ${
                      location.pathname === '/comments'
                        ? 'text-[#6D28D9] is-active'
                        : 'text-[#A3A3A3] group-hover:text-[#6D28D9]'
                    }`}
                  >
                    →
                  </span>
                </Link>
              </div>
            </nav>

            {/* 2. Thin divider line: rgba(0,0,0,0.08) in light, rgba(255,255,255,0.14) in dark */}
            <div
              className={`border-t border-black/[0.08] dark:border-[rgba(255,255,255,0.14)] my-4 transition-all duration-300 ease-out nav-card-divider ${
                menuOpen ? 'opacity-100 delay-[180ms]' : 'opacity-0'
              }`}
            />

            {/* 3. Action buttons (Sign in, Register & Apply, WhatsApp Admissions) */}
            <div
              className={`flex flex-col gap-2.5 transition-all duration-300 ease-out ${
                menuOpen ? 'opacity-100 translate-y-0 delay-200' : 'opacity-0 translate-y-2'
              }`}
            >
              <Link to="/store" onClick={()=>setMenuOpen(false)} className="flex items-center justify-center gap-2 h-12 rounded-full bg-violet-50 text-slate-950 font-bold border border-violet-300"><ShoppingBag size={18}/>Store</Link>
              {/* Sign in button: transparent background with 1px border rgba(255,255,255,0.30) in dark */}
              <button
                id="nav-signin-btn"
                type="button"
                onClick={handleAuthAction}
                className="w-full h-12 min-h-[48px] rounded-full bg-transparent hover:bg-black/[0.04] dark:hover:bg-white/[0.08] border border-black/[0.15] dark:border-[rgba(255,255,255,0.30)] text-[#111111] dark:text-white font-bold text-base active:scale-[0.99] transition-all flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7C3AED]"
              >
                <LogIn size={18} className="text-[#111111] dark:text-white" />
                <span>{session ? 'Go to Dashboard' : 'Sign in'}</span>
              </button>

              {/* Register & Apply button: solid gold (#7C3AED) with DARK text and icon (#111111) */}
              <Link
                id="nav-register-btn"
                to="/register"
                onClick={() => setMenuOpen(false)}
                className="w-full h-12 min-h-[48px] rounded-full bg-[#7C3AED] hover:bg-[#6D28D9] text-white font-extrabold text-base shadow-[0_4px_16px_rgba(124, 58, 237,0.35)] active:scale-[0.99] transition-all flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black"
              >
                <UserPlus size={18} className="text-[#111111]" />
                <span className="text-[#111111]">Register &amp; Apply</span>
              </Link>

              {/* Download App outlined pill (only if latest APK metadata is available) */}
              {apkInfo && apkInfo.url && (
                isIos ? (
                  <div
                    className="w-full h-12 min-h-[48px] rounded-full bg-transparent border border-black/[0.15] dark:border-[rgba(255,255,255,0.20)] text-neutral-400 dark:text-neutral-500 font-bold text-base flex items-center justify-center gap-2 select-none"
                  >
                    <Smartphone size={18} className="text-neutral-400" />
                    <span>Android only</span>
                  </div>
                ) : (
                  <a
                    id="nav-download-app-btn"
                    href={apkInfo.url}
                    download={apkInfo.fileName || `scholario-${apkInfo.version}.apk`}
                    onClick={() => setMenuOpen(false)}
                    className="w-full h-12 min-h-[48px] rounded-full bg-transparent hover:bg-black/[0.04] dark:hover:bg-white/[0.08] border border-black/[0.15] dark:border-[rgba(255,255,255,0.30)] text-[#111111] dark:text-white font-bold text-base active:scale-[0.99] transition-all flex items-center justify-between px-5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7C3AED]"
                  >
                    <div className="flex items-center gap-2.5">
                      <Download size={18} className="text-[#111111] dark:text-white" />
                      <span>Download App</span>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-[#7C3AED]/20 dark:bg-[#7C3AED]/25 text-[#8A6A00] dark:text-[#7C3AED]">
                      v{apkInfo.version}
                    </span>
                  </a>
                )
              )}

              {/* WhatsApp Admissions link (green text stays ~90% in dark mode) */}
              <a
                id="nav-whatsapp-link"
                href="https://wa.me/9230586969050?text=Hi%2C%20I%20have%20an%20inquiry%20regarding%20SHS%20Virtual%20Academy%20admissions."
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setMenuOpen(false)}
                className="min-h-[40px] pt-1 text-center text-[13px] sm:text-sm font-semibold text-[#128C7E] dark:text-[#25D366]/90 hover:underline flex items-center justify-center gap-1.5 transition-colors"
              >
                <span>WhatsApp Admissions: +92 305 86969050</span>
                <ExternalLink size={14} className="shrink-0" />
              </a>
            </div>

          </div>
        </div>
      </header>

      {/* Global Modals */}
      <AboutModal open={aboutOpen} onClose={() => setAboutOpen(false)} />
      <ContactModal open={contactOpen} onClose={() => setContactOpen(false)} />

      <style>{`
        .nav-backdrop {
          background-color: rgba(0, 0, 0, 0.25);
          backdrop-filter: blur(6px);
          -webkit-backdrop-filter: blur(6px);
        }
      `}</style>
    </>
  );
};

export default Navbar;
