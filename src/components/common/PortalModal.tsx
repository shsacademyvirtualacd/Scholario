import { motionState, useAnimatedPresence } from './PortalMotion';
import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useModalScrollLock } from '../../hooks/useModalScrollLock';

// Stack of active modal IDs so Escape closes only the topmost open modal.
const modalEscapeStack: symbol[] = [];

export function useEscapeToClose(
  open: boolean,
  onClose: () => void,
  disabled = false
) {
  const tokenRef = useRef<symbol | null>(null);
  const onCloseRef = useRef(onClose);
  const disabledRef = useRef(disabled);

  onCloseRef.current = onClose;
  disabledRef.current = disabled;

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const token = Symbol('modal');
    tokenRef.current = token;
    modalEscapeStack.push(token);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (modalEscapeStack[modalEscapeStack.length - 1] !== token) return;
      if (disabledRef.current) return;
      e.stopPropagation();
      onCloseRef.current();
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      const idx = modalEscapeStack.lastIndexOf(token);
      if (idx !== -1) modalEscapeStack.splice(idx, 1);
      tokenRef.current = null;
    };
  }, [open]);
}

export interface PortalModalProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  headerActions?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  maxWidthClass?: string;
  zIndexClass?: string;
  disableBackdropClose?: boolean;
  disableEscapeClose?: boolean;
  hideCloseButton?: boolean;
  bodyClassName?: string;
  panelClassName?: string;
  headerClassName?: string;
  footerClassName?: string;
  ariaLabel?: string;
  /** Render custom panel contents without default header/body/footer chrome */
  raw?: boolean;
}

export const PortalModal: React.FC<PortalModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  headerActions,
  footer,
  children,
  maxWidthClass = 'sm:max-w-lg',
  zIndexClass = 'z-[1000]',
  disableBackdropClose = false,
  disableEscapeClose = false,
  hideCloseButton = false,
  bodyClassName = 'p-4 sm:p-5',
  panelClassName = '',
  headerClassName = '',
  footerClassName = '',
  ariaLabel,
  raw = false,
}) => {
  const titleId = useId();

  const present = useAnimatedPresence(open);
  useModalScrollLock(open);
  useEscapeToClose(open, onClose, disableEscapeClose);

  if (!present || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`fixed inset-0 ${zIndexClass} bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4`}
      role="dialog"
      data-portal-motion="overlay" data-motion-state={motionState(open)}
      aria-hidden={!open} inert={!open}
      aria-modal="true"
      aria-labelledby={title ? titleId : undefined}
      aria-label={!title ? ariaLabel : undefined}
      onClick={(e) => {
        if (e.target === e.currentTarget && !disableBackdropClose) {
          onClose();
        }
      }}
    >
      {raw ? (
        children
      ) : (
        <div
          data-motion-panel="dialog"
          className={`bg-white w-full ${maxWidthClass} max-h-[90dvh] rounded-t-2xl sm:rounded-2xl border border-violet-200 shadow-2xl flex flex-col overflow-hidden ${panelClassName}`}
          onClick={(e) => e.stopPropagation()}
        >
          {(title || !hideCloseButton || headerActions) && (
            <div
              className={`shrink-0 sticky top-0 z-10 flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 bg-white border-b border-violet-100 ${headerClassName}`}
            >
              <div className="min-w-0 flex-1">
                {title && (
                  <h3
                    id={titleId}
                    className="text-base sm:text-lg font-bold text-slate-900 leading-tight break-words"
                  >
                    {title}
                  </h3>
                )}
                {subtitle && (
                  <p className="text-xs text-slate-600 mt-0.5 break-words">{subtitle}</p>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {headerActions}
                {!hideCloseButton && (
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close"
                    className="min-h-[44px] min-w-[44px] rounded-xl hover:bg-violet-50 text-slate-500 hover:text-slate-800 inline-flex items-center justify-center transition cursor-pointer"
                  >
                    <span className="px-2 text-xs font-semibold whitespace-nowrap">Close</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${bodyClassName}`}>
            {children}
          </div>

          {footer && (
            <div
              className={`shrink-0 sticky bottom-0 z-10 px-4 sm:px-5 py-3 bg-white border-t border-violet-100 ${footerClassName}`}
            >
              {footer}
            </div>
          )}
        </div>
      )}
    </div>,
    document.body
  );
};

export default PortalModal;
