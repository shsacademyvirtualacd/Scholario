/**
 * Service Worker Registration & Controlled Update Engine
 * ─────────────────────────────────────────────────────────────────────────────
 * Rules:
 * 1. Compares server /version.json against the compiled __APP_VERSION__ baked
 *    into the running bundle at build time (never guesses or uses Date.now()).
 * 2. Minor deploys (forceRefresh: false) update the SW silently in the
 *    background and take effect on the user's next normal reload — NO popup.
 * 3. Major deploys (forceRefresh: true) show the Refresh/Later popup AT MOST
 *    ONCE per real new version.
 * 4. Tapping Refresh or Later saves that version in localStorage so it never
 *    reappears for the same version across reloads or new visits.
 * 5. Checks once on app load and then every 30 minutes (no focus/tab spam).
 * 6. Preserves auth sessions, localStorage data, drafts, and Web Push SW.
 */

declare const __APP_VERSION__: string;

export const UPDATE_AVAILABLE_EVENT = 'scholario:update-available';

export const RUNNING_APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__ ? __APP_VERSION__ : 'dev';

const APPLIED_VERSION_KEY = 'scholario_last_updated_version';
const DISMISSED_VERSION_KEY = 'scholario_update_dismissed_version';
const LAST_UPDATE_TIME_KEY = 'scholario_last_update_time';
const CHECK_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
const POST_RELOAD_COOLDOWN_MS = 20 * 1000; // 20 seconds

export interface ServerDeployInfo {
  version: string;
  forceRefresh: boolean;
  builtAt?: number;
}

let registrationInstance: ServiceWorkerRegistration | null = null;
let hasInitializedVersionCheck = false;
let isCheckingForUpdates = false;
let lastPromptedVersionInTab: string | null = null;

function safeLocalGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeLocalSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

/**
 * Returns true if the user is already running, already refreshed to,
 * or already dismissed this exact build version.
 */
export function hasHandledVersion(version?: string | null): boolean {
  if (!version) return true;
  const trimmed = version.trim();
  if (!trimmed) return true;
  if (trimmed === RUNNING_APP_VERSION) return true;
  if (safeLocalGet(APPLIED_VERSION_KEY) === trimmed) return true;
  if (safeLocalGet(DISMISSED_VERSION_KEY) === trimmed) return true;
  return false;
}

/**
 * Persists a dismissed version in localStorage so the popup will not
 * appear again for that same deployment across reloads or visits.
 */
export function dismissUpdateVersion(version?: string | null): void {
  if (!version || !version.trim()) return;
  safeLocalSet(DISMISSED_VERSION_KEY, version.trim());
}

/**
 * Dispatches the update banner event ONLY for a real, unhandled version string.
 */
export function triggerUpdatePrompt(reason = 'major-deploy', version?: string): void {
  if (typeof window === 'undefined') return;
  if (!version || !version.trim()) return;

  const cleanVersion = version.trim();

  // Never show if already running, already updated to, or dismissed in localStorage
  if (hasHandledVersion(cleanVersion)) {
    return;
  }

  // Never re-dispatch the exact same version repeatedly within the same tab lifecycle
  if (lastPromptedVersionInTab === cleanVersion) {
    return;
  }

  // Safety cooldown right after a reload triggered by Refresh
  const lastUpdateTime = Number(safeLocalGet(LAST_UPDATE_TIME_KEY) || 0);
  if (lastUpdateTime > 0 && Date.now() - lastUpdateTime < POST_RELOAD_COOLDOWN_MS) {
    return;
  }

  lastPromptedVersionInTab = cleanVersion;

  window.dispatchEvent(
    new CustomEvent(UPDATE_AVAILABLE_EVENT, {
      detail: { reason, version: cleanVersion },
    })
  );
}

/**
 * Fetches /version.json directly from the network (no-store) and returns
 * the deployed build version + major-update `forceRefresh` flag.
 */
export async function fetchServerDeployInfo(): Promise<ServerDeployInfo | null> {
  if (typeof window === 'undefined') return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`/version.json?_t=${Date.now()}`, {
      signal: controller.signal,
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
      },
    });
    if (!res.ok) return null;

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json') && !contentType.includes('text/plain')) {
      return null;
    }

    const data = await res.json();
    if (data && typeof data.version === 'string' && data.version.trim().length > 0) {
      return {
        version: data.version.trim(),
        forceRefresh: Boolean(data.forceRefresh),
        builtAt: typeof data.builtAt === 'number' ? data.builtAt : undefined,
      };
    }
  } catch {
    // Offline or transient network error — fail silently without showing a popup
  } finally {
    clearTimeout(timeout);
  }

  return null;
}

/**
 * Backwards-compatible helper returning only the deployed version string.
 */
export async function fetchServerDeployVersion(): Promise<string | null> {
  const info = await fetchServerDeployInfo();
  return info ? info.version : null;
}

/**
 * Cleanly applies a new deployment without logging users out, wiping
 * localStorage/IndexedDB data, or unregistering Web Push service workers:
 * 1. Tells any waiting service worker to skipWaiting.
 * 2. Deletes only Scholario asset caches (scholario-cache-*).
 * 3. Remembers the applied version in localStorage so it won't re-prompt.
 * 4. Reloads the page cleanly.
 */
