import React, { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDashboardFloatingAlerts } from './DashboardFloatingAlerts';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { useAuth } from '../../features/auth/AuthContext';
import { getEnrollmentsForStudent } from '../../lib/db';
import { formatClassOccurrence, CLASS_TIME_ZONE, viewerTimeZone } from '../../lib/classTime';
import type { LiveSession, Enrollment } from '../../types';
import {
  isStudentEnrolledInLiveSession,
  isSessionAlreadyNotified,
  fireLiveClassNotification,
} from '../../lib/liveSessionService';

/**
 * Global Realtime Listener for Live Class Notifications
 * 
 * Mounted ONCE at the application root / layout level.
 * Subscribes to Supabase Realtime changes on `live_sessions`.
 * Strictly scopes alerts to the student's enrolled subjects & grade.
 * Skips stale sessions active prior to page load.
 * Dedupes against session storage and memory.
 */
export const LiveSessionNotificationListener: React.FC = () => {
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const { enqueue, remove } = useDashboardFloatingAlerts();

  // Reference storage to avoid re-triggering across component re-renders
  const enrollmentsRef = useRef<Enrollment[]>([]);
  const knownLiveSessionIdsRef = useRef<Set<string>>(new Set());
  const initialLoadCompleteRef = useRef<boolean>(false);
  const isStudent = profile?.role === 'student';

  // 1. Synchronize student enrollment data
  useEffect(() => {
    if (!user?.id || !isStudent || !isSupabaseConfigured) {
      enrollmentsRef.current = [];
      return;
    }

    enrollmentsRef.current = [];
    let isSubscribed = true;
    getEnrollmentsForStudent(user.id)
      .then((enrs) => {
        if (isSubscribed) {
          enrollmentsRef.current = enrs || [];
        }
      })
      .catch((err) => {
        console.warn('[LiveNotificationListener] Error loading enrollments:', err);
      });

    return () => {
      isSubscribed = false;
    };
  }, [user?.id, isStudent]);

  // 2. Setup Realtime subscription and initial stale-session suppression
  useEffect(() => {
    // Only students need live session desktop notifications
    if (!user?.id || !isStudent || !isSupabaseConfigured) {
      return;
    }

    if (typeof window === 'undefined') {
      return;
    }

    let isMounted = true;

    // Fetch initial active live sessions on page load to skip stale notifications
    const initStaleSessionFilter = async () => {
      try {
        const { data, error } = await (supabase as any)
          .from('live_sessions')
          .select('id, status, started_at')
          .eq('status', 'live');

        if (!error && data && isMounted) {
          const ids = new Set<string>();
          data.forEach((row: any) => {
            if (row.id) ids.add(row.id);
          });
          knownLiveSessionIdsRef.current = ids;
          console.log('[LiveNotificationListener] Stale live sessions initialized:', ids.size);
        }
      } catch (err) {
        console.warn('[LiveNotificationListener] Failed to fetch initial live sessions:', err);
      } finally {
        if (isMounted) {
          initialLoadCompleteRef.current = true;
        }
      }
    };

    initStaleSessionFilter();

    // Single global Realtime channel subscription on table `live_sessions`
    const channelName = `global-student-live-sessions-${user.id}`;
    const channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'live_sessions',
        },
        async (payload: any) => {
          const newRow = payload.new as Partial<LiveSession> | undefined;
          const oldRow = payload.old as Partial<LiveSession> | undefined;

          if (!isMounted || !newRow || !newRow.id) return;

          const sessionId = newRow.id;
          const newStatus = newRow.status;
          const oldStatus = oldRow?.status;

          // Only proceed if new state is 'live'
          if (newStatus !== 'live') {
            // Remove from active known sessions if ended
            knownLiveSessionIdsRef.current.delete(sessionId);
            remove(`student-live:${user.id}:${sessionId}`);
            return;
          }

          // Requirement 5: Skip stale sessions that were already live at initial page load
          if (knownLiveSessionIdsRef.current.has(sessionId)) {
            // If it was already live and wasn't newly started or transitioned, skip
            if (oldStatus === 'live') {
              return;
            }
          }

          // Requirement 8: Dedup against memory & sessionStorage
          if (isSessionAlreadyNotified(sessionId)) {
            return;
          }

          // Requirement 4: Scoping filter against student's enrollment and grade
          const isEnrolled = isStudentEnrolledInLiveSession(
            profile,
            enrollmentsRef.current,
            newRow
          );

          if (!isEnrolled) {
            // Silently ignore — no toast, no sound, no badge
            return;
          }

          // Realtime is a signal, not permission to expose a meeting link.
          // Verify the dated slot against the same server UTC window and access rules as the cards.
          const date = payload.new?.session_date;
          if (!newRow.slot_id || typeof date !== 'string') return;
          let timingLabel = '';
          try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session || session.user.id !== user.id || !isMounted) return;
            const params = new URLSearchParams({ slot: newRow.slot_id, date });
            const response = await fetch('/api/student-class-meeting?' + params, {
              headers: { Authorization: 'Bearer ' + session.access_token }, cache: 'no-store',
              signal: AbortSignal.timeout(8000),
            });
            if (!response.ok || !(await response.json()).link || !isMounted) return;
            const startMs = Number(response.headers.get('X-Class-Start-Ms')), endMs = Number(response.headers.get('X-Class-End-Ms'));
            if (startMs > 0 && endMs > startMs) {
              const occurrence = {startMs,endMs,joinMs:startMs-600000,dayIndex:0};
              timingLabel = formatClassOccurrence(occurrence, CLASS_TIME_ZONE) + ' PKT · Your time: ' + formatClassOccurrence(occurrence, viewerTimeZone());
            }
          } catch { return; }
          if (!isMounted || knownLiveSessionIdsRef.current.has(sessionId) || isSessionAlreadyNotified(sessionId)) return;
          const liveSessionObj: LiveSession = {
            id: sessionId, subject_id: newRow.subject_id || '', grade_id: newRow.grade_id || '',
            class_link: '', status: 'live',
            started_at: newRow.started_at || '',
            ended_at: newRow.ended_at, teacher_id: newRow.teacher_id, teacher_name: newRow.teacher_name,
            subject_name: newRow.subject_name, slot_id: newRow.slot_id, offering_id: newRow.offering_id,
          };

          // Mark known and fire browser notification
          knownLiveSessionIdsRef.current.add(sessionId);
          // Existing system notifications remain unchanged. In-app announcements
          // additionally require an explicit matching enrollment, never a grade-only guess.
          const verified = enrollmentsRef.current.some(e => {
            const offering = e.offering;
            if (!offering) return false;
            if (newRow.offering_id && offering.id === newRow.offering_id) return true;
            return !!newRow.subject_id && String(offering.subject_id || '') === String(newRow.subject_id);
          });
          if (verified) enqueue({ id: `student-live:${user.id}:${sessionId}`,
            title: liveSessionObj.subject_name ? `${liveSessionObj.subject_name} class is live` : 'Your class is live',
            body: timingLabel || 'Open your schedule to join the class.', kind: 'class',
            actionLabel: 'Open schedule', onAction: () => navigateRef.current('/student/schedule') });
          fireLiveClassNotification(liveSessionObj, timingLabel);
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          console.log('[LiveNotificationListener] Successfully subscribed to live_sessions realtime stream');
        }
      });

    return () => {
      isMounted = false;
      supabase.removeChannel(channel);
    };
  }, [user?.id, isStudent, profile, enqueue, remove]);

  // Headless global listener — renders no UI elements
  return null;
};

export default LiveSessionNotificationListener;
