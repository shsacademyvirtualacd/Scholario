import type { EventContext } from '@cloudflare/workers-types';
import type { Env } from '../env';

/**
 * Supabase Send Email Auth Hook Handler (Cloudflare Pages Function)
 * ─────────────────────────────────────────────────────────────────────────────
 * Receives webhook POST when Supabase needs to dispatch an auth email.
 * Verifies standard-webhooks HMAC-SHA256 signature using the Web Crypto API.
 * Constructs the Supabase verify link and dispatches branded email via Resend API.
 */

const encoder = new TextEncoder();
const MAX_BODY_BYTES = 24 * 1024;
const HOOK_WINDOW_SECONDS = 300;

function decodeBase64(value: string) {
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
}

async function readBody(request: Request) {
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) throw new Error();
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let total = 0;
  let raw = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return raw + decoder.decode();
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      void reader.cancel().catch(() => {});
      throw new Error();
    }
    raw += decoder.decode(value, { stream: true });
  }
}

async function getSigningKeys(config: string) {
  // Supabase uses the Standard Webhooks prefix; also allow the decoded setting
  // expressed as raw base64 and the documented pipe-delimited rotation format.
  return Promise.all(config.split('|').map(value => {
    const raw = value.trim().replace(/^(?:v1,)?whsec_/, '');
    if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(raw)) throw new Error();
    const bytes = decodeBase64(raw);
    if (bytes.length < 16) throw new Error();
    return crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  }));
}

