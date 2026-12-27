import { overlapsRegistration, REGISTRATION_CTA_SELECTOR } from './tangoCollision';
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  X,
  Send,
  Volume2,
  VolumeX,
  Pin,
  PinOff,
  ArrowRight,
  Minimize2,
  GraduationCap,
  UserPlus,
  Wallet,
  Layers,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  PUBLIC_GUIDE_QUICK_CHIPS,
  TANGO_SUPPORTED_BOARDS_INLINE_LIST,
  getPublicGuideLocalAnswer,
  stripTangoStarsUnicode,
  truncateByCodePoints,
} from '../../data/academyKnowledge';
import { TangoMascotSvg, type TangoMascotMood } from './TangoMascotSvg';

// ─── Tango Avatar Size Constants (Public Home Page Only) ────────────────────
export const TANGO_SIZE_DESKTOP = 104; // px (container width >= 1024px)
export const TANGO_SIZE_TABLET = 92; // px (container width 640px – 1023px)
export const TANGO_SIZE_MOBILE = 76; // px (container width < 640px)

// ─── Tunable Turtle-Speed Roaming Constants ─────────────────────────────────
export const ROAM_SPEED_PX_PER_SEC = 20; // Desktop walking speed (15–25 px/sec range)
export const ROAM_SPEED_MOBILE_PX_PER_SEC = 14; // Mobile walking speed (10–18 px/sec range)
export const ROAM_IDLE_MIN_MS = 6000; // Minimum pause/idle duration after each move (6s)
export const ROAM_IDLE_MAX_MS = 12000; // Maximum pause/idle duration after each move (12s)
export const POINTER_HOP_DISTANCE_PX = 26; // Small, gentle pointer-avoidance step distance
export const POINTER_HOP_SPEED_PX_PER_SEC = 20; // Calm speed for pointer-avoidance hop

const TANGO_STAY_STORAGE_KEY = 'scholario_tango_stay_here_v1';
const TANGO_DISMISS_STORAGE_KEY = 'scholario_tango_minimized_v1';
const TANGO_GREETED_STORAGE_KEY = 'scholario_tango_greeted_v1';

const INACTIVITY_SLEEP_MS = 30_000; // ~30s of inactivity -> sleep (zZz)
const FIRST_GREETING_TEXT = 'Meow! Need help choosing your board?';
const FIRST_GREETING_PROMPT = 'Which educational boards and grades do you cover?';

export type TangoGuideState = TangoMascotMood;

export interface PublicTangoGuideProps {
  onNavigate?: (page: string) => void;
  /** Optional config flag if ever enabled outside home page */
  enabled?: boolean;
}

export type RoamingCatGuideProps = PublicTangoGuideProps;

interface TangoChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

interface TangoWalkSegment {
  active: boolean;
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
  startTime: number;
  durationMs: number;
  arcOffset: number;
  nextIdleDoneTime: number;
}

function getRandomIdlePauseMs(): number {
  return ROAM_IDLE_MIN_MS + Math.random() * (ROAM_IDLE_MAX_MS - ROAM_IDLE_MIN_MS);
}

export function getTangoSizeForContainerWidth(containerWidth: number): number {
  if (containerWidth < 640) return TANGO_SIZE_MOBILE;
  if (containerWidth < 1024) return TANGO_SIZE_TABLET;
  return TANGO_SIZE_DESKTOP;
}

function isPublicPreLoginPathname(pathname: string): boolean {
  const clean = (pathname || '/').toLowerCase();
  if (
    clean.startsWith('/dashboard') ||
    clean.startsWith('/portal') ||
    clean.startsWith('/student') ||
    clean.startsWith('/teacher') ||
    clean.startsWith('/parent') ||
    clean.startsWith('/admin') ||
    clean.startsWith('/sage')
  ) {
    return false;
  }
  return true;
}

/**
 * Self-contained browser speech helper for Tango on the public home page.
 * Voice is strictly OFF by default and only speaks if the user toggles speaker ON.
 */
function stopTangoVoice(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

function speakTangoVoice(
  rawText: string,
  onStart?: () => void,
  onEnd?: () => void
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onEnd?.();
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const cleanText = stripTangoStarsUnicode(rawText)
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/[*_#`~]/g, '')
      .replace(/[🐱🐾🎓👨‍👩‍👧🚀📚💡📱📧👋😊]/gu, '')
      .trim();
    if (!cleanText) {
      onEnd?.();
      return;
    }
    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.rate = 1.02;
    utterance.pitch = 1.08;
    const voices = window.speechSynthesis.getVoices();
    const preferred = voices.find(
      (v) =>
        v.lang.startsWith('en') &&
        /samantha|moira|fiona|tessa|neerja|aria|natural|female/i.test(v.name)
    );
    if (preferred) utterance.voice = preferred;
    utterance.onstart = () => onStart?.();
    utterance.onend = () => onEnd?.();
    utterance.onerror = () => onEnd?.();
    window.speechSynthesis.speak(utterance);
  } catch {
    onEnd?.();
  }
}

/**
 * Compact 2D SVG Portrait of Tango (re-exported for backward compatibility)
 */
export const TangoGuideSvg: React.FC<{
  state?: TangoGuideState;
  svgSize?: number;
  uid?: string;
}> = ({ state = 'idle', svgSize = 36, uid = 'tango' }) => (
  <TangoMascotSvg mood={state} size={svgSize} uid={uid} variant="portrait" />
);

/** Small icon mapping for each quick-question chip (pure visual enhancement) */
function renderQuickChipIcon(chipId: string): React.ReactNode {
  switch (chipId) {
    case 'offer':
      return <GraduationCap size={12} className="text-[#7C3AED] shrink-0" />;
    case 'join':
      return <UserPlus size={12} className="text-[#7C3AED] shrink-0" />;
    case 'fees':
      return <Wallet size={12} className="text-[#7C3AED] shrink-0" />;
    case 'boards':
      return <Layers size={12} className="text-[#7C3AED] shrink-0" />;
    default:
      return <GraduationCap size={12} className="text-[#7C3AED] shrink-0" />;
  }
}

/** Cute tiny SVG paw icon for Tango's 3-paw typing indicator */
const TypingPawDot: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 16 16"
    fill="none"
    aria-hidden="true"
    className={`inline-block shrink-0 ${className}`}
  >
    <circle cx="8" cy="10.2" r="3.1" fill="#7C3AED" />
    <circle cx="4.4" cy="6.4" r="1.45" fill="#7C3AED" />
    <circle cx="8" cy="4.8" r="1.5" fill="#7C3AED" />
    <circle cx="11.6" cy="6.4" r="1.45" fill="#7C3AED" />
  </svg>
);

