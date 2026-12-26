/// <reference types="vite/client" />
import { supabase } from './supabase';
import type { Profile } from '../types';

// Static Vite access allows the compiler to substitute the build-time value.
export const VAPID_PUBLIC_KEY = (import.meta.env?.VITE_VAPID_PUBLIC_KEY || '').trim();

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const clean = base64String.trim();
  const padding = '='.repeat((4 - clean.length % 4) % 4);
  return Uint8Array.from(atob((clean + padding).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
}

export function validPublicKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{87}$/.test(value.trim())) return false;
  try {
    const bytes = urlBase64ToUint8Array(value);
    return bytes.length === 65 && bytes[0] === 4;
  } catch { return false; }
}

export async function resolvePushPublicKey(): Promise<string> {
  if (validPublicKey(VAPID_PUBLIC_KEY)) return VAPID_PUBLIC_KEY;
  try {
    const response = await fetch('/api/push/vapid-public-key', {
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });
    if (response.ok) {
      const data = await response.json();
      if (validPublicKey(data.publicKey)) return data.publicKey.trim();
    }
  } catch { /* Configuration unavailable; no browser subscription is touched. */ }
  throw new Error('Push notifications are temporarily unavailable: the server notification key is not configured. Please contact Scholario support.');
}

export function pushSettingsError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'NotAllowedError') return 'Browser permission is blocked. Open site permissions and allow notifications.';
    if (error.name === 'InvalidStateError') return 'The browser could not update its notification registration. Close and reopen Scholario, then retry.';
    if (error.name === 'AbortError') return 'The browser push service could not be reached. Check your connection and try again.';
    if (error.message.startsWith('Push notifications') || error.message.startsWith('Your browser') || error.message.startsWith('Your account') || error.message.startsWith('Could not')) return error.message;
  }
  return 'Could not update notifications. Check your connection and try again.';
}

export function doesSubscriptionMatchVapidKey(subscription: PushSubscription | null, key: string): boolean {
  if (!subscription || !validPublicKey(key)) return false;
  try {
    const actual = subscription.options.applicationServerKey;
    if (!actual) return false;
    const expected = urlBase64ToUint8Array(key);
    const existing = new Uint8Array(actual);
    return existing.length === expected.length && existing.every((b, i) => b === expected[i]);
  } catch { return false; }
}

export function isPushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function withTimeout<T>(promise: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), 8000); })]);
  } finally { clearTimeout(timer); }
}

export async function registerPushServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!isPushSupported()) return null;
  const registration = await withTimeout(navigator.serviceWorker.register('/sw.js', { scope: '/' }), 'Your browser notification service could not start. Reload Scholario and try again.');
  if (registration.active) return registration;
  return withTimeout(navigator.serviceWorker.ready, 'Your browser notification service could not start. Reload Scholario and try again.');
}

function disabledKey(userId: string) { return 'scholario-push-disabled:' + userId; }
function pushDisabled(userId: string) {
  try { return localStorage.getItem(disabledKey(userId)) === '1'; } catch { return false; }
}
function setPushDisabled(userId: string, disabled: boolean) {
  try {
    if (disabled) localStorage.setItem(disabledKey(userId), '1');
    else localStorage.removeItem(disabledKey(userId));
  } catch { /* Browser storage unavailable. */ }
}

export function getDeviceInfo(): string {
  if (typeof window === 'undefined') return 'Unknown Device';
  const ua = navigator.userAgent;
  let browser = 'Browser';
  if (ua.includes('Firefox')) browser = 'Firefox';
  else if (ua.includes('SamsungBrowser')) browser = 'Samsung Internet';
  else if (ua.includes('Opera') || ua.includes('OPR')) browser = 'Opera';
  else if (ua.includes('Edge') || ua.includes('Edg')) browser = 'Edge';
  else if (ua.includes('Chrome')) browser = 'Chrome';
  else if (ua.includes('Safari')) browser = 'Safari';
  let os = 'Unknown OS';
  if (ua.includes('Win')) os = 'Windows';
  else if (ua.includes('iPhone') || ua.includes('iPad')) os = 'iOS';
  else if (ua.includes('Mac')) os = 'macOS';
  else if (ua.includes('Android')) os = 'Android';
  else if (ua.includes('Linux')) os = 'Linux';
  return `${browser} on ${os}`;
}

async function currentUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user?.id) throw new Error('Your account session could not be verified. Sign in again and retry.');
  return data.user.id;
}