async function verifyWebhook(raw: string, headers: Headers, keys: CryptoKey[]) {
  const id = headers.get('webhook-id');
  const timestamp = headers.get('webhook-timestamp');
  const signatures = headers.get('webhook-signature');
  if (!id || !/^[A-Za-z0-9_-]{1,200}$/.test(id) || !timestamp ||
      !/^\d{1,12}$/.test(timestamp) || !signatures ||
      Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > HOOK_WINDOW_SECONDS) return null;

  const body = encoder.encode(`${id}.${timestamp}.${raw}`);
  for (const item of signatures.split(/\s+/)) {
    if (!/^v1,[A-Za-z0-9+/]{43}=$/.test(item)) continue;
    const signature = decodeBase64(item.slice(3));
    for (const key of keys) {
      if (await crypto.subtle.verify('HMAC', key, signature, body)) return id;
    }
  }
  return null;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

// Generate branded HTML email templates
function buildEmailTemplate(params: {
  actionType: string;
  recipientName: string;
  confirmLink: string;
  token?: string;
}): { subject: string; html: string; text: string } {
  const { actionType, recipientName, confirmLink, token } = params;

  let subject = 'Security notification from Scholario';
  let heading = 'Scholario LMS';
  let message = 'You requested an authentication action.';
  let buttonText = 'Continue';
  let showButton = true;
  let codeDisplay = '';

  switch (actionType) {
    case 'signup':
      subject = 'Verify your email for Scholario';
      heading = 'Verify Your Email';
      message = `Hello ${recipientName || 'Student'}, thank you for signing up for Scholario at SHS Virtual Academy. Please confirm your email address to activate your account.`;
      buttonText = 'Verify Email Address';
      if (token && /^\d{6,10}$/.test(token)) {
        message += ' If the button does not work, enter the one-time email verification code on the Scholario email confirmation page.';
        codeDisplay = token;
      }
      break;

    case 'recovery':
      subject = 'Reset your Scholario password';
      heading = 'Reset Your Password';
      message = `Hello ${recipientName || 'Student'}, we received a request to reset the password for your Scholario account. Click the button below to choose a new password.`;
      buttonText = 'Reset Password';
      if (token && /^\d{6,10}$/.test(token)) {
        message += ' If the link does not open the form, use the one-time reset code in this email on the Scholario reset page.';
        codeDisplay = token;
      }
      break;

    case 'magiclink':
      subject = 'Your magic sign-in link for Scholario';
      heading = 'Sign In to Scholario';
      message = `Hello ${recipientName || 'Student'}, click the button below to instantly sign in to your Scholario account.`;
      buttonText = 'Sign In to Scholario';
      break;

    case 'email_change':
    case 'email_change_new':
    case 'email_change_current':
      subject = 'Confirm your new email address for Scholario';
      heading = 'Confirm Email Change';
      message = `Hello ${recipientName || 'there'}, please click below to confirm the email address update for your Scholario account.`;
      buttonText = 'Confirm New Email';
      break;

    case 'invite':
      subject = 'You have been invited to Scholario';
      heading = 'Welcome to Scholario';
      message = `Hello ${recipientName || 'Student'}, you have been invited to join Scholario at SHS Virtual Academy. Click below to accept the invitation and set up your account.`;
      buttonText = 'Accept Invitation';
      break;

    case 'reauthentication':
      subject = 'Your Scholario verification code';
      heading = 'Verification Code';
      message = `Your verification code is shown below.`;
      showButton = false;
      codeDisplay = token || '';
      break;

    default:
      subject = 'Scholario security notification';
      heading = 'Authentication Notification';
      message = `Please click the button below to proceed with your authentication request on Scholario.`;
      buttonText = 'Confirm Request';
  }

  const codeLabel = actionType === 'recovery' ? 'One-time reset code'
    : actionType === 'signup' ? 'One-time email verification code' : 'Verification Code';

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${subject}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #0d0d0d; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #e5e5e5; -webkit-font-smoothing: antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color: #0d0d0d; padding: 40px 16px;">
    <tr>
      <td align="center">
        <!-- Main Card -->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width: 520px; background-color: #141416; border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 20px; overflow: hidden; box-shadow: 0 20px 40px rgba(0, 0, 0, 0.6);">
          
          <!-- Header Banner with Brand Gold Accent -->
          <tr>
            <td style="padding: 32px 32px 24px 32px; border-bottom: 1px solid rgba(255, 255, 255, 0.06); text-align: left;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td>
                    <div style="display: inline-block; background-color: rgba(244, 196, 48, 0.15); border: 1px solid rgba(244, 196, 48, 0.3); border-radius: 10px; padding: 6px 14px; margin-bottom: 16px;">
                      <span style="color: #F4C430; font-size: 11px; font-weight: 800; letter-spacing: 1.5px; text-transform: uppercase;">SCHOLARIO</span>
                    </div>
                    <h1 style="margin: 0; font-size: 24px; font-weight: 800; color: #ffffff; letter-spacing: -0.5px;">${heading}</h1>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Body Content -->
          <tr>
            <td style="padding: 32px 32px 28px 32px;">
              <p style="margin: 0 0 24px 0; font-size: 15px; line-height: 1.6; color: #cccccc;">
                ${escapeHtml(message)}
              </p>

              ${
                showButton
                  ? `
              <!-- CTA Button -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin: 28px 0 24px 0;">
                <tr>
                  <td align="center">
                    <a href="${escapeHtml(confirmLink)}" target="_blank" style="display: inline-block; background: linear-gradient(135deg, #F4C430 0%, #D4A017 100%); color: #111111; font-size: 14px; font-weight: 800; text-decoration: none; padding: 14px 32px; border-radius: 12px; box-shadow: 0 4px 14px rgba(244, 196, 48, 0.35); text-align: center; letter-spacing: 0.2px;">
                      ${buttonText}
                    </a>
                  </td>
                </tr>
              </table>

              <!-- Plain Link Fallback -->
              <div style="background-color: rgba(255, 255, 255, 0.03); border: 1px solid rgba(255, 255, 255, 0.05); border-radius: 10px; padding: 12px; margin-top: 24px; word-break: break-all;">
                <p style="margin: 0 0 6px 0; font-size: 11px; font-weight: bold; color: #888888; text-transform: uppercase; letter-spacing: 0.5px;">Button not working? Copy and paste this link:</p>
                <a href="${escapeHtml(confirmLink)}" style="font-size: 11px; color: #F4C430; text-decoration: underline; line-height: 1.4;">${escapeHtml(confirmLink)}</a>
              </div>
              `
                  : ''
              }

              ${
                codeDisplay
                  ? `
              <!-- One-time Code Display -->
              <div style="background-color: rgba(244, 196, 48, 0.08); border: 1px solid rgba(244, 196, 48, 0.25); border-radius: 14px; padding: 20px; text-align: center; margin: 24px 0;">
                <p style="margin: 0 0 6px; color: #cccccc; font-size: 12px; font-weight: bold;">${codeLabel}</p>
                <span style="font-size: 34px; font-weight: 900; letter-spacing: 8px; color: #F4C430; font-family: monospace;">${escapeHtml(codeDisplay)}</span>
              </div>
              `
                  : ''
              }

              <!-- Security Notice -->
              <p style="margin: 28px 0 0 0; font-size: 12px; line-height: 1.5; color: #777777; border-top: 1px solid rgba(255, 255, 255, 0.06); padding-top: 20px;">
                <strong>Security Notice:</strong> This ${showButton ? 'link' : 'code'} is for one-time use. If you did not make this request, you can safely ignore this email; your account remains secure.
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding: 24px 32px; background-color: #0f0f11; border-top: 1px solid rgba(255, 255, 255, 0.04); text-align: center;">
              <p style="margin: 0 0 6px 0; font-size: 12px; font-weight: bold; color: #888888;">
                Scholario · <a href="https://scholario.me" style="color: #F4C430; text-decoration: none;">scholario.me</a>
              </p>
              <p style="margin: 0; font-size: 11px; color: #555555; line-height: 1.4;">
                Need help? Contact <a href="mailto:support@scholario.me" style="color: #888888; text-decoration: underline;">support@scholario.me</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();

  const text = `
${heading}
========================================

${message}

${showButton ? `Link: ${confirmLink}\n\n` : ''}${codeDisplay ? `${codeLabel}: ${codeDisplay}\n\n` : ''}
If you did not request this email, you can safely ignore it.

--
Scholario (https://scholario.me)
Support: support@scholario.me
  `.trim();

  return { subject, html, text };
}

const SUPPORTED_AUTH_ACTION_TYPES = new Set([
  'signup', 'recovery', 'invite', 'magiclink', 'email_change',
  'email_change_new', 'email_change_current', 'reauthentication',
]);
const SITE = 'https://scholario.me';
const SUPPORT = 'support@scholario.me';
const responseHeaders = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

type EmailHookEnv = Pick<Env, 'SEND_EMAIL_HOOK_SECRET' | 'RESEND_API_KEY' | 'RESEND_FROM' | 'SUPABASE_URL' | 'VITE_SUPABASE_URL' | 'SCHOLARIO_PROVISIONING_SUPABASE_URL' | 'VITE_DATABASE_URL'>;
type JsonRecord = Record<string, unknown>;
type Delivery = { email: string; tokenHash: string; token: string };

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {};
}

