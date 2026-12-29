import React from 'react';
import { performFullUpdateAndReload } from '../lib/serviceWorkerRegistration';

export const CHUNK_RELOAD_STORAGE_KEY = 'scholario_chunk_reload_done';
const MANUAL_RECOVERY_KEY = 'scholario_chunk_manual_recovery';
const RECOVERY_PARAM = '__scholario_recovery';

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const value = error as { message?: string; name?: string };
  const msg = value.message || String(error);
  return /failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|loading (css )?chunk|dynamically imported module/i.test(msg) ||
    (msg.includes('/assets/') && msg.includes('.js'));
}

function pathKey(): string {
  return window.location.pathname;
}

// Keep the recovery guard across reloads, even when another lazy import succeeds.
// The URL marker also protects browsers that deny sessionStorage.
const attempted = new Set<string>();

function hasAttempted(key: string, marker: string): boolean {
  const path = pathKey();
  const urlMarker = new URL(window.location.href).searchParams.get(RECOVERY_PARAM);
  if (attempted.has(key + path) || urlMarker === marker || urlMarker === 'manual') return true;
  try { return window.sessionStorage.getItem(key) === path; } catch { return false; }
}

function recordAttempt(key: string): void {
  const path = pathKey();
  attempted.add(key + path);
  try { window.sessionStorage.setItem(key, path); } catch {}
}

export function canManuallyRecoverChunk(): boolean {
  return !hasAttempted(MANUAL_RECOVERY_KEY, 'manual');
}

export async function recoverChunkOnce(manual = false): Promise<boolean> {
  const key = manual ? MANUAL_RECOVERY_KEY : CHUNK_RELOAD_STORAGE_KEY;
  const marker = manual ? 'manual' : 'auto';
  if (hasAttempted(key, marker)) return false;
  recordAttempt(key);
  // A distinct navigation URL bypasses a retained stale HTML response. Keep
  // real query parameters and the fragment intact.
  const url = new URL(window.location.href);
  url.searchParams.set(RECOVERY_PARAM, marker);
  url.searchParams.set('__scholario_reload', String(Date.now()));
  await performFullUpdateAndReload(undefined, url.href);
  return true;
}

export function lazyWithRetry<T extends React.ComponentType<any>>(
  componentImport: () => Promise<{ default: T }>,
  _chunkName = 'chunk'
): React.LazyExoticComponent<T> {
  return React.lazy(componentImport);
}

export default lazyWithRetry;
