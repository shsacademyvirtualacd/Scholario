import { createClient } from '@supabase/supabase-js';
import type { Database } from '../types/database';
import { trackedFetch } from '../utils/requestTracker';

function sanitizeSupabaseUrl(rawUrl?: string): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (
    trimmed.includes('[') ||
    trimmed.includes(']') ||
    trimmed.includes('YOUR_PROJECT_REF') ||
    trimmed.includes('your-project') ||
    trimmed.includes('placeholder') ||
    trimmed.includes('example.com') ||
    trimmed.includes('<')
  ) {
    return '';
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
  } catch {}
  return '';
}

const rawUrl =
  ((import.meta as any).env?.VITE_DATABASE_URL as string) ||
  ((import.meta as any).env?.VITE_SUPABASE_URL as string) ||
  '';
const rawKey =
  ((import.meta as any).env?.VITE_DATABASE_ANON_KEY as string) ||
  ((import.meta as any).env?.VITE_SUPABASE_ANON_KEY as string) ||
  '';

const isPlaceholderKey =
  !rawKey ||
  rawKey.includes('your_') ||
  rawKey.includes('your-') ||
  rawKey.includes('placeholder') ||
  rawKey.includes('[');
const validUrl = sanitizeSupabaseUrl(rawUrl);

export const isSupabaseConfigured = Boolean(validUrl && !isPlaceholderKey);

const supabaseUrl = validUrl || 'https://placeholder-domain.supabase.co';
const supabaseAnonKey = isPlaceholderKey ? 'placeholder-anon-key' : rawKey;

if (!isSupabaseConfigured) {
  console.log(
    '[Scholario] Notice: Supabase credentials not configured. Running in offline/mock-safe mode.'
  );
}

// Record only email-link routes before the SDK consumes an old callback fragment.
export const initialEmailLinkUrl = typeof window !== 'undefined' &&
  ['/auth/confirm', '/reset-password'].includes(window.location.pathname)
    ? new URL(window.location.href)
    : undefined;

const supabaseFetch: typeof fetch = async (input, init) => {
  // Bound email verification waits without timing out unrelated data or OAuth calls.
  if (typeof input !== 'string' || !input.endsWith('/auth/v1/verify') || init?.method !== 'POST') {
    return trackedFetch(input, init);
  }

  const controller = new AbortController();
  const original = init?.signal;
  const forwardAbort = () => controller.abort(original?.reason);
  if (original?.aborted) forwardAbort();
  else original?.addEventListener('abort', forwardAbort, { once: true });
  const timer = setTimeout(
    () => controller.abort(new DOMException('Email verification timed out', 'TimeoutError')),
    15_000,
  );
  try {
    return await trackedFetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    original?.removeEventListener('abort', forwardAbort);
  }
};

export const supabase = createClient<Database>(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
  global: {
    fetch: supabaseFetch,
  },
});

export default supabase;


// Best effort only: unload cannot guarantee delivery. The server's own
// question and paper deadlines remain authoritative when this never arrives.
export function sendLiveExamLeave(token: string, seat: string, question?: number, answer?: string) {
  return fetch(supabaseUrl + '/rest/v1/rpc/sch_live_exam', {
    method: 'POST', keepalive: true,
    headers: { apikey: supabaseAnonKey, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ operation: 'leave', seat_id: seat, question_no: question ?? null, answer_text: answer ?? null }),
  });
}