function string(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function emailAddress(value: unknown) {
  const email = string(value);
  return email.length <= 254 && /^[^\s@<>,;]+@[^\s@<>,;.]+(?:\.[^\s@<>,;.]+)+$/.test(email) ? email : '';
}

function errorResponse(status: number, message: string, retryAfter?: string) {
  const headers = new Headers(responseHeaders);
  if (retryAfter) headers.set('Retry-After', /^\d{1,5}$/.test(retryAfter) ? retryAfter : '2');
  return Response.json({ error: { http_code: status, message } }, { status, headers });
}

function projectOrigin(env: EmailHookEnv) {
  try {
    const rawUrl =
      env.SUPABASE_URL ||
      env.VITE_SUPABASE_URL ||
      env.SCHOLARIO_PROVISIONING_SUPABASE_URL ||
      env.VITE_DATABASE_URL ||
      '';
    const url = new URL(rawUrl);
    return url.protocol === 'https:' && !url.username && !url.password &&
      url.pathname === '/' && !url.search && !url.hash ? url.origin : null;
  } catch {
    return null;
  }
}

function linkFor(action: string, tokenHash: string, env: EmailHookEnv, redirect: unknown) {
  if (action === 'reauthentication') return '';
  if (action === 'signup' || action === 'recovery') {
    const path = action === 'signup' ? '/auth/confirm' : '/reset-password';
    const link = new URL(path, SITE);
    link.hash = new URLSearchParams({ token_hash: tokenHash, type: action }).toString();
    return link.href;
  }
  const origin = projectOrigin(env);
  if (!origin) return null;
  let destination = SITE;
  try {
    const url = new URL(string(redirect));
    if (url.origin === SITE && !url.username && !url.password) destination = url.href;
  } catch { /* Use the production origin for absent or unusable redirects. */ }
  const url = new URL('/auth/v1/verify', origin);
  url.search = new URLSearchParams({
    token: tokenHash,
    type: action.startsWith('email_change') ? 'email_change' : action,
    redirect_to: destination,
  }).toString();
  return url.href;
}

function deliveriesFor(action: string, user: JsonRecord, data: JsonRecord): Delivery[] {
  const current = emailAddress(user.email);
  const next = emailAddress(user.new_email);
  const hash = string(data.token_hash);
  const hashNew = string(data.token_hash_new);
  const token = string(data.token);
  const tokenNew = string(data.token_new);
  if (action.startsWith('email_change')) {
    // Supabase's field names are reversed for secure email change.
    const deliveries: Delivery[] = [];
    if (action !== 'email_change_new' && hashNew && token) {
      deliveries.push({ email: current, tokenHash: hashNew, token });
    }
    if (action !== 'email_change_current') {
      deliveries.push({ email: next, tokenHash: hash, token: tokenNew || token });
    }
    return deliveries;
  }
  return [{ email: current, tokenHash: hash, token }];
}

async function sendEmail(delivery: Delivery, link: string, action: string, recipientName: string,
                         from: string, apiKey: string, webhookId: string): Promise<Response | null> {
  const template = buildEmailTemplate({ actionType: action, recipientName, confirmLink: link, token: delivery.token });
  // Do not send the token, address, or webhook ID as metadata. A new resend
  // generates a new token; retries of one logical email keep the same key.
  const dedup = await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify([
    action, delivery.email, delivery.tokenHash || webhookId,
  ])));
  const key = 'scholario-auth/' + [...new Uint8Array(dedup)].map(n => n.toString(16).padStart(2, '0')).join('');
  try {
    const provider = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, 'Idempotency-Key': key },
      body: JSON.stringify({ from, to: [delivery.email], reply_to: SUPPORT, ...template }),
    });
    const result = record(await provider.json().catch(() => null));
    if (!provider.ok) {
      // Don't log arbitrary strings from the provider (which may include an address or key).
      const known = ['validation_error', 'invalid_api_key', 'missing_api_key', 'restricted_api_key',
        'invalid_from_address', 'rate_limit_exceeded', 'daily_quota_exceeded', 'monthly_quota_exceeded',
        'invalid_idempotent_request', 'concurrent_idempotent_requests', 'application_error'];
      const code = string(result.name);
      console.warn('auth_email.provider_rejected', { action, status: provider.status, reason: known.includes(code) ? code : 'provider_error' });
      if (provider.status === 429) {
        return errorResponse(429, 'Email sending is temporarily rate limited. Try again later.', provider.headers.get('Retry-After') || '2');
      }
      if (provider.status >= 500 || code === 'concurrent_idempotent_requests') {
        return errorResponse(503, 'Email sending is temporarily unavailable.', '2');
      }
      return errorResponse(502, 'Email provider did not accept the message.');
    }
    const messageId = string(result.id);
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(messageId)) {
      console.warn('auth_email.provider_invalid_response', { action, status: provider.status });
      return errorResponse(502, 'Email provider did not return a message ID.');
    }
    console.info('auth_email.provider_accepted', { action, status: provider.status, messageId });
    return null;
  } catch {
    console.warn('auth_email.provider_unavailable', { action });
    return errorResponse(503, 'Email sending is temporarily unavailable.', '2');
  }
}

