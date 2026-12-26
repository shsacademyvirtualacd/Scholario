import React, { useState, useEffect } from 'react';
import { Bell, BellOff, CheckCircle2, AlertTriangle, Send, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { useDashboardFloatingAlerts } from './DashboardFloatingAlerts';
import { confirmedPushDelivery } from '../../lib/dashboardAlertRules';
import { useAuth } from '../../features/auth/AuthContext';
import { supabase } from '../../lib/supabase';
import {
  isPushSupported,
  isPushSubscribed,
  subscribeUserToPush,
  unsubscribeUserFromPush,
  getDeviceInfo,
  resolvePushPublicKey,
  pushSettingsError,
} from '../../lib/pushSubscriptionService';

export const PushNotificationSettings: React.FC = () => {
  const { profile } = useAuth();
  const { enqueue } = useDashboardFloatingAlerts();
  const [supported, setSupported] = useState(true);
  const [permission, setPermission] = useState<NotificationPermission>('default');
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [testingPush, setTestingPush] = useState(false);
  const [pushError, setPushError] = useState('');

  const checkStatus = async () => {
    if (!profile?.id || !isPushSupported()) {
      setSupported(isPushSupported());
      setLoading(false);
      setIsSubscribed(false);
      return;
    }
    setSupported(true);
    setPermission(Notification.permission);
    try {
      await resolvePushPublicKey();
      setIsSubscribed(await isPushSubscribed(profile.id));
      setPushError('');
    } catch (error) {
      setIsSubscribed(false);
      setPushError(pushSettingsError(error));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void checkStatus();
  }, [profile?.id]);

  const handleToggle = async () => {
    if (!profile?.id || actionLoading || !isPushSupported()) return;
    setActionLoading(true);
    setPushError('');
    try {
      if (isSubscribed) {
        if (!(await unsubscribeUserFromPush(profile.id))) throw new Error('Could not turn off notifications.');
        setIsSubscribed(false);
        toast.success('Push notifications turned off on this device.');
      } else {
        // A misconfigured server must not request browser permission or replace subscriptions.
        await resolvePushPublicKey();
        const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
        setPermission(perm);
        if (perm === 'granted') {
          const sub = await subscribeUserToPush(profile, true);
          if (!sub) throw new Error('Could not save notification registration.');
          setIsSubscribed(true);
          toast.success('Push notifications enabled on this device.');
        } else if (perm === 'denied') {
          toast.error('Notifications blocked by browser. Allow notifications in site permissions.');
        }
      }
    } catch (error) {
      const message = pushSettingsError(error);
      setPushError(message);
      toast.error(message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleSendTestPush = async () => {
    if (!profile?.id) return;
    setTestingPush(true);

    try {
      console.log('[PushNotificationSettings] Initiating test push for user:', profile.id);

      // 1. Verify browser-level subscription
      if (!isPushSupported()) {
        toast.error('Web Push is not supported in this browser.');
        setTestingPush(false);
        return;
      }

      if (Notification.permission !== 'granted') {
        toast.error('Permission not granted', {
          description: 'Please click the switch to allow notifications first.',
        });
        setTestingPush(false);
        return;
      }

      if (!(await isPushSubscribed(profile.id))) {
        setIsSubscribed(false);
        setPushError('Could not verify notification registration. Enable notifications again before testing.');
        toast.error('Enable notifications on this device before sending a test.');
        return;
      }

      // 3. Invoke Supabase Edge Function: send-push
      console.log('[PushNotificationSettings] Invoking send-push Edge Function with payload:', {
        user_ids: [profile.id],
        type: 'test_notification',
      });

      const payload = {
        user_ids: [profile.id],
        title: 'Scholario Test Notification',
        body: `Hello ${profile.full_name || 'there'}! Web push is working perfectly on ${getDeviceInfo()}.`,
        url: window.location.pathname,
        type: 'test_notification',
        is_test: true,
      };

      const { data, error } = await supabase.functions.invoke('send-push', {
        body: payload,
      });

      console.log('[PushNotificationSettings] Full Edge Function Response:', { data, error });

      // Handle function execution error
      if (error) {
        console.error('[PushNotificationSettings] Full Edge Function error details:', {
          name: error.name,
          message: error.message,
          context: (error as any)?.context,
          rawError: error,
        });

        let errorStatus: number | null = null;
        let serverErrorMsg = '';

        try {
          if ('context' in error && (error as any).context) {
            const ctxResponse = (error as any).context as Response;
            if (ctxResponse && typeof ctxResponse.status === 'number') {
              errorStatus = ctxResponse.status;
            }
            try {
              const errBody = (await ctxResponse.clone().json()) as any;
              serverErrorMsg = errBody?.error || errBody?.message || JSON.stringify(errBody);
            } catch {
              serverErrorMsg = await ctxResponse.clone().text();
            }
          }
        } catch (parseErr) {
          console.warn('[PushNotificationSettings] Could not parse error context:', parseErr);
        }

        const finalErrorMsg = serverErrorMsg || error.message || 'Unknown network error invoking send-push';
        const isFetchError =
          error.name === 'FunctionsFetchError' ||
          error.message?.includes('Failed to send a request') ||
          error.message?.includes('fetch failed');

        // Specific, actionable error toasts
        if (isFetchError) {
          toast.error('CORS blocked or Function Unreachable', {
            description:
              'The request failed before receiving a valid response. Please ensure "send-push" is deployed with: supabase functions deploy send-push --no-verify-jwt',
          });
        } else if (errorStatus === 404 || finalErrorMsg.toLowerCase().includes('function not found')) {
          toast.error('Function not found (HTTP 404)', {
            description:
              'The "send-push" Edge Function has not been deployed to this Supabase project. Deploy with: supabase functions deploy send-push --no-verify-jwt',
          });
        } else if (
          errorStatus === 401 ||
          finalErrorMsg.toLowerCase().includes('unauthorized') ||
          finalErrorMsg.toLowerCase().includes('authorization')
        ) {
          toast.error('Unauthorized (HTTP 401)', {
            description: finalErrorMsg || 'Your session token was invalid or missing. Please refresh and try again.',
          });
        } else if (errorStatus === 410 || finalErrorMsg.includes('expired')) {
          toast.error('Push Token Expired (HTTP 410)', {
            description: finalErrorMsg,
          });
        } else if (finalErrorMsg.includes('VAPID')) {
          toast.error('VAPID Configuration Error', {
            description: finalErrorMsg,
          });
        } else if (errorStatus === 404 && finalErrorMsg.includes('No active push subscription')) {
          toast.error('Subscription Not Found in DB (HTTP 404)', {
            description: finalErrorMsg,
          });
        } else {
          toast.error(`Push Error${errorStatus ? ` (HTTP ${errorStatus})` : ''}`, {
            description: finalErrorMsg,
          });
        }
        return;
      }

      const delivered = confirmedPushDelivery(data);
      if (delivered > 0) {
        enqueue({ id: `push-test:${profile.id}:${Date.now()}`, kind: 'notification',
          title: 'Test notification sent', body: `Accepted by the push service for ${delivered} device(s). Check your notification shade.` });

      } else {
        const errMsg = data?.error || 'Server did not return a success confirmation';
        const statusLabel = data?.status ? ` (HTTP ${data.status})` : '';
        console.error('[PushNotificationSettings] Test push returned non-success response:', data);
        toast.error(`Push Failed${statusLabel}`, {
          description: errMsg,
        });
      }
    } catch (err: any) {
      console.error('[PushNotificationSettings] Unexpected error in handleSendTestPush:', err);
      toast.error('Push Dispatch Error', {
        description: err?.message || 'Check browser developer console for error stack.',
      });
    } finally {
      setTestingPush(false);
    }
  };

  if (!supported) {
    return (
      <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-2xl p-4 text-xs">
        <div className="flex items-center gap-2 font-bold text-amber-900 dark:text-amber-200">
          <AlertTriangle size={15} className="text-amber-600" />
          <span>Web Push Not Supported</span>
        </div>
        <p className="text-amber-700 dark:text-amber-400 mt-1">
          Your current browser environment does not support background Web Push. For iOS devices, install Scholario to your Home Screen to enable web push.
        </p>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-[#18181B] border border-[#E5E5E5] dark:border-[#27272A] rounded-2xl p-5 shadow-xs space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <div className={`p-2 rounded-xl ${isSubscribed ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-400' : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300'}`}>
              {isSubscribed ? <Bell size={18} /> : <BellOff size={18} />}
            </div>
            <div>
              <h4 className="text-sm font-bold text-[#111111] dark:text-[#F4F4F5]">Web Push Notifications</h4>
              <p className="text-xs text-[#737373] dark:text-[#A1A1AA]">
                Receive instant Chrome-style alerts on desktop and phone even when Scholario is closed.
              </p>
            </div>
          </div>
        </div>

        {/* Toggle Switch */}
        <button
          type="button"
          disabled={loading || actionLoading || permission === 'denied'}
          onClick={handleToggle}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden disabled:opacity-50 disabled:cursor-not-allowed ${
            isSubscribed ? 'bg-emerald-600' : 'bg-zinc-300 dark:bg-zinc-700'
          }`}
          role="switch"
          aria-checked={isSubscribed}
          aria-label="Web push notifications"
          title={isSubscribed ? 'Click to turn off push notifications' : 'Click to enable push notifications'}
        >
          <span
            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
              isSubscribed ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </div>

      {pushError && <p role="status" className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">{pushError}</p>}
      {/* Device Info & Status Details */}
      <div className="pt-3 border-t border-[#F0F0F0] dark:border-[#27272A] flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 text-[#737373] dark:text-[#A1A1AA]">
          <Smartphone size={14} className="text-[#A3A3A3]" />
          <span>Device: <strong>{getDeviceInfo()}</strong></span>
        </div>

        <div className="flex items-center gap-2">
          {loading ? <span>Checking registration</span> : pushError ? <span>Needs attention</span> : permission === 'denied' ? (
            <span className="inline-flex items-center gap-1 text-red-600 font-semibold bg-red-50 dark:bg-red-950/40 px-2.5 py-1 rounded-full">
              <AlertTriangle size={12} /> Blocked in browser permissions
            </span>
          ) : isSubscribed ? (
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-1 rounded-full">
              <CheckCircle2 size={12} /> Active & Listening
            </span>
          ) : (
            <span className="text-zinc-500 font-medium">Inactive</span>
          )}
        </div>
      </div>

      {/* Test Notification Trigger */}
      {isSubscribed && (
        <div className="pt-2 flex justify-end">
          <button
            type="button"
            disabled={testingPush}
            onClick={handleSendTestPush}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-zinc-700 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 rounded-xl transition-colors disabled:opacity-50"
          >
            <Send size={12} />
            {testingPush ? 'Sending Push...' : 'Send Test Notification'}
          </button>
        </div>
      )}
    </div>
  );
};

export default PushNotificationSettings;
