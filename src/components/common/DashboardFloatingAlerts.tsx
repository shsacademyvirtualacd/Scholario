import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { Bell, Calendar, Megaphone, ClipboardCheck, ChevronRight } from 'lucide-react';
import { useAuth } from '../../features/auth/AuthContext';
import './dashboardFloatingAlerts.css';
import { formatAlertCountdown, isDashboardAlertRoute, combineAlertExit, applyAlertExit, type AlertExitIntent } from '../../lib/dashboardAlertRules';

export interface DashboardAlert {
  id: string;
  title: string;
  body: string;
  kind: 'notification' | 'announcement' | 'class' | 'test';
  deadline?: number;
  deadlineLabel?: string;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
  /** Stay available until dismissed, opened or removed by the owner. */
  persistent?: boolean;
  /** A non-dismissible announcement. It remains until its owner removes it. */
  sticky?: boolean;
}

type Context = { enqueue: (alert: DashboardAlert) => void; remove: (id: string) => void };
const noop: Context = { enqueue: () => undefined, remove: () => undefined };
const FloatingContext = createContext<Context>(noop);
export const useDashboardFloatingAlerts = () => useContext(FloatingContext);

const ENTER_EXIT_MS = 760;
const AUTO_DISMISS_MS = 9000;
const MAX_QUEUE_LENGTH = 40;
export const DashboardFloatingAlerts: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { profile, user } = useAuth();
  const { pathname } = useLocation();
  const owner = profile?.id && user?.id === profile.id ? profile.id : '';
  const activeRoute = !!owner && !!profile?.role && isDashboardAlertRoute(pathname, profile.role);
  return (
    <AlertQueue key={owner || 'signed-out'} enabled={activeRoute} owner={owner}>
      {children}
    </AlertQueue>
  );
};

const AlertQueue: React.FC<{ children: React.ReactNode; enabled: boolean; owner: string }> = ({ children, enabled, owner }) => {
  const [queue, setQueue] = useState<DashboardAlert[]>([]);
  const seenRef = useRef<Set<string>>(new Set());
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitIntent = useRef<AlertExitIntent | null>(null);
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const current = queue[0];
  const currentId = current?.id;
  const motionReduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  const enqueue = useCallback((alert: DashboardAlert) => {
    if (!owner || !enabledRef.current || !alert.id || !alert.title) return;
    // Re-enqueuing an active notice refreshes its callbacks and data without
    // replaying the entrance motion. Process a revision only once per account.
    const exists = queueRef.current.some(item => item.id === alert.id);
    if (!exists && seenRef.current.has(alert.id) && !alert.persistent && !alert.sticky) return;
    if (exists && queueRef.current[0]?.id === alert.id && closingRef.current && (alert.persistent || alert.sticky)) {
      if (exitTimer.current) clearTimeout(exitTimer.current);
      exitTimer.current = null;
      exitIntent.current = null;
      closingRef.current = false;
      setClosing(false);
    }
    if (!exists && queueRef.current.length >= MAX_QUEUE_LENGTH) return;
    if (!exists) {
      const next = new Set(seenRef.current);
      next.add(alert.id);
      seenRef.current = next;
      if (next.size > 500) next.delete(next.values().next().value as string);
    }
    setQueue(prev => {
      const ix = prev.findIndex(item => item.id === alert.id);
      if (ix >= 0) return prev.map((item, i) => i === ix ? alert : item);
      return [...prev, alert];
    });
  }, [owner]);

  const finish = useCallback((id: string, rotate: boolean) => {
    if (!id) return;
    if (queueRef.current[0]?.id !== id) {
      setQueue(prev => prev.filter(item => item.id !== id));
      return;
    }
    exitIntent.current = combineAlertExit(exitIntent.current, { id, rotate });
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    exitTimer.current = setTimeout(() => {
      exitTimer.current = null;
      const intent = exitIntent.current;
      exitIntent.current = null;
      if (intent) setQueue(prev => applyAlertExit(prev, intent));
      closingRef.current = false;
      setClosing(false);
    }, motionReduced() ? 0 : ENTER_EXIT_MS);
  }, []);
  const remove = useCallback((id: string) => finish(id, false), [finish]);
  const next = useCallback((id: string) => finish(id, true), [finish]);

  useLayoutEffect(() => {
    if (!enabled) {
      if (exitTimer.current) clearTimeout(exitTimer.current);
      exitTimer.current = null;
      exitIntent.current = null;
      closingRef.current = false;
      setClosing(false);
      setQueue([]);
    }
  }, [enabled]);

  useEffect(() => () => {
    if (exitTimer.current) clearTimeout(exitTimer.current);
  }, []);

  const ctx = useMemo(() => ({ enqueue, remove }), [enqueue, remove]);
  return <FloatingContext.Provider value={ctx}>
    {children}
    {enabled && current && typeof document !== 'undefined' && createPortal(
      <AlertCard key={currentId} alert={current} closing={closing} remove={remove} next={next} pending={queue.length - 1} />,
      document.body
    )}
  </FloatingContext.Provider>;
};

