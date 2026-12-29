import { motionState, useAnimatedPresence } from './PortalMotion';
import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { useModalScrollLock } from '../../hooks/useModalScrollLock';
import { useEscapeToClose } from './PortalModal';

export interface ConfirmModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  autoCloseOnConfirm?: boolean;
  children?: React.ReactNode;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  autoCloseOnConfirm = true,
  children,
}) => {
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  const present = useAnimatedPresence(open);
  useModalScrollLock(open);
  useEscapeToClose(open, onClose, isPending);

  useEffect(() => {
    if (open) {
      setError(null);
      const timer = setTimeout(() => {
        confirmBtnRef.current?.focus({ preventScroll: true });
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [open]);

  if (!present || typeof document === 'undefined') return null;

  const handleConfirm = async () => {
    setIsPending(true);
    setError(null);
    try {
      await onConfirm();
      if (autoCloseOnConfirm) {
        onClose();
      }
    } catch (err: any) {
      console.error('Confirmation action failed:', err);
      setError(err?.message || 'Operation failed. Please try again.');
    } finally {
      setIsPending(false);
    }
  };

  return createPortal(
    <div
      id="confirm-modal-backdrop"
      data-portal-motion="overlay" data-motion-state={motionState(open)}
      aria-hidden={!open} inert={!open}
      className="fixed inset-0 z-[1100] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isPending) {
          onClose();
        }
      }}
    >
      <div
        data-motion-panel="dialog"
        id="confirm-modal-container"
        className="relative bg-white dark:bg-neutral-900 w-full max-w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-neutral-800 animate-in zoom-in-95 duration-150 max-h-[90dvh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 flex items-start justify-between gap-3 px-4 sm:px-6 pt-4 sm:pt-5 pb-2">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            {danger ? (
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800 flex items-center justify-center shrink-0">
                <AlertTriangle size={18} />
              </div>
            ) : (
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-slate-100 dark:bg-neutral-800 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-neutral-700 flex items-center justify-center shrink-0">
                <AlertTriangle size={18} />
              </div>
            )}
            <h3
              id="confirm-modal-title"
              className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-slate-100 break-words pt-1.5"
            >
              {title}
            </h3>
          </div>
          <button
            id="confirm-modal-close-btn"
            onClick={onClose}
            disabled={isPending}
            className="min-h-[44px] min-w-[44px] -mt-1 -mr-2 rounded-xl hover:bg-slate-100 dark:hover:bg-neutral-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors disabled:opacity-40 cursor-pointer inline-flex items-center justify-center shrink-0"
            aria-label="Close dialog"
          >
            <span className="px-2 text-xs font-semibold whitespace-nowrap">Close</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto min-h-0 px-4 sm:px-6 pb-4 overscroll-contain">
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 font-normal leading-relaxed break-words">
            {description}
          </p>

          {error && (
            <div className="mt-3 p-2.5 rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-300 dark:border-red-800 text-xs text-red-800 dark:text-red-200 break-words">
              {error}
            </div>
          )}

          {children && <div className="mt-4">{children}</div>}
        </div>

        <div className="shrink-0 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 sm:gap-3 px-4 sm:px-6 py-3.5 bg-white dark:bg-neutral-900 border-t border-slate-100 dark:border-neutral-800">
          <button
            type="button"
            id="confirm-modal-cancel-btn"
            onClick={onClose}
            disabled={isPending}
            className="w-full sm:w-auto min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 dark:border-neutral-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-neutral-800 transition-colors disabled:opacity-40 cursor-pointer text-center"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            id="confirm-modal-action-btn"
            ref={confirmBtnRef}
            disabled={isPending}
            onClick={handleConfirm}
            className={`w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-extrabold transition-all shadow-xs disabled:opacity-40 cursor-pointer text-center ${
              danger
                ? 'bg-red-600 hover:bg-red-700 text-white'
                : 'bg-slate-900 hover:bg-slate-800 text-white dark:bg-violet-600 dark:hover:bg-violet-700 dark:text-white'
            }`}
          >
            {isPending && <Loader2 size={13} className="animate-spin shrink-0" />}
            <span>{confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default ConfirmModal;
