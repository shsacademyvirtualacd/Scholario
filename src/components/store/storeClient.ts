import { supabase } from '../../lib/supabase';
import { DEFAULT_ACADEMIC_CONFIG as config } from '../../lib/academicConfig';
import { books } from './catalog';
export type Claim = {
  ref: string;
  secret: string;
  sku: string;
  status: string;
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
};
export const accounts = config.paymentAccounts;
export const academy = config.whatsappNumber.replace(/^0/, '92');
export const contact = (sku: string, ref: string) =>
  'https://wa.me/' +
  academy +
  '?text=' +
  encodeURIComponent(
    'Assalamualaikum, I submitted payment proof for the Grade 9 ' +
      books.find((b) => b.sku === sku)?.name +
      ' booklet (PDF only, PKR 999). Order ' +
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
      localStorage.getItem('scholario.booklets.v1') || '[]',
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
    localStorage.setItem('scholario.booklets.v1', JSON.stringify(rows));
    return true;
  } catch {
    return false;
  }
}
export async function api(path: string, payload?: object, filename?: string) {
  const headers: Record<string, string> = {};
  if (payload) {
    const token = (await supabase.auth.getSession()).data.session?.access_token;
    if (token) {
      headers.Authorization = 'Bearer ' + token;
      const env = (import.meta as any).env;
      const anon = env.VITE_DATABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;
      if (anon) headers['X-Supabase-Anon-Key'] = anon;
    }
    if (!(payload instanceof FormData))
      headers['Content-Type'] = 'application/json';
  }
  const result = await fetch('/api/store/' + path, {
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
