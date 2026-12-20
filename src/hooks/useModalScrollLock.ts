import { useEffect } from 'react';

let activeLockCount = 0;
let savedState: {
  windowY: number;
  mainY: number;
  mainEl: HTMLElement | null;
  bodyOverflow: string;
  htmlOverflow: string;
  mainOverflow: string;
} | null = null;

/**
 * Reference-counted scroll-locking hook for overlays, modals, and drawers.
 * Safe when multiple modals stack (e.g. ConfirmModal over TestSetupModal).
 */
export function useModalScrollLock(isOpen: boolean) {
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;

    if (activeLockCount === 0) {
      const currentWindowY =
        window.pageYOffset || document.documentElement.scrollTop || document.body.scrollTop || 0;
      const currentMainEl = document.querySelector('main.overflow-y-auto') as HTMLElement | null;
      const currentMainY = currentMainEl ? currentMainEl.scrollTop : 0;

      savedState = {
        windowY: currentWindowY,
        mainY: currentMainY,
        mainEl: currentMainEl,
        bodyOverflow: document.body.style.overflow,
        htmlOverflow: document.documentElement.style.overflow,
        mainOverflow: currentMainEl ? currentMainEl.style.overflowY : '',
      };

      document.body.style.overflow = 'hidden';
      document.documentElement.style.overflow = 'hidden';

      if (currentMainEl) {
        currentMainEl.style.overflowY = 'hidden';
        currentMainEl.scrollTop = currentMainY;
      }

      if ((window.pageYOffset || document.documentElement.scrollTop) !== currentWindowY) {
        window.scrollTo(0, currentWindowY);
      }
    }

    activeLockCount += 1;

    return () => {
      activeLockCount = Math.max(0, activeLockCount - 1);
      if (activeLockCount === 0 && savedState) {
        const prev = savedState;
        savedState = null;

        document.body.style.overflow = prev.bodyOverflow;
        document.documentElement.style.overflow = prev.htmlOverflow;

        if (prev.mainEl) {
          prev.mainEl.style.overflowY = prev.mainOverflow;
        }

        const restoreScroll = () => {
          window.scrollTo({
            top: prev.windowY,
            left: 0,
            behavior: 'instant' as ScrollBehavior,
          });

          if (prev.mainEl) {
            prev.mainEl.scrollTop = prev.mainY;
          }
        };

        restoreScroll();
        requestAnimationFrame(restoreScroll);
        setTimeout(restoreScroll, 20);
      }
    };
  }, [isOpen]);
}

export default useModalScrollLock;