export async function handleAuthEmail(request: Request, env: EmailHookEnv): Promise<Response> {
  if (request.method !== 'POST') {
    const response = errorResponse(405, 'Method not allowed, expected POST.');
    response.headers.set('Allow', 'POST');
    return response;
  }
  console.info('auth_email.invoked');
  let keys: CryptoKey[];
  try {
    keys = await getSigningKeys(env.SEND_EMAIL_HOOK_SECRET?.trim() || '');
  } catch {
    console.error('auth_email.configuration_error', { setting: 'SEND_EMAIL_HOOK_SECRET' });
    return errorResponse(503, 'Email sending is not configured.');
  }
  let raw: string;
  try {
    raw = await readBody(request);
  } catch {
    return errorResponse(400, 'Invalid email hook request.');
  }
  const webhookId = await verifyWebhook(raw, request.headers, keys).catch(() => null);
  console.info('auth_email.signature', { valid: Boolean(webhookId) });
  if (!webhookId) return errorResponse(401, 'Invalid webhook signature.');

  let payload: JsonRecord;
  try {
    payload = record(JSON.parse(raw));
  } catch {
    return errorResponse(400, 'Invalid email hook payload.');
  }
  const user = record(payload.user);
  const data = record(payload.email_data);
  const action = string(data.email_action_type);
  if (!SUPPORTED_AUTH_ACTION_TYPES.has(action)) {
    console.warn('auth_email.unsupported_action');
    return errorResponse(400, 'Unsupported email action.');
  }
  console.info('auth_email.action', { action });
  const deliveries = deliveriesFor(action, user, data);
  if (!deliveries.length || deliveries.some(d => !d.email || (action === 'reauthentication'
    ? !/^\d{6,10}$/.test(d.token)
    : !/^[a-zA-Z0-9_-]{16,256}$/.test(d.tokenHash)))) {
    console.warn('auth_email.invalid_payload', { action });
    return errorResponse(400, 'Missing or invalid email hook fields.');
  }
  const links = deliveries.map(d => linkFor(action, d.tokenHash, env, data.redirect_to));
  if (links.some(link => link === null)) {
    console.error('auth_email.configuration_error', { action, setting: 'SUPABASE_URL' });
    return errorResponse(503, 'Email sending is not configured.');
  }
  const apiKey = string(env.RESEND_API_KEY);
  const from = string(env.RESEND_FROM) || 'Scholario <no-reply@scholario.me>';
  const address = /^(?:[^<>\r\n]+\s<([^<>]+)>|([^<>]+))$/.exec(from);
  const fromEmail = emailAddress(address?.[1] || address?.[2]);
  if (!apiKey || !fromEmail.toLowerCase().endsWith('@scholario.me')) {
    console.error('auth_email.configuration_error', { action, setting: !apiKey ? 'RESEND_API_KEY' : 'RESEND_FROM' });
    return errorResponse(503, 'Email sending is not configured.');
  }
  const recipientName = string(record(user.user_metadata).full_name).slice(0, 120);
  // Sequential delivery also avoids a burst when confirming a secure email change.
  for (const [i, delivery] of deliveries.entries()) {
    const failure = await sendEmail(delivery, links[i]!, action, recipientName, from, apiKey, webhookId);
    if (failure) return failure;
  }
  return Response.json({}, { headers: responseHeaders });
}

export async function onRequestPost({ request, env }: EventContext<Env, string, unknown>): Promise<Response> {
  return handleAuthEmail(request, env);
}
