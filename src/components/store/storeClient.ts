import { supabase } from '../../lib/supabase';
import { DEFAULT_ACADEMIC_CONFIG as config } from '../../lib/academicConfig';
import { books } from './catalog';
import { formatBookletPrice } from './bookletPolicy';
import { storeFetch } from './storeTransport';
export type Claim = {
  ref: string;
  secret: string;
  sku: string;
  status: string;
  amount?: number | null;
};
export type Order = {
  ref: string;
  sku: string;
  name: string;
  phone: string;
  status: string;
  tx: string;
  wallet: string;
  created: string;
  amount?: string | number | null;
};
export const accounts = config.paymentAccounts;
export const academy = config.whatsappNumber.replace(/^0/, '92');
export const contact = (sku: string, ref: string, amount?: number | null) =>
  'https://wa.me/' +
  academy +
  '?text=' +
  encodeURIComponent(
    'Assalamualaikum, I submitted payment proof for the ' +
      books.find((b) => b.sku === sku)?.title +
      ' booklet (PDF only' + (typeof amount === 'number' ? ', ' + formatBookletPrice(amount) : '') + '). Order ' +
      ref.slice(0, 12).toUpperCase() +
      '. Please verify my transfer and share the PDF.',
  );
export function randomKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
export function saved(): Claim[] {
  try {
    const rows = JSON.parse(
      sessionStorage.getItem('scholario.guest.orders.v2') || '[]',
    );
    return Array.isArray(rows)
      ? rows.filter(
          (x) =>
            x &&
            /^[a-f0-9]{64}$/.test(x.secret) &&
            /^[a-f0-9]{64}$/.test(x.ref),
        )
      : [];
  } catch {
    return [];
  }
}
export function remember(rows: Claim[]) {
  try {
    sessionStorage.setItem('scholario.guest.orders.v2', JSON.stringify(rows));
    return true;
  } catch {
    return false;
  }
}
export async function api(path: string, payload?: object, filename?: string, expected?: string) {
  const headers: Record<string, string> = {};
  if (payload) {
    const {data: {session}, error} = await supabase.auth.getSession();
    if (error) throw Error('Sign in again to verify your account.');
    if (expected !== undefined && (session?.user.id || '') !== expected)
      throw Error('Account changed. Reload the Store.');
    const token = session?.access_token;
    headers['X-Store-Account'] = session?.user.id || 'guest';
    if (token) {
      headers.Authorization = 'Bearer ' + token;
      const env = (import.meta as any).env;
      const anon = env.VITE_DATABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;
      if (anon) headers['X-Supabase-Anon-Key'] = anon;
    }
    if (!(payload instanceof FormData))
      headers['Content-Type'] = 'application/json';
  }
  const result = await storeFetch(path, {
    headers,
    method: payload ? 'POST' : 'GET',
    body:
      payload instanceof FormData
        ? payload
        : payload
          ? JSON.stringify(payload)
          : undefined,
    cache: 'no-store',
  });
  if (!result.ok) {
    const err = await result.json().catch(() => ({}));
    throw Error(err.error || 'Connection failed. Please retry.');
  }
  if (!filename) return result.json();
  const blob = await result.blob();
  if (!['application/pdf', 'image/jpeg', 'image/png'].includes(blob.type))
    throw Error('File unavailable.');
  const href = URL.createObjectURL(blob),
    a = document.createElement('a');
  a.href = href;
  a.download = filename + '.' + blob.type.split('/')[1];
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}