/** Read-only; never unsubscribes on opening a settings page. */
export async function isPushSubscribed(userId?: string): Promise<boolean> {
  if (!isPushSupported() || !userId || pushDisabled(userId) || Notification.permission !== 'granted') return false;
  const key = await resolvePushPublicKey();
  const registration = await navigator.serviceWorker.getRegistration('/');
  if (!registration?.active) return false;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription || !doesSubscriptionMatchVapidKey(subscription, key)) return false;
  // Browser permission alone is not proof of server registration.
  const { data, error } = await (supabase as any).from('push_subscriptions').select('endpoint').eq('user_id', userId).eq('endpoint', subscription.endpoint).maybeSingle();
  if (error) throw new Error('Could not verify notification registration. Check your connection and retry.');
  return !!data;
}

type PushProfile = Profile | { id: string; role?: string; grade?: string; board?: string };
/** Explicit settings toggles opt back in; background synchronization respects opt-outs. */
export async function subscribeUserToPush(profile: PushProfile | null, explicit = false): Promise<PushSubscription | null> {
  if (!isPushSupported() || !profile?.id || Notification.permission !== 'granted') return null;
  if (!explicit && pushDisabled(profile.id)) return null;
  const key = await resolvePushPublicKey(); // validate BEFORE any destructive browser operation
  const owner = await currentUserId();
  if (owner !== profile.id) throw new Error('Your account changed. Reload Scholario and retry.');
  const registration = await registerPushServiceWorker();
  if (!registration) throw new Error('Your browser does not support background notifications.');
  let subscription = await registration.pushManager.getSubscription();
  let newSubscription = false;
  if (subscription && !doesSubscriptionMatchVapidKey(subscription, key)) {
    // Only an explicit opt-in can replace a subscription. Background refresh never changes it.
    if (!explicit) return null;
    const oldEndpoint = subscription.endpoint;
    const { error } = await (supabase as any).from('push_subscriptions').delete().eq('user_id', owner).eq('endpoint', oldEndpoint);
    if (error) throw new Error('Could not remove the previous notification registration. Retry when connected.');
    if (!(await subscription.unsubscribe())) throw new Error('Your browser could not remove its previous notification registration. Retry.');
    subscription = null;
  }
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(key) as unknown as BufferSource,
    });
    newSubscription = true;
  }
  if (!subscription) throw new Error('Your browser did not create a notification registration.');
  const subJson = subscription.toJSON();
  const endpoint = subscription.endpoint;
  const p256dh = subJson.keys?.p256dh;
  const auth = subJson.keys?.auth;
  if (!p256dh || !auth || !endpoint) {
    if (newSubscription) await subscription.unsubscribe().catch(() => false);
    throw new Error('Your browser produced an incomplete notification registration. Retry.');
  }
  // Re-check the session before saving; scope the write to the authenticated owner.
  if (await currentUserId() !== owner) {
    if (newSubscription) await subscription.unsubscribe().catch(() => false);
    throw new Error('Your account changed. Reload Scholario and retry.');
  }
  try {
    const table = () => (supabase as any).from('push_subscriptions');
    const { data: own, error: lookupError } = await table().select('endpoint').eq('user_id', owner).eq('endpoint', endpoint).maybeSingle();
    if (lookupError) throw lookupError;
    const record = {
      user_id: owner, role: profile.role || 'student', endpoint, p256dh, auth,
      device_info: getDeviceInfo(), subscription_json: subJson, updated_at: new Date().toISOString(),
    };
    // Never transfer an existing endpoint to another owner via conflict upsert.
    const { data: saved, error } = await (own
      ? table().update(record).eq('user_id', owner).eq('endpoint', endpoint)
      : table().insert(record)).select('endpoint').single();
    if (error || saved?.endpoint !== endpoint) throw error || new Error('Subscription save unconfirmed');
  } catch {
    // A new local subscription without a saved server row must not appear enabled.
    if (newSubscription) await subscription.unsubscribe().catch(() => false);
    throw new Error('Could not save notification registration. Please contact Scholario support if retrying does not help.');
  }
  // No user-agent-based deletions: distinct devices can share the exact same device description.
  if (explicit) setPushDisabled(owner, false);
  return subscription;
}

export async function unsubscribeUserFromPush(userId?: string): Promise<boolean> {
  if (!isPushSupported() || !userId) return false;
  const owner = await currentUserId();
  if (owner !== userId) throw new Error('Your account changed. Reload Scholario and retry.');
  const registration = await navigator.serviceWorker.getRegistration('/');
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) { setPushDisabled(owner, true); return true; }
  // Preserve the browser subscription if its server record cannot be removed.
  const { error } = await (supabase as any).from('push_subscriptions').delete().eq('user_id', owner).eq('endpoint', subscription.endpoint);
  if (error) throw new Error('Could not remove notification registration. Check your connection and retry.');
  setPushDisabled(owner, true); // auth refresh must not turn off-device notifications back on
  if (!(await subscription.unsubscribe())) throw new Error('Your browser could not turn off notifications. Check site permissions.');
  return true;
}
