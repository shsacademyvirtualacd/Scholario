import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  CheckCircle2,
  Info,
  AlertTriangle,
  AlertOctagon,
  X,
  Phone,
  ExternalLink,
} from 'lucide-react';
import PortalModal from './PortalModal';
import { useDashboardFloatingAlerts } from './DashboardFloatingAlerts';
import { useAuth } from '../../features/auth/AuthContext';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { getActiveSiteAnnouncements } from '../../lib/db';
import type { SiteAnnouncement, SiteAnnouncementType } from '../../types';

const DISMISSED_STORAGE_KEY = 'scholario_dismissed_site_announcements';

// Helper: load and save dismissed IDs with their updated_at timestamps
function getDismissedMap(account: string): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(`${DISMISSED_STORAGE_KEY}:${account}`) || localStorage.getItem(DISMISSED_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveDismissed(account: string, id: string, updatedAt: string) {
  if (typeof window === 'undefined') return;
  try {
    const map = getDismissedMap(account);
    map[id] = updatedAt;
    localStorage.setItem(`${DISMISSED_STORAGE_KEY}:${account}`, JSON.stringify(map));
  } catch (err) {
    console.warn('[AnnouncementBanner] Failed to save dismissal in localStorage:', err);
  }
}

// Formats message by auto-detecting URLs and phone numbers
export const FormattedMessage: React.FC<{ text: string; className?: string }> = ({ text, className = '' }) => {
  const parts = useMemo(() => {
    // Regex matching URLs and international/local phone numbers
    // URL pattern: https?://...
    // Phone pattern: +92..., 03..., or +xxx with 10 to 14 digits
    const regex = /(https?:\/\/[^\s<>"']+)|(\+?\d{1,4}[\s-]?)?(03\d{2}[\s-]?\d{7}|\+92[\s-]?\d{3}[\s-]?\d{7}|\+?[0-9]{10,14})/g;

    const tokens: React.ReactNode[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(text)) !== null) {
      const matchIndex = match.index;
      if (matchIndex > lastIndex) {
        tokens.push(text.slice(lastIndex, matchIndex));
      }

      const matchText = match[0];
      if (matchText.startsWith('http://') || matchText.startsWith('https://')) {
        tokens.push(
          <a
            key={`url-${matchIndex}`}
            href={matchText}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold underline underline-offset-2 decoration-current hover:opacity-85 transition-opacity"
            onClick={(e) => e.stopPropagation()}
          >
            <span>{matchText}</span>
            <ExternalLink size={12} className="inline opacity-80" />
          </a>
        );
      } else {
        // Phone number
        const cleanPhone = matchText.replace(/[\s-]/g, '');
        tokens.push(
          <a
            key={`phone-${matchIndex}`}
            href={`tel:${cleanPhone}`}
            className="inline-flex items-center gap-1 font-semibold underline underline-offset-2 decoration-current hover:opacity-85 transition-opacity"
            onClick={(e) => e.stopPropagation()}
            title={`Call ${matchText}`}
          >
            <Phone size={12} className="inline opacity-80" />
            <span>{matchText}</span>
          </a>
        );
      }

      lastIndex = regex.lastIndex;
    }

    if (lastIndex < text.length) {
      tokens.push(text.slice(lastIndex));
    }

    return tokens;
  }, [text]);

  return <span className={className}>{parts}</span>;
};

// Styling configurations by announcement type matching dark/light themes
export const TYPE_STYLES: Record<
  SiteAnnouncementType,
  {
    container: string;
    iconColor: string;
    IconComponent: React.ComponentType<{ size?: number; className?: string }>;
    accentBorder: string;
    closeBtn: string;
    pulseIcon?: boolean;
    label: string;
  }
> = {
  success: {
    container:
      'bg-gradient-to-r from-emerald-500/15 via-emerald-500/10 to-teal-500/15 text-emerald-950 dark:text-emerald-100 border-l-4 border-l-emerald-500 border-b border-emerald-500/20 shadow-sm backdrop-blur-md',
    iconColor: 'text-emerald-600 dark:text-emerald-400',
    IconComponent: CheckCircle2,
    accentBorder: 'border-l-emerald-500',
    closeBtn: 'text-emerald-700 hover:text-emerald-950 dark:text-emerald-300 dark:hover:text-emerald-100 hover:bg-emerald-500/10',
    pulseIcon: false,
    label: 'Success',
  },
  info: {
    container:
      'bg-gradient-to-r from-sky-500/15 via-sky-500/10 to-blue-500/15 text-sky-950 dark:text-sky-100 border-l-4 border-l-sky-500 border-b border-sky-500/20 shadow-sm backdrop-blur-md',
    iconColor: 'text-sky-600 dark:text-sky-400',
    IconComponent: Info,
    accentBorder: 'border-l-sky-500',
    closeBtn: 'text-sky-700 hover:text-sky-950 dark:text-sky-300 dark:hover:text-sky-100 hover:bg-sky-500/10',
    pulseIcon: false,
    label: 'Info',
  },
  warning: {
    container:
      'bg-gradient-to-r from-amber-500/15 via-amber-500/10 to-orange-500/15 text-amber-950 dark:text-amber-100 border-l-4 border-l-amber-500 border-b border-amber-500/20 shadow-sm backdrop-blur-md',
    iconColor: 'text-amber-600 dark:text-amber-400',
    IconComponent: AlertTriangle,
    accentBorder: 'border-l-amber-500',
    closeBtn: 'text-amber-700 hover:text-amber-950 dark:text-amber-300 dark:hover:text-amber-100 hover:bg-amber-500/10',
    pulseIcon: false,
    label: 'Warning',
  },
  urgent: {
    container:
      'bg-gradient-to-r from-rose-500/20 via-rose-500/15 to-red-500/20 text-rose-950 dark:text-rose-100 border-l-4 border-l-rose-500 border-b border-rose-500/30 shadow-md backdrop-blur-md',
    iconColor: 'text-rose-600 dark:text-rose-400',
    IconComponent: AlertOctagon,
    accentBorder: 'border-l-rose-500',
    closeBtn: 'text-rose-700 hover:text-rose-950 dark:text-rose-300 dark:hover:text-rose-100 hover:bg-rose-500/15',
    pulseIcon: true,
    label: 'Urgent',
  },
};

export const AnnouncementBannerItem: React.FC<{
  announcement: SiteAnnouncement;
  onDismiss?: (id: string, updatedAt: string) => void;
  isDismissing?: boolean;
}> = ({ announcement, onDismiss, isDismissing = false }) => {
  const typeConfig = TYPE_STYLES[announcement.type] || TYPE_STYLES.info;
  const { IconComponent, pulseIcon } = typeConfig;

  return (
    <div
      role="alert"
      className={`relative w-full rounded-b-lg px-3.5 sm:px-6 py-2.5 sm:py-3 transition-all duration-300 ease-out flex items-center justify-between gap-3 min-h-[48px] overflow-hidden ${
        typeConfig.container
      } ${isDismissing ? 'opacity-0 -translate-y-4 max-h-0 py-0 overflow-hidden' : 'opacity-100 translate-y-0 max-h-40'}`}
    >
      <div className="flex items-center gap-2.5 sm:gap-3 flex-1 min-w-0">
        {/* Type Icon with subtle pulse for urgent */}
        <div className={`shrink-0 ${pulseIcon ? 'animate-pulse' : ''}`}>
          <IconComponent size={19} className={typeConfig.iconColor} />
        </div>

        {/* Content text */}
        <div className="flex-1 text-xs sm:text-sm leading-snug flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {announcement.title && (
            <span className="font-bold tracking-tight shrink-0">
              {announcement.title}
            </span>
          )}
          <FormattedMessage text={announcement.message} className="font-normal opacity-95 break-words" />
        </div>
      </div>

      {/* Dismiss Button */}
      {announcement.is_dismissible && onDismiss && (
        <button
          type="button"
          onClick={() => onDismiss(announcement.id, announcement.updated_at || announcement.created_at)}
          className={`shrink-0 p-1.5 rounded-md transition-colors interactive ${typeConfig.closeBtn}`}
          aria-label="Dismiss announcement"
          title="Dismiss"
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
};

export const AnnouncementBanner: React.FC = () => {
  const { user, profile } = useAuth();
  const account = user?.id || profile?.id;
  const userRole = profile?.role;
  const { enqueue, remove } = useDashboardFloatingAlerts();
  const [detail, setDetail] = useState<SiteAnnouncement | null>(null);
  const [detailOwner, setDetailOwner] = useState<string | null>(null);
  const registered = useRef(new Map<string, SiteAnnouncement>());
  const detailRef = useRef<SiteAnnouncement | null>(null);
  detailRef.current = detail;

  useEffect(() => {
    if (!account || !userRole) return;
    let active = true;
    let revision = 0;
    const issued = registered.current;
    const identity = `${account}:${userRole}`;
    const alertId = (item: SiteAnnouncement) => `site-announcement:${identity}:${item.id}:${item.updated_at || item.created_at}`;
    const dismiss = (item: SiteAnnouncement) => {
      if (!active || !item.is_dismissible) return;
      saveDismissed(identity, item.id, item.updated_at || item.created_at);
      issued.delete(alertId(item));
      remove(alertId(item));
      if (detailRef.current?.id === item.id) setDetail(null);
    };

    const fetchBanners = async () => {
      const request = ++revision;
      try {
        const announcements = await getActiveSiteAnnouncements(userRole, true);
        if (!active || request !== revision) return;
        const dismissedMap = getDismissedMap(identity);
        const visible = announcements.filter((item) => {
          if (!item.is_active || (Array.isArray(item.audience) && !item.audience.includes(userRole as SiteAnnouncement['audience'][number]))) return false;
          if (item.start_at && new Date(item.start_at).getTime() > Date.now()) return false;
          if (item.end_at && new Date(item.end_at).getTime() <= Date.now()) return false;
          if (!item.is_dismissible) return true;
          const dismissedAt = dismissedMap[item.id];
          return !dismissedAt || new Date(item.updated_at || item.created_at).getTime() > new Date(dismissedAt).getTime();
        }).sort((a, b) => {
          // Important messages precede routine announcements.
          if (a.type === 'urgent' && b.type !== 'urgent') return -1;
          if (b.type === 'urgent' && a.type !== 'urgent') return 1;
          return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        });
        const nextIds = new Set(visible.map(alertId));
        for (const id of issued.keys()) {
          if (!nextIds.has(id)) {
            issued.delete(id);
            remove(id);
          }
        }
        if (detailRef.current && !nextIds.has(alertId(detailRef.current))) setDetail(null);
        for (const item of visible) {
          const id = alertId(item);
          if (issued.has(id)) continue;
          const end = item.end_at ? new Date(item.end_at).getTime() : undefined;
          if (end !== undefined && Number.isFinite(end) && end <= Date.now()) continue;
          issued.set(id, item);
          enqueue({
            id,
            title: item.title || TYPE_STYLES[item.type]?.label || 'Announcement',
            body: item.message,
            kind: 'announcement',
            deadline: end && Number.isFinite(end) ? end : undefined,
            deadlineLabel: 'Ends in',
            actionLabel: 'View',
            onAction: () => {
              if (active) {
                setDetailOwner(identity);
                setDetail(item);
              }
            },
            onDismiss: item.is_dismissible ? () => dismiss(item) : undefined,
            sticky: !item.is_dismissible,
            persistent: true,
          });
        }
      } catch (err) {
        console.warn('[AnnouncementBanner] Error fetching announcements:', err);
      }
    };

    void fetchBanners();
    let channel: any = null;
    if (isSupabaseConfigured) {
      channel = supabase
        .channel('site-announcements-changes')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'site_announcements' }, () => void fetchBanners())
        .subscribe();
    }
    const interval = setInterval(fetchBanners, 30000);
    return () => {
      active = false;
      if (channel) supabase.removeChannel(channel);
      clearInterval(interval);
      for (const id of issued.keys()) remove(id);
      issued.clear();
      setDetail(null);
    };
  }, [account, userRole, enqueue, remove]);

  const handleDetailDismiss = () => {
    if (!account || !userRole || !detail?.is_dismissible) return;
    const identity = `${account}:${userRole}`;
    const id = `site-announcement:${identity}:${detail.id}:${detail.updated_at || detail.created_at}`;
    saveDismissed(identity, detail.id, detail.updated_at || detail.created_at);
    registered.current.delete(id);
    remove(id);
    setDetail(null);
  };

  if (!detail || detailOwner !== `${account}:${userRole}`) return null;
  const typeConfig = TYPE_STYLES[detail.type] || TYPE_STYLES.info;
  return (
    <PortalModal
      open
      title={detail.title || typeConfig.label}
      subtitle={typeConfig.label}
      onClose={() => detail.is_dismissible ? handleDetailDismiss() : setDetail(null)}
      footer={detail.is_dismissible ? (
        <button type="button" className="rounded-xl px-4 py-3 font-semibold text-sm text-white bg-violet-700" onClick={handleDetailDismiss}>
          Dismiss announcement
        </button>
      ) : undefined}
    >
      <div className="space-y-3 whitespace-pre-wrap break-words text-sm text-slate-700">
        <FormattedMessage text={detail.message} />
      </div>
    </PortalModal>
  );
};

export default AnnouncementBanner;