export async function performFullUpdateAndReload(versionKey?: string, recoveryUrl?: string): Promise<void> {
  if (typeof window === 'undefined') return;

  // 1. Check for and activate a newer service worker, but never block recovery.
  if (registrationInstance) {
    await Promise.race([registrationInstance.update().catch(() => {}), new Promise<void>(resolve => setTimeout(resolve, 2500))]);
  }

  // 1. Activate waiting service worker if one is queued (keeps Push subscription intact)
  if (registrationInstance && registrationInstance.waiting) {
    try {
      registrationInstance.waiting.postMessage({ type: 'SKIP_WAITING' });
    } catch {}
  }

  // 2. Clear only Scholario static asset caches (never touch auth, storage, or push registrations)
  if ('caches' in window) {
    try {
      await Promise.race([caches.keys().then(keys => Promise.all(
        keys.filter((k) => k.startsWith('scholario-cache-')).map((k) => caches.delete(k))
      )), new Promise<void>(resolve => setTimeout(resolve, 2500))]);
    } catch (err) {
      console.warn('[SW Registration] Failed clearing old asset caches:', err);
    }
  }

  // 3. Remember applied version in localStorage so banner will never reappear for it
  const targetVersion =
    (versionKey && versionKey.trim()) ||
    (recoveryUrl ? null : await fetchServerDeployVersion()) ||
    RUNNING_APP_VERSION;

  if (targetVersion && targetVersion !== 'dev') {
    safeLocalSet(APPLIED_VERSION_KEY, targetVersion);
  }
  safeLocalSet(LAST_UPDATE_TIME_KEY, String(Date.now()));

  // Preserve the chunk-recovery guard across normal update reloads.
  if (recoveryUrl) window.location.replace(recoveryUrl);
  else window.location.reload();
}

/**
 * Backwards-compatible alias for performFullUpdateAndReload.
 */
export async function applyUpdateAndReload(): Promise<void> {
  await performFullUpdateAndReload();
}

/**
 * Checks for a genuinely new deployment:
 * - Quietly updates the service worker in the background (no popup).
 * - Fetches /version.json and compares against RUNNING_APP_VERSION.
 * - Shows the popup ONLY if version differs AND `forceRefresh: true`
 *   AND the user hasn't already refreshed or dismissed that version.
 */
export async function checkForUpdates(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (isCheckingForUpdates) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  isCheckingForUpdates = true;

  try {
    // 1. Silently check for a newer service worker in the background
    if ('serviceWorker' in navigator && registrationInstance) {
      try {
        await registrationInstance.update();
      } catch {}
    }

    // 2. Compare server version.json against the running bundle's compiled version
    const info = await fetchServerDeployInfo();
    if (!info) return;

    // Ignore dev-to-dev or identical build versions
    if (info.version === RUNNING_APP_VERSION) {
      return;
    }

    // Minor commits (forceRefresh: false) update silently on the next natural reload
    if (!info.forceRefresh) {
      return;
    }

    // Major deploy (forceRefresh: true): prompt at most once per version
    triggerUpdatePrompt('major-deploy', info.version);
  } finally {
    isCheckingForUpdates = false;
  }
}

/**
 * Registers the root Service Worker and schedules controlled update checks:
 * once on app load, then once every 30 minutes.
 */
export function registerServiceWorker(): void {
  if (typeof window === 'undefined') return;

  // Catch stale dynamic-import chunk failures if a tab stays open across deploys
  window.addEventListener('unhandledrejection', (event) => {
    const error = event.reason;
    const msg = error?.message || String(error);
    if (
      msg.includes('Failed to fetch dynamically imported module') ||
      msg.includes('Importing a module script failed') ||
      msg.includes('error loading dynamically imported module') ||
      msg.includes('Loading chunk') ||
      msg.includes('Loading CSS chunk')
    ) {
      console.warn('[SW Registration] Chunk load rejection caught:', msg);
      fetchServerDeployInfo()
        .then((info) => {
          if (info && info.version !== RUNNING_APP_VERSION) {
            triggerUpdatePrompt('chunk-load-error', info.version);
          }
        })
        .catch(() => {});
    }
  });

  if (!hasInitializedVersionCheck) {
    hasInitializedVersionCheck = true;

    // Slow background check every 30 minutes (no aggressive focus/visibility polling)
    window.setInterval(() => {
      checkForUpdates();
    }, CHECK_INTERVAL_MS);
  }

  if (!('serviceWorker' in navigator)) {
    checkForUpdates();
    return;
  }

  const initSW = async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', {
        scope: '/',
        updateViaCache: 'none',
      });
      registrationInstance = reg;

      // Single version check on app load
      await checkForUpdates();
    } catch (err) {
      console.warn('[SW Registration] Failed to register service worker:', err);
      checkForUpdates();
    }
  };

  if (document.readyState === 'complete') {
    initSW();
  } else {
    window.addEventListener('load', initSW, { once: true });
  }
}
