import type { R2Bucket, KVNamespace } from '@cloudflare/workers-types';

export interface Env {
  NOTES_BUCKET: R2Bucket;
  AVATARS_BUCKET?: R2Bucket;
  CHAT_ATTACHMENTS?: R2Bucket;
  APK_BUCKET?: R2Bucket;
  R2_APK_BUCKET?: R2Bucket;
  BUCKET?: R2Bucket;
  PUBLIC_GUIDE_KV?: KVNamespace;
  PUBLIC_DOMAIN?: string;
  APK_PUBLIC_DOMAIN?: string;
  VITE_APK_PUBLIC_DOMAIN?: string;
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  VITE_DATABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  VITE_DATABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  /** Runtime-only secret for the Resend team that owns scholario.me. */
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
  FROM_EMAIL?: string;
  /** Runtime-only Supabase Send Email hook signing secret. Required by the endpoint. */
  SEND_EMAIL_HOOK_SECRET?: string;
  GEMINI_API_KEY?: string;
  GOOGLE_API_KEY?: string;
  VITE_GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  SCHOLARIO_PROVISIONING_SUPABASE_URL?: string;
  SCHOLARIO_PROVISIONING_SERVICE_KEY?: string;
  SCHOLARIO_PROVISIONING_OWNER_IDS?: string;
  SCHOLARIO_PROVISIONING_PASSWORD_KEY?: string;
  SCHOLARSHIP_ADMIN_EMAIL?: string;
}