const LABELS = { notification: 'Notification', announcement: 'Announcement', class: 'Class alert', test: 'Test alert' };
const AlertCard: React.FC<{ alert: DashboardAlert; closing: boolean; remove: (id: string) => void; next: (id: string) => void; pending: number }> = ({ alert, closing, remove, next, pending }) => {
  const [now, setNow] = useState(() => Date.now());
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || closing) return;
    if (alert.sticky || alert.persistent) {
      if (!pending) return;
      // Persistent notices never get silently dismissed. Rotate them back
      // into the queue so a new class or announcement is not blocked.
      const timer = setTimeout(() => next(alert.id), 15000);
      return () => clearTimeout(timer);
    }
    const timer = setTimeout(() => remove(alert.id), AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [alert.id, alert.sticky, alert.persistent, paused, closing, remove, next, pending]);

  useEffect(() => {
    if (!Number.isFinite(alert.deadline)) return;
    setNow(Date.now());
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [alert.deadline]);
  useEffect(() => {
    if (alert.kind === 'announcement' && alert.deadline !== undefined && Number.isFinite(alert.deadline) && alert.deadline <= now) remove(alert.id);
  }, [alert.kind, alert.deadline, alert.id, now, remove]);
  const remaining = alert.deadline !== undefined ? formatAlertCountdown(alert.deadline, now) : null;
  const Icon = alert.kind === 'announcement' ? Megaphone : alert.kind === 'class' ? Calendar : alert.kind === 'test' ? ClipboardCheck : Bell;
  const onDismiss = () => {
    if (closing || alert.sticky) return;
    alert.onDismiss?.();
    remove(alert.id);
  };
  const onAction = () => {
    if (closing) return;
    if (alert.onAction) alert.onAction();
    if (!alert.sticky && !alert.persistent) remove(alert.id);
  };
  return (
    <aside
      className={`sch-floating-alert ${closing ? 'sch-floating-alert--leaving' : 'sch-floating-alert--entering'}`}
      aria-label={LABELS[alert.kind]}
      aria-live="polite"
      aria-atomic="true"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={e => { if (!e.currentTarget.contains(e.relatedTarget)) setPaused(false); }}
    >
      <div className="sch-floating-alert__icon" aria-hidden="true"><Icon size={20} strokeWidth={1.8}/></div>
      <div className="sch-floating-alert__content">
        <span className="sch-floating-alert__label">{LABELS[alert.kind]}</span>
        {alert.onAction ? (
          <button type="button" className="sch-floating-alert__title sch-floating-alert__title--action" onClick={onAction} disabled={closing}>{alert.title}</button>
        ) : <p className="sch-floating-alert__title">{alert.title}</p>}
        {alert.body && <p className="sch-floating-alert__body" title={alert.body}>{alert.body}</p>}
        {(remaining || alert.onAction) && <div className="sch-floating-alert__meta">
          {remaining ? <span className="sch-floating-alert__timer" role="timer" aria-live="off">{alert.deadlineLabel || 'Time left'} {remaining}</span> : null}
          {alert.onAction && <button type="button" className="sch-floating-alert__action" disabled={closing} onClick={onAction}>{alert.actionLabel || 'Tap to view'} <ChevronRight size={14}/></button>}
        </div>}
      </div>
      <div className="sch-floating-alert__controls">
      {pending > 0 && <button type="button" className="sch-floating-alert__next" aria-label={`Show next alert, ${pending} waiting`} onClick={() => next(alert.id)} disabled={closing}><ChevronRight size={17}/><span>{pending}</span></button>}
      {!alert.sticky && <button type="button" className="sch-floating-alert__dismiss" aria-label="Dismiss alert" onClick={onDismiss} disabled={closing}>Dismiss</button>}
      </div>
    </aside>
  );
};