export const PublicTangoGuide: React.FC<PublicTangoGuideProps> = ({
  onNavigate,
  enabled = true,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const chatPanelRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const [isPublicRoute, setIsPublicRoute] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return isPublicPreLoginPathname(window.location.pathname);
  });

  // Live prefers-reduced-motion media query listener
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    setPrefersReducedMotion(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // Measure the preview container width via ResizeObserver
  const measurePreviewContainer = useCallback((): { width: number; height: number } => {
    if (typeof window === 'undefined') {
      return { width: 1280, height: 800 };
    }
    const parentEl =
      wrapperRef.current?.parentElement ||
      document.querySelector('main') ||
      document.documentElement;
    const rectW = parentEl ? Math.round(parentEl.getBoundingClientRect().width) : 0;
    const clientW = document.documentElement?.clientWidth || window.innerWidth;
    const vvW = window.visualViewport?.width ? Math.round(window.visualViewport.width) : window.innerWidth;

    const candidates = [rectW, clientW, vvW, window.innerWidth].filter((n) => n > 100);
    const width = candidates.length > 0 ? Math.min(...candidates) : window.innerWidth;
    const height = window.visualViewport?.height
      ? Math.round(window.visualViewport.height)
      : window.innerHeight;
    return { width, height };
  }, []);

  const [containerDims, setContainerDims] = useState<{ width: number; height: number }>(() =>
    measurePreviewContainer()
  );

  const avatarSize = getTangoSizeForContainerWidth(containerDims.width);
  const avatarSizeRef = useRef<number>(avatarSize);
  const containerDimsRef = useRef<{ width: number; height: number }>(containerDims);

  useEffect(() => {
    avatarSizeRef.current = avatarSize;
    containerDimsRef.current = containerDims;
  }, [avatarSize, containerDims]);

  // Persisted session states ("Stay here" & Minimize) — UNCHANGED storage keys
  const [isFrozen, setIsFrozen] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(TANGO_STAY_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const [isMinimized, setIsMinimized] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(TANGO_DISMISS_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  // Core chat & voice states — UNCHANGED logic
  const [chatOpen, setChatOpen] = useState(false);
  const [speakerEnabled, setSpeakerEnabled] = useState(false); // OFF by default, no autoplay
  const [tangoState, setTangoState] = useState<TangoGuideState>('idle');
  const [isWalking, setIsWalking] = useState(false);
  const [lookOffset, setLookOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [chipsExpandedOverride, setChipsExpandedOverride] = useState<boolean>(false);
  const [sendPulse, setSendPulse] = useState<boolean>(false);

  // First-visit once-per-session greeting bubble state
  const [greetingVisible, setGreetingVisible] = useState<boolean>(false);
  const [bubbleTailPlacement, setBubbleTailPlacement] = useState<'above' | 'below'>('above');
  const [bubbleTailLeftPx, setBubbleTailLeftPx] = useState<number>(48);
  const [bubbleOverlapsMobileText, setBubbleOverlapsMobileText] = useState<boolean>(false);

  const [messages, setMessages] = useState<TangoChatMessage[]>([
    {
      id: 'welcome-tango',
      role: 'assistant',
      content: `Meow! I'm **Tango**, your SHS Virtual Academy guide 🐱🐾 Ask me anything about our boards (${TANGO_SUPPORTED_BOARDS_INLINE_LIST}), fees, live classes, or how to join!`,
    },
  ]);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);

  const hasAskedFirstQuestion = messages.some((m) => m.role === 'user');
  const showQuickChips = !hasAskedFirstQuestion || chipsExpandedOverride;

  // Refs for smooth roaming, sleep/wake timers, and non-annoying nudges
  const posRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const walkSegRef = useRef<TangoWalkSegment>({
    active: false,
    startX: 0,
    startY: 0,
    targetX: 0,
    targetY: 0,
    startTime: 0,
    durationMs: 0,
    arcOffset: 0,
    nextIdleDoneTime: 0,
  });
  const lastScrollTargetYRef = useRef<number | null>(null);
  const isFrozenRef = useRef<boolean>(isFrozen);
  const chatOpenRef = useRef<boolean>(chatOpen);
  const tangoStateRef = useRef<TangoGuideState>(tangoState);
  const prefersReducedMotionRef = useRef<boolean>(prefersReducedMotion);
  const moodTimeoutRef = useRef<number | null>(null);
  const sleepTimerRef = useRef<number | null>(null);
  const lastNudgeTimeRef = useRef<number>(0);

  useEffect(() => {
    tangoStateRef.current = tangoState;
  }, [tangoState]);

  useEffect(() => {
    prefersReducedMotionRef.current = prefersReducedMotion;
  }, [prefersReducedMotion]);

  // Helper to set a temporary expressive mood and safely return to idle
  const triggerTransientMood = useCallback((mood: TangoGuideState, durationMs: number) => {
    if (moodTimeoutRef.current !== null) {
      window.clearTimeout(moodTimeoutRef.current);
      moodTimeoutRef.current = null;
    }
    setTangoState(mood);
    moodTimeoutRef.current = window.setTimeout(() => {
      moodTimeoutRef.current = null;
      setTangoState((curr) => (curr === mood ? 'idle' : curr));
    }, durationMs);
  }, []);

  // Reset the ~30-second inactivity sleep timer
  const resetSleepTimer = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (sleepTimerRef.current !== null) {
      window.clearTimeout(sleepTimerRef.current);
      sleepTimerRef.current = null;
    }
    if (chatOpenRef.current || isMinimized || !isPublicRoute) return;

    sleepTimerRef.current = window.setTimeout(() => {
      sleepTimerRef.current = null;
      if (!chatOpenRef.current && tangoStateRef.current !== 'thinking' && tangoStateRef.current !== 'speaking') {
        setTangoState('sleeping');
        setLookOffset({ x: 0, y: 0 });
        walkSegRef.current.active = false;
        setIsWalking(false);
      }
    }, INACTIVITY_SLEEP_MS);
  }, [isMinimized, isPublicRoute]);

  // Wake Tango gently on hover, touch, click, or chat open
  const wakeTangoIfAsleep = useCallback(
    (perkUp = true) => {
      resetSleepTimer();
      if (tangoStateRef.current === 'sleeping') {
        if (perkUp && !prefersReducedMotionRef.current) {
          triggerTransientMood('excited', 750);
        } else {
          setTangoState('idle');
        }
      }
    },
    [resetSleepTimer, triggerTransientMood]
  );

  // Route guard so Tango never stays mounted on any post-login / dashboard route
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const checkRoute = () => {
      setIsPublicRoute(isPublicPreLoginPathname(window.location.pathname));
    };
    checkRoute();
    window.addEventListener('popstate', checkRoute);
    return () => window.removeEventListener('popstate', checkRoute);
  }, []);

  useEffect(() => {
    isFrozenRef.current = isFrozen;
    try {
      sessionStorage.setItem(TANGO_STAY_STORAGE_KEY, isFrozen ? '1' : '0');
    } catch {
      // ignore
    }
  }, [isFrozen]);

  useEffect(() => {
    chatOpenRef.current = chatOpen;
    if (chatOpen) {
      setGreetingVisible(false);
      if (sleepTimerRef.current !== null) {
        window.clearTimeout(sleepTimerRef.current);
        sleepTimerRef.current = null;
      }
    } else {
      resetSleepTimer();
    }
  }, [chatOpen, resetSleepTimer]);

  useEffect(() => {
    try {
      sessionStorage.setItem(TANGO_DISMISS_STORAGE_KEY, isMinimized ? '1' : '0');
    } catch {
      // ignore
    }
  }, [isMinimized]);

  // Cleanup all timers on unmount
  useEffect(() => {
    return () => {
      if (moodTimeoutRef.current !== null) window.clearTimeout(moodTimeoutRef.current);
      if (sleepTimerRef.current !== null) window.clearTimeout(sleepTimerRef.current);
    };
  }, []);

  // ── 1. First-Visit Once-Per-Session Greeting Bubble & Wave ─────────────────
  const dismissGreetingForSession = useCallback(() => {
    setGreetingVisible(false);
    try {
      sessionStorage.setItem(TANGO_GREETED_STORAGE_KEY, '1');
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!enabled || !isPublicRoute || isMinimized || chatOpen || typeof window === 'undefined') {
      return;
    }

    let alreadyGreeted = false;
    try {
      alreadyGreeted = sessionStorage.getItem(TANGO_GREETED_STORAGE_KEY) === '1';
    } catch {
      alreadyGreeted = false;
    }
    if (alreadyGreeted) return;

    let hideTimer: number | null = null;
    const showTimer = window.setTimeout(() => {
      if (chatOpenRef.current) return;
      try {
        sessionStorage.setItem(TANGO_GREETED_STORAGE_KEY, '1');
      } catch {
        // ignore
      }
      setGreetingVisible(true);
      if (!prefersReducedMotionRef.current) {
        triggerTransientMood('greeting', 2600);
      }

      hideTimer = window.setTimeout(() => {
        setGreetingVisible(false);
      }, 6500);
    }, 900);

    return () => {
      window.clearTimeout(showTimer);
      if (hideTimer !== null) window.clearTimeout(hideTimer);
    };
  }, [enabled, isPublicRoute, isMinimized, chatOpen, triggerTransientMood]);

  // ── 2. 30-Second Inactivity Sleep Tracker ──────────────────────────────────
  useEffect(() => {
    if (!enabled || !isPublicRoute || isMinimized || typeof window === 'undefined') return;

    resetSleepTimer();

    const handleActivity = () => {
      if (tangoStateRef.current !== 'sleeping') {
        resetSleepTimer();
      }
    };

    window.addEventListener('pointerdown', handleActivity, { passive: true });
    window.addEventListener('keydown', handleActivity, { passive: true });
    window.addEventListener('scroll', handleActivity, { passive: true });

    return () => {
      window.removeEventListener('pointerdown', handleActivity);
      window.removeEventListener('keydown', handleActivity);
      window.removeEventListener('scroll', handleActivity);
    };
  }, [enabled, isPublicRoute, isMinimized, resetSleepTimer]);

  // ── 3. Cursor & Finger Tap Gaze Tracking When Nearby ───────────────────────
  useEffect(() => {
    if (!enabled || !isPublicRoute || isMinimized || prefersReducedMotion || typeof window === 'undefined') {
      setLookOffset({ x: 0, y: 0 });
      return;
    }

    let rafPending = false;
    let lastClientX = 0;
    let lastClientY = 0;

    const updateGaze = () => {
      rafPending = false;
      if (tangoStateRef.current === 'sleeping' || tangoStateRef.current === 'thinking') {
        return;
      }
      const size = avatarSizeRef.current;
      const centerX = posRef.current.x + size * 0.5;
      const centerY = posRef.current.y + size * 0.45;
      const dx = lastClientX - centerX;
      const dy = lastClientY - centerY;
      const dist = Math.hypot(dx, dy);
      const maxRadius = containerDimsRef.current.width < 640 ? 280 : 400;

      if (dist <= maxRadius && dist > 6) {
        const strength = Math.min(1, 1 - (dist / maxRadius) * 0.35);
        const nx = (dx / Math.max(48, dist)) * strength;
        const ny = (dy / Math.max(48, dist)) * strength;
        setLookOffset({
          x: Math.max(-1, Math.min(1, nx)),
          y: Math.max(-1, Math.min(1, ny)),
        });
      } else {
        setLookOffset((prev) => (prev.x === 0 && prev.y === 0 ? prev : { x: 0, y: 0 }));
      }
    };

    const onPointerEvent = (e: PointerEvent) => {
      lastClientX = e.clientX;
      lastClientY = e.clientY;
      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(updateGaze);
      }
    };

    window.addEventListener('pointermove', onPointerEvent, { passive: true });
    window.addEventListener('pointerdown', onPointerEvent, { passive: true });

    return () => {
      window.removeEventListener('pointermove', onPointerEvent);
      window.removeEventListener('pointerdown', onPointerEvent);
    };
  }, [enabled, isPublicRoute, isMinimized, prefersReducedMotion]);

  // ── 4. Subtle Non-Popup Bounce Nudge When Scrolling to Fees / Boards ───────
  useEffect(() => {
    if (
      !enabled ||
      !isPublicRoute ||
      isMinimized ||
      prefersReducedMotion ||
      typeof window === 'undefined' ||
      typeof IntersectionObserver === 'undefined'
    ) {
      return;
    }

    // Observe the Fees & Boards interactive section (#pricing-calculator)
    const targetEl = document.getElementById('pricing-calculator');
    if (!targetEl) return;

    let wasIntersecting = false;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const isNowIntersecting = entry.isIntersecting;
          if (isNowIntersecting && !wasIntersecting) {
            const now = Date.now();
            if (
              !chatOpenRef.current &&
              now - lastNudgeTimeRef.current > 15_000 &&
              tangoStateRef.current !== 'thinking' &&
              tangoStateRef.current !== 'speaking'
            ) {
              lastNudgeTimeRef.current = now;
              resetSleepTimer();
              // Pure subtle bounce nudge — strictly NO popup bubble
              triggerTransientMood('nudging', 1050);
            }
          }
          wasIntersecting = isNowIntersecting;
        }
      },
      { threshold: 0.22 }
    );

    observer.observe(targetEl);
    return () => observer.disconnect();
  }, [enabled, isPublicRoute, isMinimized, prefersReducedMotion, resetSleepTimer, triggerTransientMood]);

  // Position the once-per-session greeting bubble cleanly inside the viewport without overlapping mobile text
  const syncSpeechBubblePosition = useCallback(
    (catX: number, catY: number, size: number, cw: number, ch: number) => {
      const bubbleEl = bubbleRef.current;
      if (!bubbleEl) return;

      const isMob = cw < 640;
      const bubbleW = Math.min(Math.floor(cw * 0.72), isMob ? 214 : 236);
      const bubbleH = bubbleEl.offsetHeight || 64;

      bubbleEl.style.width = `${bubbleW}px`;
      bubbleEl.style.maxWidth = 'min(72vw, 236px)';
      bubbleEl.style.left = '';
      bubbleEl.style.right = '';
      bubbleEl.style.top = '';
      bubbleEl.style.bottom = '';

      const centeredOffset = Math.round((size - bubbleW) * 0.5);
      const minOffset = 8 - catX;
      const maxOffset = Math.max(minOffset, cw - bubbleW - 8 - catX);
      const safeLeft = Math.round(Math.max(minOffset, Math.min(maxOffset, centeredOffset)));
      bubbleEl.style.left = `${safeLeft}px`;

      const topSafe = 74;
      const canPlaceAbove = catY - (bubbleH + 14) >= topSafe;
      const canPlaceBelow = catY + size + 36 + bubbleH <= ch - 8;

      let absBubbleTop = 0;
      if (canPlaceAbove || !canPlaceBelow) {
        bubbleEl.style.bottom = `${Math.round(size + 12)}px`;
        absBubbleTop = catY - bubbleH - 12;
        setBubbleTailPlacement('above');
      } else {
        bubbleEl.style.top = `${Math.round(size + 34)}px`;
        absBubbleTop = catY + size + 34;
        setBubbleTailPlacement('below');
      }

      const catCenterRel = Math.round(size * 0.5 - safeLeft);
      const clampedTailLeft = Math.max(18, Math.min(bubbleW - 18, catCenterRel));
      setBubbleTailLeftPx(clampedTailLeft);

      if (cw < 768) {
        const absBubbleLeft = catX + safeLeft;
        const absBubbleRight = absBubbleLeft + bubbleW;
        const absBubbleBottom = absBubbleTop + bubbleH;
        let overlapsText = false;

        try {
          const textEls = document.querySelectorAll(
            '#hero-get-started-btn, #hero-signin-btn, h1, h2, table, summary, [role="tab"]'
          );
          for (let i = 0; i < textEls.length; i++) {
            const el = textEls[i];
            if (wrapperRef.current && wrapperRef.current.contains(el)) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 8 || r.height < 8 || r.bottom <= 0 || r.top >= ch) continue;
            const ox = Math.max(0, Math.min(absBubbleRight, r.right) - Math.max(absBubbleLeft, r.left));
            const oy = Math.max(0, Math.min(absBubbleBottom, r.bottom) - Math.max(absBubbleTop, r.top));
            if (ox * oy > 64) {
              overlapsText = true;
              break;
            }
          }
        } catch {
          // ignore
        }
        setBubbleOverlapsMobileText(overlapsText);
      } else {
        setBubbleOverlapsMobileText(false);
      }
    },
    []
  );

  // Observe preview container width, window resize, and orientation change
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleContainerResize = () => {
      const next = measurePreviewContainer();
      setContainerDims((prev) =>
        prev.width === next.width && prev.height === next.height ? prev : next
      );

      const newSize = getTangoSizeForContainerWidth(next.width);
      const isDesktopGutter = next.width >= 1024;
      const clampedX = isDesktopGutter
        ? Math.round(Math.max(8, Math.min(next.width - newSize - 8, posRef.current.x)))
        : Math.round(Math.max(8, next.width - newSize - 10));
      const clampedY = Math.round(
        Math.max(78, Math.min(next.height - newSize - 40, posRef.current.y))
      );
      posRef.current.x = clampedX;
      posRef.current.y = clampedY;

      if (wrapperRef.current) {
        wrapperRef.current.style.transform = `translate3d(${clampedX}px, ${clampedY}px, 0)`;
      }
      syncSpeechBubblePosition(clampedX, clampedY, newSize, next.width, next.height);
    };

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => handleContainerResize());
      const mainEl = wrapperRef.current?.parentElement || document.querySelector('main');
      if (mainEl) ro.observe(mainEl);
      if (document.documentElement) ro.observe(document.documentElement);
    }

    window.addEventListener('resize', handleContainerResize, { passive: true });
    window.addEventListener('orientationchange', handleContainerResize, { passive: true });
    window.visualViewport?.addEventListener('resize', handleContainerResize);

    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', handleContainerResize);
      window.removeEventListener('orientationchange', handleContainerResize);
      window.visualViewport?.removeEventListener('resize', handleContainerResize);
    };
  }, [measurePreviewContainer, syncSpeechBubblePosition]);

  useEffect(() => {
    if (!greetingVisible || chatOpen) return;
    syncSpeechBubblePosition(
      Math.round(posRef.current.x),
      Math.round(posRef.current.y),
      avatarSizeRef.current,
      containerDimsRef.current.width,
      containerDimsRef.current.height
    );
  }, [greetingVisible, chatOpen, avatarSize, containerDims, syncSpeechBubblePosition]);

  const getAvatarPixelSize = useCallback(() => avatarSizeRef.current, []);

  const getCurrentRoamSpeedPxPerSec = useCallback(() => {
    return containerDimsRef.current.width < 768
      ? ROAM_SPEED_MOBILE_PX_PER_SEC
      : ROAM_SPEED_PX_PER_SEC;
  }, []);

  // Safe non-blocking waypoint selection (keeps Tango in desktop gutters or mobile bottom-right edge)
  const pickSafeWaypoint = useCallback((preferSectionY?: number) => {
    if (typeof window === 'undefined') return { x: 24, y: 300 };
    const cw = containerDimsRef.current.width || window.innerWidth;
    const ch = containerDimsRef.current.height || window.innerHeight;
    const size = avatarSizeRef.current;
    const isDesktopWithGutters = cw >= 1024;

    const topSafe = 82;
    let bottomSafe = Math.max(topSafe + 24, ch - size - 44);

    try {
      document.querySelectorAll('.fixed.bottom-0, .sticky.bottom-0, [data-sticky-bottom]').forEach((bar) => {
        if (wrapperRef.current && wrapperRef.current.contains(bar)) return;
        const r = bar.getBoundingClientRect();
        if (r.height > 10 && r.top < ch && r.bottom >= ch - 20) {
          bottomSafe = Math.min(bottomSafe, Math.max(topSafe + 20, Math.round(r.top - size - 36)));
        }
      });
    } catch {
      // ignore
    }

    const rightDockX = Math.max(8, cw - size - 10);

    const noGoSelectors = [
      'header',
      'nav',
      '.sticky',
      '[data-roam-nogo]',
      'h1',
      'h2',
      'h3',
      'h4',
      'p',
      'table',
      'article',
      'input',
      'textarea',
      'select',
      'button',
      REGISTRATION_CTA_SELECTOR,
      '[role="tab"]',
      '#hero-get-started-btn',
      '#hero-signin-btn',
      '#landing-apk-download-btn',
      'footer',
    ].join(', ');

    const noGoRects: DOMRect[] = [];
    let contentLeftEdge = Math.round(cw * 0.12);
    let contentRightEdge = Math.round(cw * 0.88);

    try {
      const mainContainers = document.querySelectorAll('main .max-w-7xl, main .max-w-6xl, main .container');
      mainContainers.forEach((c) => {
        const r = c.getBoundingClientRect();
        if (r.width > 300 && r.width < cw - 40) {
          contentLeftEdge = Math.min(contentLeftEdge, Math.round(r.left));
          contentRightEdge = Math.max(contentRightEdge, Math.round(r.right));
        }
      });

      document.querySelectorAll(noGoSelectors).forEach((el) => {
        if (wrapperRef.current && wrapperRef.current.contains(el)) return;
        const r = el.getBoundingClientRect();
        if (r.width > 10 && r.height > 10 && r.bottom > 0 && r.top < ch) {
          noGoRects.push(r);
        }
      });
    } catch {
      // ignore
    }

    const rectOverlapArea = (
      a: { left: number; right: number; top: number; bottom: number },
      b: DOMRect
    ): number => {
      const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
      const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
      return ox * oy;
    };

    if (!isDesktopWithGutters) {
      // Mobile / Tablet: stay neatly along bottom-right edge without blocking hero CTAs
      const candidateYs: number[] = [bottomSafe];
      if (typeof preferSectionY === 'number') {
        candidateYs.push(Math.round(Math.max(topSafe + 120, Math.min(bottomSafe, preferSectionY))));
      }
      for (let i = 0; i < 6; i++) {
        candidateYs.push(
          Math.round(bottomSafe - Math.random() * Math.max(20, (bottomSafe - topSafe) * 0.35))
        );
      }

      let bestY = bottomSafe;
      let bestScore = Number.POSITIVE_INFINITY;

      for (const cy of candidateYs) {
        const clampedY = Math.round(Math.max(topSafe + 80, Math.min(bottomSafe, cy)));
        const footprint = {
          left: rightDockX + 2,
          right: rightDockX + size - 2,
          top: clampedY + 2,
          bottom: clampedY + size + 30,
        };
        let penalty = 0;
        for (const nr of noGoRects) {
          penalty += rectOverlapArea(footprint, nr);
        }
        if (penalty === 0) return { x: rightDockX, y: clampedY };
        if (penalty < bestScore) {
          bestScore = penalty;
          bestY = clampedY;
        }
      }
      return { x: rightDockX, y: bestY };
    }

    // Desktop: dock in left or right outer gutter
    const leftGutterMaxX = Math.max(12, contentLeftEdge - size - 10);
    const rightGutterMinX = Math.min(cw - size - 12, contentRightEdge + 10);

    let bestCandidate = { x: Math.max(12, cw - size - 18), y: bottomSafe };
    let bestScore = Number.POSITIVE_INFINITY;

    for (let attempt = 0; attempt < 20; attempt++) {
      const useRightGutter = attempt % 2 === 0 ? Math.random() > 0.2 : Math.random() <= 0.2;
      const candidateX = useRightGutter
        ? Math.round(rightGutterMinX + Math.random() * Math.max(4, cw - size - 14 - rightGutterMinX))
        : Math.round(14 + Math.random() * Math.max(4, leftGutterMaxX - 14));

      const candidateY =
        typeof preferSectionY === 'number' && attempt < 8
          ? Math.round(Math.max(topSafe, Math.min(bottomSafe, preferSectionY + (Math.random() - 0.5) * 70)))
          : Math.round(topSafe + Math.random() * Math.max(24, bottomSafe - topSafe));

      const catFootprint = {
        left: candidateX + 2,
        right: candidateX + size - 2,
        top: candidateY + 2,
        bottom: candidateY + size + 30,
      };

      let penalty = 0;
      for (const nr of noGoRects) {
        penalty += rectOverlapArea(catFootprint, nr);
      }

      if (penalty === 0) return { x: candidateX, y: candidateY };
      if (penalty < bestScore) {
        bestScore = penalty;
        bestCandidate = { x: candidateX, y: candidateY };
      }
    }

    return bestCandidate;
  }, []);

  const beginSlowWalkTo = useCallback(
    (targetX: number, targetY: number, customSpeedPxPerSec?: number) => {
      const now = performance.now();
      const startX = Math.round(posRef.current.x);
      const startY = Math.round(posRef.current.y);
      const cw = containerDimsRef.current.width || (typeof window !== 'undefined' ? window.innerWidth : 1280);
      const size = avatarSizeRef.current;

      const cleanTargetX = cw < 1024 ? Math.max(8, cw - size - 10) : Math.round(targetX);
      const cleanTargetY = Math.round(targetY);
      const distance = Math.hypot(cleanTargetX - startX, cleanTargetY - startY);

      if (distance < 3) {
        walkSegRef.current = {
          active: false,
          startX,
          startY,
          targetX: cleanTargetX,
          targetY: cleanTargetY,
          startTime: now,
          durationMs: 0,
          arcOffset: 0,
          nextIdleDoneTime: now + getRandomIdlePauseMs(),
        };
        return;
      }

      const speedPxPerSec = Math.max(5, customSpeedPxPerSec ?? getCurrentRoamSpeedPxPerSec());
      const durationMs = (distance / speedPxPerSec) * 1000;
      const arcOffset = cw < 1024 ? 0 : (Math.random() - 0.5) * Math.min(10, distance * 0.04);

      walkSegRef.current = {
        active: true,
        startX,
        startY,
        targetX: cleanTargetX,
        targetY: cleanTargetY,
        startTime: now,
        durationMs,
        arcOffset,
        nextIdleDoneTime: now + durationMs + getRandomIdlePauseMs(),
      };
    },
    [getCurrentRoamSpeedPxPerSec]
  );

  // Calm gutter-roaming loop (respects isFrozen, prefersReducedMotion, and sleeping state)
  useEffect(() => {
    if (!enabled || !isPublicRoute || isMinimized || typeof window === 'undefined') return;

    const initialDims = measurePreviewContainer();
    containerDimsRef.current = initialDims;
    const size = getTangoSizeForContainerWidth(initialDims.width);
    avatarSizeRef.current = size;

    // Default clean bottom-right landing spot (never blocks hero CTA buttons)
    const startX = Math.max(10, initialDims.width - size - (initialDims.width >= 1024 ? 22 : 12));
    const startY = Math.max(82, initialDims.height - size - 48);

    posRef.current = { x: startX, y: startY };
    const nowInit = performance.now();
    walkSegRef.current = {
      active: false,
      startX,
      startY,
      targetX: startX,
      targetY: startY,
      startTime: nowInit,
      durationMs: 0,
      arcOffset: 0,
      nextIdleDoneTime: nowInit + getRandomIdlePauseMs(),
    };

    if (wrapperRef.current) {
      wrapperRef.current.style.transform = `translate3d(${startX}px, ${startY}px, 0)`;
    }
    syncSpeechBubblePosition(startX, startY, size, initialDims.width, initialDims.height);

    const handleScroll = () => {
      const scrollRatio =
        window.scrollY / Math.max(1, document.documentElement.scrollHeight - window.innerHeight);

      if (
        !prefersReducedMotionRef.current &&
        !isFrozenRef.current &&
        !chatOpenRef.current &&
        tangoStateRef.current !== 'sleeping'
      ) {
        const curVh = containerDimsRef.current.height || window.innerHeight;
        const targetY = 86 + scrollRatio * Math.max(60, curVh - getAvatarPixelSize() - 134);
        if (
          lastScrollTargetYRef.current === null ||
          Math.abs(targetY - lastScrollTargetYRef.current) > 54
        ) {
          lastScrollTargetYRef.current = targetY;
          const nextWaypoint = pickSafeWaypoint(targetY);
          beginSlowWalkTo(nextWaypoint.x, nextWaypoint.y);
        }
      }
    };
    window.addEventListener('scroll', handleScroll, { passive: true });

    let rafId: number | null = null;
    let lastWalkState = false;

    const step = (now: number) => {
      rafId = requestAnimationFrame(step);

      const curSize = getAvatarPixelSize();
      const curVw = containerDimsRef.current.width || window.innerWidth;
      const curVh = containerDimsRef.current.height || window.innerHeight;

      if (
        prefersReducedMotionRef.current ||
        tangoStateRef.current === 'sleeping' ||
        (isFrozenRef.current && !chatOpenRef.current)
      ) {
        walkSegRef.current.active = false;
        if (lastWalkState) {
          lastWalkState = false;
          setIsWalking(false);
        }
        return;
      }

      // On desktop, park neatly beside the open chat card
      if (chatOpenRef.current && curVw >= 640) {
        const parkX = Math.max(12, curVw - 392 - curSize - 18);
        const parkY = Math.max(84, curVh - curSize - 48);
        const distToPark = Math.hypot(
          parkX - walkSegRef.current.targetX,
          parkY - walkSegRef.current.targetY
        );
        if (distToPark > 12) {
          beginSlowWalkTo(parkX, parkY, 44);
        }
      }

      const seg = walkSegRef.current;

      if (seg.active) {
        const rawProgress =
          seg.durationMs > 0 ? Math.min(1, Math.max(0, (now - seg.startTime) / seg.durationMs)) : 1;

        const eased = 0.5 - 0.5 * Math.cos(Math.PI * rawProgress);
        const dx = seg.targetX - seg.startX;
        const dy = seg.targetY - seg.startY;
        const dist = Math.max(1, Math.hypot(dx, dy));
        const perpX = -dy / dist;
        const perpY = dx / dist;
        const arc = Math.sin(Math.PI * rawProgress) * seg.arcOffset;

        const nextX = seg.startX + dx * eased + perpX * arc;
        const nextY = seg.startY + dy * eased + perpY * arc;

        const roundedX =
          curVw < 1024
            ? Math.max(8, curVw - curSize - 10)
            : Math.round(Math.max(8, Math.min(curVw - curSize - 8, nextX)));
        const roundedY = Math.round(Math.max(78, Math.min(curVh - curSize - 42, nextY)));
        posRef.current.x = roundedX;
        posRef.current.y = roundedY;

        if (wrapperRef.current) {
          wrapperRef.current.style.transform = `translate3d(${roundedX}px, ${roundedY}px, 0)`;
        }
        syncSpeechBubblePosition(roundedX, roundedY, curSize, curVw, curVh);

        if (!lastWalkState) {
          lastWalkState = true;
          setIsWalking(true);
        }

        if (rawProgress >= 1) {
          seg.active = false;
          seg.nextIdleDoneTime = now + getRandomIdlePauseMs();
          lastWalkState = false;
          setIsWalking(false);
        }
      } else {
        if (lastWalkState) {
          lastWalkState = false;
          setIsWalking(false);
        }
        if (!chatOpenRef.current && now >= seg.nextIdleDoneTime) {
          const nextSpot = pickSafeWaypoint();
          beginSlowWalkTo(nextSpot.x, nextSpot.y);
        }
      }
    };

    rafId = requestAnimationFrame(step);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', handleScroll);
    };
  }, [
    enabled,
    isPublicRoute,
    isMinimized,
    measurePreviewContainer,
    getAvatarPixelSize,
    pickSafeWaypoint,
    beginSlowWalkTo,
    syncSpeechBubblePosition,
  ]);

  useEffect(() => {
    if (chatOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth' });
    }
  }, [messages, chatOpen, isSending, prefersReducedMotion]);

  // Cleanup speech when closing public chat or turning speaker off — UNCHANGED
  useEffect(() => {
    if (!speakerEnabled || !chatOpen) {
      stopTangoVoice();
    }
  }, [speakerEnabled, chatOpen]);

  // Safe React markdown renderer for Tango chat bubbles (supports bold + internal policy links)
  const renderTangoInline = (lineText: string, keyPrefix: string, isUserBubble: boolean): React.ReactNode[] => {
    const cleaned = stripTangoStarsUnicode(lineText);
    const nodes: React.ReactNode[] = [];
    const inlineTokenRegex = /\[([^\]]+)\]\((\/[a-zA-Z0-9/_-]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    let partIdx = 0;

    while ((match = inlineTokenRegex.exec(cleaned)) !== null) {
      if (match.index > lastIndex) {
        const plainBefore = cleaned.slice(lastIndex, match.index).replace(/\*/g, '');
        if (plainBefore) {
          nodes.push(<React.Fragment key={`${keyPrefix}-t-${partIdx++}`}>{plainBefore}</React.Fragment>);
        }
      }

      const linkLabel = match[1];
      const linkHref = match[2];
      const boldContent = (match[3] ?? match[4] ?? '').replace(/\*/g, '');

      if (linkLabel && linkHref) {
        nodes.push(
          <Link
            key={`${keyPrefix}-a-${partIdx++}`}
            to={linkHref}
            onClick={() => setChatOpen(false)}
            className={
              isUserBubble
                ? 'font-extrabold underline underline-offset-2 text-white hover:opacity-85'
                : 'font-bold underline underline-offset-2 text-[#6D28D9] hover:text-[#5B21B6] transition-colors'
            }
          >
            {linkLabel}
          </Link>
        );
      } else if (boldContent) {
        nodes.push(
          <strong
            key={`${keyPrefix}-b-${partIdx++}`}
            className={isUserBubble ? 'font-extrabold text-white' : 'font-bold text-[#5B21B6]'}
          >
            {boldContent}
          </strong>
        );
      }
      lastIndex = match.index + match[0].length;
    }

    if (lastIndex < cleaned.length) {
      const remaining = cleaned.slice(lastIndex).replace(/\*/g, '');
      if (remaining) {
        nodes.push(<React.Fragment key={`${keyPrefix}-t-${partIdx++}`}>{remaining}</React.Fragment>);
      }
    }

    return nodes.length > 0 ? nodes : [cleaned.replace(/\*/g, '')];
  };

  const renderTangoMessageContent = (rawContent: string, isUserBubble: boolean): React.ReactNode => {
    const safeText = stripTangoStarsUnicode(rawContent || '');
    const lines = safeText.split(/\r?\n/);
    const blocks: React.ReactNode[] = [];
    let pendingBullets: string[] = [];

    const flushBullets = (keyIndex: number) => {
      if (pendingBullets.length === 0) return;
      blocks.push(
        <ul key={`ul-${keyIndex}`} className="list-disc pl-4 my-1.5 space-y-1 marker:text-[#7C3AED]">
          {pendingBullets.map((item, idx) => (
            <li key={`li-${keyIndex}-${idx}`} className="leading-relaxed">
              {renderTangoInline(item, `li-${keyIndex}-${idx}`, isUserBubble)}
            </li>
          ))}
        </ul>
      );
      pendingBullets = [];
    };

    lines.forEach((rawLine, lineIdx) => {
      const trimmedLine = rawLine.trim();
      const bulletMatch = /^(?:[•\-]|\*(?!\*))\s+(.*)$/.exec(trimmedLine);
      if (bulletMatch) {
        pendingBullets.push(bulletMatch[1]);
        return;
      }

      flushBullets(lineIdx);
      if (!trimmedLine) return;

      blocks.push(
        <p key={`p-${lineIdx}`} className={blocks.length > 0 ? 'mt-1.5 leading-relaxed' : 'leading-relaxed'}>
          {renderTangoInline(trimmedLine, `p-${lineIdx}`, isUserBubble)}
        </p>
      );
    });

    flushBullets(lines.length);
    return blocks.length > 0 ? blocks : renderTangoInline(safeText, 'fallback', isUserBubble);
  };

  // Core AI/API question handler — UNCHANGED endpoint, payload, history, fallback & voice logic
  const sendPublicGuideQuestion = async (questionText: string) => {
    const trimmed = truncateByCodePoints(stripTangoStarsUnicode(questionText.trim()), 500);
    if (!trimmed || isSending) return;

    const recentHistory = messages.slice(-6).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const userMsg: TangoChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setChipsExpandedOverride(false);
    setIsSending(true);
    setTangoState('thinking');

    try {
      const res = await fetch('/api/public-guide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          history: recentHistory,
        }),
      });

      const data = (await res.json()) as { reply?: string };
      const replyText = stripTangoStarsUnicode(
        data?.reply?.trim() || getPublicGuideLocalAnswer(trimmed)
      );

      const botMsg: TangoChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: replyText,
      };
      setMessages((prev) => [...prev, botMsg]);

      if (speakerEnabled) {
        speakTangoVoice(
          replyText,
          () => setTangoState('speaking'),
          () => triggerTransientMood('happy', 1500)
        );
      } else {
        triggerTransientMood('happy', 1900);
      }
    } catch {
      const fallbackReply = stripTangoStarsUnicode(getPublicGuideLocalAnswer(trimmed));
      const botMsg: TangoChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: fallbackReply,
      };
      setMessages((prev) => [...prev, botMsg]);
      triggerTransientMood('happy', 1500);
    } finally {
      setIsSending(false);
    }
  };

  const handleOpenChatWithPrompt = (topicPrompt?: string) => {
    dismissGreetingForSession();
    setChatOpen(true);
    if (!prefersReducedMotion) {
      triggerTransientMood('excited', 1100);
    } else {
      setTangoState('idle');
    }
    if (topicPrompt) {
      sendPublicGuideQuestion(topicPrompt);
    }
  };

  const handleToggleChatFromCat = () => {
    dismissGreetingForSession();
    setChatOpen((prev) => {
      const next = !prev;
      if (next && !prefersReducedMotion) {
        triggerTransientMood('excited', 1100);
      } else if (!next) {
        setTangoState('idle');
      }
      return next;
    });
  };

  // Waypoints alone cannot keep a moving mascot/controls/restore pill away from
  // buttons while scrolling. Use actual rendered bounds, including the greeting.
  // Visibility (not display) retains geometry and removes hidden controls from hit
  // testing and keyboard navigation; the mascot resumes as soon as space returns.
  useEffect(()=>{
    if(!enabled||!isPublicRoute||typeof window==='undefined')return;
    let frame=0;
    const check=()=>{
      const overlay=wrapperRef.current||document.querySelector<HTMLElement>('[data-testid="roaming-tango-restore-btn"]');
      if(!overlay)return;
      if(window.innerWidth>=1024 || chatOpen){overlay.style.visibility='';return;}
      const overlayRects=[overlay.getBoundingClientRect(),...Array.from(overlay.querySelectorAll('button,[role="button"],.tango-controls-bar')).map(el=>el.getBoundingClientRect())];
      const blocked=Array.from(document.querySelectorAll(REGISTRATION_CTA_SELECTOR)).some(el=>{
        if(overlay.contains(el))return false;
        const bounds=el.getBoundingClientRect();
        return bounds.right>bounds.left && bounds.bottom>bounds.top && bounds.bottom>0 && bounds.top<window.innerHeight &&
          overlayRects.some(rect=>overlapsRegistration(rect,bounds));
      });
      overlay.style.visibility=blocked?'hidden':'';
    };
    const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(check);};
    check();
    // Scroll/resize check immediately; interval also covers animated movement,
    // layout shifts and fixed CTA bars without polling any backend.
    window.addEventListener('scroll',schedule,{passive:true});
    window.addEventListener('resize',schedule);
    const timer=window.setInterval(check,100);
    return()=>{cancelAnimationFrame(frame);window.clearInterval(timer);window.removeEventListener('scroll',schedule);window.removeEventListener('resize',schedule);};
  },[enabled,isPublicRoute,isMinimized,chatOpen,greetingVisible]);

  if (!enabled || !isPublicRoute) return null;

  const isMobileSize = avatarSize === TANGO_SIZE_MOBILE;
  const activeMood: TangoGuideState =
    tangoState === 'idle' && isWalking && !prefersReducedMotion ? 'walking' : tangoState;

  // Minimized restore pill (clean light violet badge)
  if (isMinimized) {
    return (
      <button
        type="button"
        data-testid="roaming-tango-restore-btn"
        onClick={() => setIsMinimized(false)}
        style={{
          bottom: 'max(14px, env(safe-area-inset-bottom))',
        }}
        className="tango-restore-btn fixed right-3.5 z-40 flex items-center gap-2 pl-2 pr-3.5 py-1.5 rounded-full bg-white/95 hover:bg-[#F7F5FF] text-[#1E1B2E] border border-[#DDD6FE] shadow-[0_10px_26px_rgba(124,58,237,0.16)] backdrop-blur-md transition-all duration-200 hover:-translate-y-0.5 cursor-pointer"
        title="Bring back Tango the Academy Guide"
        aria-label="Bring back Tango the Academy Guide"
      >
        <span className="relative flex items-center justify-center w-6 h-6 rounded-full bg-[#EDE9FE] border border-[#C4B5FD] shrink-0 overflow-hidden">
          <TangoMascotSvg mood="idle" size={22} uid="restore-tango" variant="portrait" reducedMotion={prefersReducedMotion} />
        </span>
        <span className="text-[11px] font-bold tracking-tight text-[#1E1B2E] whitespace-nowrap">
          Ask Tango
        </span>
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
      </button>
    );
  }

  const showGreetingNow = greetingVisible && !chatOpen && !bubbleOverlapsMobileText;

  return (
    <>
      {/* ── Lightweight Floating Tango Mascot Layer (Hidden under mobile bottom sheet when open to keep view clean) ── */}
      <div
        ref={wrapperRef}
        data-testid="roaming-tango-guide-wrapper"
        style={{
          width: `${avatarSize}px`,
          height: `${avatarSize}px`,
        }}
        className={`tango-roaming-wrapper fixed top-0 left-0 z-40 pointer-events-none select-none bg-transparent border-0 shadow-none transition-opacity duration-200 ${
          chatOpen && isMobileSize ? 'opacity-0 pointer-events-none' : 'opacity-100'
        }`}
      >
        {/* Once-Per-Session First-Visit Greeting Speech Bubble */}
        {showGreetingNow && (
          <div
            ref={bubbleRef}
            id="tango-greeting-bubble"
            data-testid="roaming-tango-speech-bubble"
            onClick={() => handleOpenChatWithPrompt(FIRST_GREETING_PROMPT)}
            role="button"
            tabIndex={0}
            aria-label="Tango greeting — tap to ask about choosing your board"
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleOpenChatWithPrompt(FIRST_GREETING_PROMPT);
              }
            }}
            style={{
              maxWidth: 'min(72vw, 236px)',
            }}
            className="tango-speech-bubble tango-msg-enter pointer-events-auto absolute rounded-2xl px-3 py-2.5 cursor-pointer transition-transform duration-200 hover:-translate-y-0.5"
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <div className="flex items-center gap-1.5">
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#7C3AED] text-white text-[10px] font-extrabold tracking-tight leading-none shrink-0">
                  Tango
                </span>
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  dismissGreetingForSession();
                }}
                aria-label="Dismiss Tango greeting"
                className="w-5 h-5 rounded-full flex items-center justify-center text-[#64748B] hover:text-[#1E1B2E] hover:bg-[#EDE9FE] transition-colors cursor-pointer"
              >
                <X size={11} />
              </button>
            </div>
            <p className="text-[12px] sm:text-[12.5px] leading-[1.38] font-medium text-[#1E1B2E]">
              {FIRST_GREETING_TEXT}
            </p>
            <span className="block mt-1 text-[10px] font-semibold text-[#7C3AED]">
              Tap to chat
            </span>

            {/* Crisp Light Violet Speech Tail */}
            <span
              aria-hidden="true"
              style={{ left: `${bubbleTailLeftPx}px` }}
              className={`pointer-events-none absolute -translate-x-1/2 w-2.5 h-2.5 rotate-45 bg-[#F5F3FF] border-[#DDD6FE] ${
                bubbleTailPlacement === 'above'
                  ? '-bottom-[6px] border-r border-b'
                  : '-top-[6px] border-l border-t'
              }`}
            />
          </div>
        )}

        {/* Lightweight Animated SVG Tango Mascot Trigger */}
        <div
          data-testid="roaming-tango-avatar-trigger"
          onClick={handleToggleChatFromCat}
          onPointerEnter={() => wakeTangoIfAsleep(true)}
          onTouchStart={() => wakeTangoIfAsleep(true)}
          role="button"
          tabIndex={0}
          aria-label={
            activeMood === 'sleeping'
              ? 'Wake Tango to ask about SHS Virtual Academy'
              : 'Tap Tango to ask about SHS Virtual Academy'
          }
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleToggleChatFromCat();
            }
          }}
          style={{
            width: `${avatarSize}px`,
            height: `${avatarSize}px`,
          }}
          className="tango-avatar-trigger group pointer-events-auto relative flex items-center justify-center bg-transparent border-0 shadow-none cursor-pointer transition-transform duration-200 hover:scale-[1.04] active:scale-[0.96]"
          title={
            activeMood === 'sleeping'
              ? 'Tango is napping — tap or hover to wake!'
              : 'Tap Tango to ask about SHS Virtual Academy!'
          }
        >
          {/* Subtle violet ambient halo on hover */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-2 rounded-full bg-[#7C3AED]/0 group-hover:bg-[#7C3AED]/10 blur-md transition-colors duration-300"
          />
          <TangoMascotSvg
            mood={activeMood}
            size={avatarSize}
            uid="floating-tango"
            lookOffset={lookOffset}
            variant="full"
            reducedMotion={prefersReducedMotion}
          />
        </div>

        {/* Neat Light Violet Pill Controls Under Tango ("Stay here" / "Roam" + Minimize) */}
        <div
          style={{ top: `${avatarSize + 3}px` }}
          className="tango-controls-bar pointer-events-auto absolute left-1/2 -translate-x-1/2 flex items-center justify-center gap-1 whitespace-nowrap"
        >
          <button
            type="button"
            data-testid="roaming-tango-stay-btn"
            onClick={(e) => {
              e.stopPropagation();
              wakeTangoIfAsleep(false);
              setIsFrozen((f) => !f);
            }}
            style={{ height: isMobileSize ? '24px' : '26px' }}
            className={`tango-roam-btn inline-flex items-center gap-1 px-2.5 rounded-full text-[10px] font-bold border shadow-[0_6px_16px_rgba(124,58,237,0.14)] backdrop-blur-md transition-all cursor-pointer whitespace-nowrap ${
              isFrozen
                ? 'bg-[#7C3AED] text-white border-[#7C3AED] hover:bg-[#6D28D9]'
                : 'bg-white/95 hover:bg-[#F7F5FF] text-[#1E1B2E] border-[#DDD6FE]'
            }`}
            title={isFrozen ? 'Let Tango roam slowly' : 'Freeze Tango in this spot'}
            aria-label={isFrozen ? 'Let Tango roam slowly' : 'Keep Tango staying here'}
          >
            {isFrozen ? (
              <>
                <PinOff size={isMobileSize ? 9 : 10} className="text-white shrink-0" />
                <span>Roam</span>
              </>
            ) : (
              <>
                <Pin size={isMobileSize ? 9 : 10} className="text-[#7C3AED] shrink-0" />
                <span>Stay here</span>
              </>
            )}
          </button>

          <button
            type="button"
            data-testid="roaming-tango-minimize-btn"
            onClick={(e) => {
              e.stopPropagation();
              setChatOpen(false);
              setIsMinimized(true);
            }}
            style={{
              width: isMobileSize ? '24px' : '26px',
              height: isMobileSize ? '24px' : '26px',
            }}
            className="tango-minimize-btn inline-flex items-center justify-center rounded-full bg-white/95 hover:bg-[#F7F5FF] text-[#64748B] hover:text-[#1E1B2E] border border-[#DDD6FE] shadow-[0_6px_16px_rgba(124,58,237,0.14)] backdrop-blur-md transition-colors cursor-pointer shrink-0"
            title="Minimize Tango guide"
            aria-label="Minimize Tango guide"
          >
            <Minimize2 size={isMobileSize ? 9 : 10} />
          </button>
        </div>
      </div>

      {/* ── Light Violet Glass Chat Window (Desktop Card / Mobile Bottom Sheet) ── */}
      {chatOpen && (
        <div
          id="tango-chat-panel"
          ref={chatPanelRef}
          data-roam-nogo="true"
          data-testid="roaming-tango-chat-panel"
          role="dialog"
          aria-label="Tango Academy Guide Chat"
          className="tango-chat-panel tango-sheet-enter fixed inset-x-0 bottom-0 sm:inset-x-auto sm:right-5 sm:bottom-5 z-50 w-full sm:w-[392px] max-h-[68dvh] sm:max-h-[560px] rounded-t-[26px] rounded-b-none sm:rounded-[24px] flex flex-col overflow-hidden text-[#1E1B2E]"
        >
          {/* Mobile Bottom-Sheet Subtle Grab Handle */}
          <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0" aria-hidden="true">
            <span className="w-10 h-1 rounded-full bg-[#DDD6FE]" />
          </div>

          {/* Header: Larger Avatar + Live Dot, Name, Academy Guide Badge, Tidy Mute & Close */}
          <div className="tango-chat-header px-4 pt-2.5 pb-3 sm:py-3.5 bg-white/90 border-b border-[#E4DDF8] flex items-center justify-between gap-2.5 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative shrink-0">
                <div className="w-11 h-11 rounded-full bg-gradient-to-br from-[#F5F3FF] to-[#EDE9FE] border-2 border-[#C4B5FD] shadow-[0_0_14px_rgba(124,58,237,0.16)] flex items-center justify-center overflow-hidden">
                  <TangoMascotSvg
                    mood={activeMood}
                    size={38}
                    uid="chat-hdr-tango"
                    variant="portrait"
                    reducedMotion={prefersReducedMotion}
                  />
                </div>
                <span
                  aria-label="Online"
                  className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white shadow-[0_0_6px_rgba(16,185,129,0.5)]"
                />
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm sm:text-[15px] font-extrabold tracking-tight text-[#1E1B2E] truncate">
                    Tango
                  </h3>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#EDE9FE] text-[#6D28D9] border border-[#DDD6FE] text-[10px] font-bold tracking-wide leading-none">
                    Academy Guide
                  </span>
                </div>
                <p className="text-[11px] text-[#64748B] truncate mt-0.5">
                  SHS Virtual Academy · Scholario Official
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* Speaker Toggle (OFF by default, no autoplay) — UNCHANGED logic */}
              <button
                type="button"
                data-testid="roaming-tango-speaker-toggle"
                onClick={() => setSpeakerEnabled((s) => !s)}
                className={`w-8 h-8 rounded-full border flex items-center justify-center transition-all duration-150 active:scale-90 cursor-pointer ${
                  speakerEnabled
                    ? 'bg-[#7C3AED] border-[#7C3AED] text-white shadow-[0_0_12px_rgba(124,58,237,0.3)]'
                    : 'bg-[#F7F5FF] hover:bg-[#EDE9FE] border-[#E4DDF8] text-[#4C1D95]'
                }`}
                title={
                  speakerEnabled
                    ? 'Tango voice replies ON (Tap to mute)'
                    : 'Tango voice replies OFF (Tap to enable)'
                }
                aria-label={
                  speakerEnabled ? 'Mute Tango voice replies' : 'Enable Tango voice replies'
                }
              >
                {speakerEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
              </button>

              <button
                type="button"
                data-testid="roaming-tango-chat-close"
                onClick={() => setChatOpen(false)}
                className="w-8 h-8 rounded-full bg-[#F7F5FF] hover:bg-[#EDE9FE] text-[#4C1D95] border border-[#E4DDF8] flex items-center justify-center transition-all duration-150 active:scale-90 cursor-pointer"
                title="Close Tango chat"
                aria-label="Close Tango chat"
              >
                <X size={15} />
              </button>
            </div>
          </div>

          {/* Quick-Question Chips: Horizontally Scrollable Pills with Icons; Collapse after 1st Question */}
          {showQuickChips ? (
            <div className="tango-chat-chips px-3.5 py-2.5 bg-[#F7F5FF] border-b border-[#E4DDF8] flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
              {PUBLIC_GUIDE_QUICK_CHIPS.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  data-testid={`tango-guide-chip-${chip.id}`}
                  onClick={() => sendPublicGuideQuestion(chip.prompt)}
                  disabled={isSending}
                  className="inline-flex items-center gap-1.5 shrink-0 px-3 py-1.5 rounded-full bg-white hover:bg-[#EDE9FE] border border-[#DDD6FE] hover:border-[#7C3AED]/60 text-[11.5px] font-semibold text-[#1E1B2E] hover:text-[#5B21B6] transition-all duration-150 active:scale-95 disabled:opacity-50 cursor-pointer shadow-2xs"
                >
                  {renderQuickChipIcon(chip.id)}
                  <span className="whitespace-nowrap">{chip.label}</span>
                </button>
              ))}
              {hasAskedFirstQuestion && (
                <button
                  type="button"
                  onClick={() => setChipsExpandedOverride(false)}
                  aria-label="Hide quick topics"
                  className="inline-flex items-center gap-0.5 shrink-0 px-2 py-1.5 rounded-full text-[10px] font-semibold text-[#64748B] hover:text-[#1E1B2E] transition-colors cursor-pointer"
                >
                  <ChevronUp size={12} />
                </button>
              )}
            </div>
          ) : (
            <div className="px-3.5 py-1 bg-[#F7F5FF] border-b border-[#E4DDF8] flex items-center justify-end shrink-0">
              <button
                type="button"
                onClick={() => setChipsExpandedOverride(true)}
                className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-[#6D28D9] hover:text-[#5B21B6] transition-colors cursor-pointer"
              >
                <span>Quick questions</span>
                <ChevronDown size={11} />
              </button>
            </div>
          )}

          {/* Messages Stream */}
          <div className="tango-chat-messages flex-1 overflow-y-auto px-3.5 py-3.5 space-y-3 text-[12.5px] sm:text-[13px] bg-[#FAF9FF]/60">
            {messages.map((m) => {
              const isUser = m.role === 'user';
              return (
                <div
                  key={m.id}
                  className={`tango-msg-enter flex items-end gap-2 ${
                    isUser ? 'justify-end' : 'justify-start'
                  }`}
                >
                  {!isUser && (
                    <div className="w-7 h-7 rounded-full bg-[#EDE9FE] border border-[#C4B5FD] flex items-center justify-center shrink-0 overflow-hidden mb-0.5">
                      <TangoMascotSvg
                        mood="idle"
                        size={24}
                        uid={`msg-tango-${m.id}`}
                        variant="portrait"
                        reducedMotion={prefersReducedMotion}
                      />
                    </div>
                  )}

                  <div
                    className={`max-w-[82%] rounded-[18px] px-3.5 py-2.5 leading-relaxed ${
                      isUser
                        ? 'bg-gradient-to-br from-[#7C3AED] to-[#6D28D9] text-white font-semibold rounded-br-[6px] shadow-[0_6px_16px_rgba(124,58,237,0.22)]'
                        : 'bg-white text-[#1E1B2E] border border-[#E4DDF8] rounded-bl-[6px] shadow-[0_2px_10px_rgba(124,58,237,0.06)]'
                    }`}
                  >
                    {renderTangoMessageContent(m.content, isUser)}
                  </div>
                </div>
              );
            })}

            {/* Cute 3-Paw Typing Indicator While AI Replies */}
            {isSending && (
              <div className="tango-msg-enter flex items-end gap-2 justify-start">
                <div className="w-7 h-7 rounded-full bg-[#EDE9FE] border border-[#C4B5FD] flex items-center justify-center shrink-0 overflow-hidden mb-0.5">
                  <TangoMascotSvg
                    mood="thinking"
                    size={24}
                    uid="typing-tango"
                    variant="portrait"
                    reducedMotion={prefersReducedMotion}
                  />
                </div>
                <div className="rounded-[18px] rounded-bl-[6px] px-3.5 py-2.5 bg-white border border-[#E4DDF8] text-[#4C1D95] text-[11.5px] flex items-center gap-2.5 shadow-[0_2px_10px_rgba(124,58,237,0.06)]">
                  <span className="inline-flex items-center gap-1" aria-label="Tango is typing">
                    <TypingPawDot className="tango-paw-dot-1" />
                    <TypingPawDot className="tango-paw-dot-2" />
                    <TypingPawDot className="tango-paw-dot-3" />
                  </span>
                  <span className="text-[#64748B] font-medium">Tango is checking...</span>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Input Bar & Compact Footer CTA with Safe-Area Padding */}
          <div
            style={{
              paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
            }}
            className="tango-chat-footer px-3.5 pt-2.5 bg-white border-t border-[#E4DDF8] space-y-2 shrink-0"
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!input.trim() || isSending) return;
                setSendPulse(true);
                window.setTimeout(() => setSendPulse(false), 180);
                sendPublicGuideQuestion(input);
              }}
              className="flex items-center gap-1.5 rounded-full bg-[#F7F5FF] border border-[#DDD6FE] focus-within:border-[#7C3AED] focus-within:ring-2 focus-within:ring-[#7C3AED]/15 pl-3.5 pr-1.5 py-1 transition-all"
            >
              <input
                id="tango-chat-input"
                type="text"
                data-testid="tango-guide-input"
                value={input}
                onChange={(e) => setInput(truncateByCodePoints(e.target.value, 500))}
                maxLength={500}
                placeholder="Ask about boards, fees, live classes..."
                aria-label="Ask Tango a question about SHS Virtual Academy"
                className="flex-1 bg-transparent border-0 text-[12.5px] text-[#1E1B2E] placeholder:text-[#64748B] focus:outline-none py-1.5 min-w-0"
              />
              <button
                type="submit"
                data-testid="tango-guide-send-btn"
                disabled={!input.trim() || isSending}
                className={`w-8 h-8 rounded-full bg-gradient-to-br from-[#7C3AED] to-[#6D28D9] hover:from-[#6D28D9] hover:to-[#5B21B6] text-white flex items-center justify-center disabled:opacity-35 transition-all duration-150 cursor-pointer shrink-0 shadow-[0_4px_12px_rgba(124,58,237,0.28)] active:scale-90 ${
                  sendPulse ? 'scale-90' : 'scale-100'
                }`}
                title="Send question to Tango"
                aria-label="Send question to Tango"
              >
                <Send size={13} className="translate-x-[0.5px]" />
              </button>
            </form>

            {onNavigate && (
              <div className="flex items-center justify-between pt-0.5 px-1 text-[11px]">
                <span className="text-[#64748B]">
                  Ready to join SHS Virtual Academy?
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setChatOpen(false);
                    onNavigate('login');
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#EDE9FE] hover:bg-[#DDD6FE] border border-[#DDD6FE] font-bold text-[#6D28D9] transition-colors cursor-pointer"
                >
                  <span>Get Started / Sign In</span>
                  <ArrowRight size={11} />
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};

export const RoamingTangoGuide = PublicTangoGuide;
export const RoamingCatGuide = PublicTangoGuide;

export default PublicTangoGuide;
