import { createClient } from '@supabase/supabase-js';
import type { Env } from '../env';

export class SageAccessError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const unavailable = () => new SageAccessError(503, 'Sage account access temporarily unavailable. Please retry.');
const unauthenticated = () => new SageAccessError(401, 'Please sign in to use Sage.');
const forbidden = () => new SageAccessError(403, 'Sage is unavailable for this account.');
const validId = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
type ClientFactory = (url: string, key: string, options?: any) => any;
export type SageActor = { id: string; role: 'student'|'teacher'|'admin'; fullName: string; db: any };

export function createSageAccess(connect: ClientFactory = createClient) {
  return async (request: Request, env: Env|Record<string, unknown>, requestedRole?: unknown, privilegedAdmin = true): Promise<SageActor> => {
    const token = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') || '')?.[1];
    if (!token) throw unauthenticated();
    const runtime = env as Record<string, unknown>;
    const base = String(runtime.SCHOLARIO_PROVISIONING_SUPABASE_URL || runtime.SUPABASE_URL || runtime.VITE_SUPABASE_URL || runtime.VITE_DATABASE_URL || '');
    const anon = String(runtime.SUPABASE_ANON_KEY || runtime.VITE_SUPABASE_ANON_KEY || runtime.VITE_DATABASE_ANON_KEY || '');
    const service = String(runtime.SUPABASE_SERVICE_ROLE_KEY || runtime.SCHOLARIO_PROVISIONING_SERVICE_KEY || '');
    let url: URL;
    try { url = new URL(base); } catch { throw unavailable(); }
    // Production currently has only the trusted service API key. Supabase applies
    // RLS according to the explicit verified user's Authorization bearer, not apikey.
    const apiKey = anon || service;
    if (url.protocol !== 'https:' || url.pathname !== '/' || url.username || url.password || url.search || url.hash || !apiKey) throw unavailable();
    // Never allow a configured API key to double as a user access token.
    if (token === service || token === anon) throw unauthenticated();
    const config = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
    const userDb = connect(url.origin, apiKey, { auth: config, global: { headers: { Authorization: 'Bearer ' + token } } });
    const account = await userDb.auth.getUser(token);
    if (account.error || !validId(account.data?.user?.id)) throw unauthenticated();
    const id = account.data.user.id;
    const profile = await userDb.from('profiles').select('id,role,full_name').eq('id', id).maybeSingle();
    if (profile.error) throw unavailable();
    const storedRole = String(profile.data?.role || '').toLowerCase();
    if (profile.data?.id !== id || !['student','teacher','admin','super_admin'].includes(storedRole)) throw forbidden();
    const role = storedRole === 'super_admin' ? 'admin' : storedRole as SageActor['role'];
    if (requestedRole !== undefined && requestedRole !== role && !(storedRole === 'super_admin' && requestedRole === 'super_admin')) throw forbidden();
    // Do not create a privileged connection before verified admin identity.
    if (role === 'admin' && privilegedAdmin && !service) throw unavailable();
    const db = role === 'admin' && privilegedAdmin ? connect(url.origin, service, { auth: config }) : userDb;
    return { id, role, fullName: typeof profile.data?.full_name === 'string' ? profile.data.full_name : '', db };
  };
}
export const resolveSageActor = createSageAccess();
export function sageAccessResponse(err: unknown): Response {
  const error = err instanceof SageAccessError ? err : unavailable();
  return Response.json({ error: error.message }, { status: error.status, headers: { 'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff' } });
}
