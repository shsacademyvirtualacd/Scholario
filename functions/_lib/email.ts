const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const DEFAULT_FROM = 'Scholario <no-reply@scholario.me>';
const DEFAULT_REPLY_TO = 'support@scholario.me';

export interface EmailEnv {
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
  FROM_EMAIL?: string;
}

export interface SendTransactionalEmailInput {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  idempotencyKey?: string;
  timeoutMs?: number;
}

export type SendTransactionalEmailResult =
  | { ok: true; messageId: string }
  | {
      ok: false;
      status: number;
      code: string;
      message: string;
      retryAfter?: string;
    };

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizeEmailAddress(value: unknown): string {
  const email = typeof value === 'string' ? value.trim() : '';
  return email.length <= 254 && /^[^\s@<>,;]+@[^\s@<>,;.]+(?:\.[^\s@<>,;.]+)+$/.test(email)
    ? email
    : '';
}

export function resolveResendConfig(env: EmailEnv): {
  apiKey: string;
  from: string;
  fromEmail: string;
} | null {
  const apiKey = typeof env.RESEND_API_KEY === 'string' ? env.RESEND_API_KEY.trim() : '';
  const rawFrom =
    (typeof env.RESEND_FROM === 'string' && env.RESEND_FROM.trim()) ||
    (typeof env.FROM_EMAIL === 'string' && env.FROM_EMAIL.trim()) ||
    DEFAULT_FROM;

  const match = /^(?:[^<>\r\n]+\s<([^<>]+)>|([^<>]+))$/.exec(rawFrom);
  const fromEmail = normalizeEmailAddress(match?.[1] || match?.[2]);
  if (!apiKey || !fromEmail || !fromEmail.toLowerCase().endsWith('@scholario.me')) {
    return null;
  }

  return { apiKey, from: rawFrom, fromEmail };
}

export async function sendTransactionalEmail(
  env: EmailEnv,
  input: SendTransactionalEmailInput
): Promise<SendTransactionalEmailResult> {
  const cfg = resolveResendConfig(env);
  if (!cfg) {
    console.error('email_service.configuration_error', {
      missingApiKey: !env.RESEND_API_KEY?.trim(),
    });
    return {
      ok: false,
      status: 503,
      code: 'EMAIL_NOT_CONFIGURED',
      message: 'Email delivery is not configured on the server.',
    };
  }

  const recipients = (Array.isArray(input.to) ? input.to : [input.to])
    .map((addr) => normalizeEmailAddress(addr))
    .filter(Boolean);

  if (recipients.length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_RECIPIENT',
      message: 'A valid recipient email address is required.',
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${cfg.apiKey}`,
  };
  if (input.idempotencyKey) {
    headers['Idempotency-Key'] = input.idempotencyKey;
  }

  try {
    const provider = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(input.timeoutMs ?? 8000),
      headers,
      body: JSON.stringify({
        from: cfg.from,
        to: recipients,
        reply_to: normalizeEmailAddress(input.replyTo) || DEFAULT_REPLY_TO,
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
    });

    const result = (await provider.json().catch(() => null)) as Record<string, unknown> | null;
    if (!provider.ok) {
      const known = new Set([
        'validation_error',
        'invalid_api_key',
        'missing_api_key',
        'restricted_api_key',
        'invalid_from_address',
        'rate_limit_exceeded',
        'daily_quota_exceeded',
        'monthly_quota_exceeded',
        'invalid_idempotent_request',
        'concurrent_idempotent_requests',
        'application_error',
      ]);
      const rawCode = typeof result?.name === 'string' ? result.name.trim() : '';
      const reason = known.has(rawCode) ? rawCode : 'provider_error';
      console.warn('email_service.provider_rejected', {
        status: provider.status,
        reason,
      });

      if (provider.status === 429) {
        return {
          ok: false,
          status: 429,
          code: 'RATE_LIMITED',
          message: 'Email sending is temporarily rate limited. Please try again shortly.',
          retryAfter: provider.headers.get('Retry-After') || '2',
        };
      }
      if (provider.status >= 500 || rawCode === 'concurrent_idempotent_requests') {
        return {
          ok: false,
          status: 503,
          code: 'PROVIDER_UNAVAILABLE',
          message: 'Email provider is temporarily unavailable. Please retry in a moment.',
          retryAfter: '2',
        };
      }
      return {
        ok: false,
        status: 502,
        code: reason.toUpperCase(),
        message: 'Email provider rejected the message. Verify Resend domain and API key.',
      };
    }

    const messageId = typeof result?.id === 'string' ? result.id.trim() : '';
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(messageId)) {
      console.warn('email_service.provider_invalid_response', { status: provider.status });
      return {
        ok: false,
        status: 502,
        code: 'INVALID_PROVIDER_RESPONSE',
        message: 'Email provider did not return a valid message ID.',
      };
    }

    console.info('email_service.provider_accepted', { status: provider.status, messageId });
    return { ok: true, messageId };
  } catch {
    console.warn('email_service.provider_unavailable');
    return {
      ok: false,
      status: 503,
      code: 'PROVIDER_TIMEOUT',
      message: 'Email sending timed out or could not reach the provider.',
      retryAfter: '2',
    };
  }
}

export function buildScholarioEmailLayout(options: {
  heading: string;
  greetingName?: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
}): string {
  const greeting = options.greetingName?.trim()
    ? `<p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;">Assalamu Alaikum ${escapeHtml(options.greetingName.trim())},</p>`
    : `<p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;">Assalamu Alaikum,</p>`;

  const buttonHtml =
    options.ctaLabel && options.ctaUrl
      ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px 0;">
          <tr>
            <td style="border-radius:10px;background:#F4C430;">
              <a href="${escapeHtml(options.ctaUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:700;color:#111111;text-decoration:none;border-radius:10px;">
                ${escapeHtml(options.ctaLabel)}
              </a>
            </td>
          </tr>
        </table>
        <p style="margin:0 0 18px 0;font-size:12px;line-height:1.5;color:#737373;word-break:break-all;">
          If the button does not work, copy and paste this link into your browser:<br />
          <a href="${escapeHtml(options.ctaUrl)}" style="color:#111111;text-decoration:underline;">${escapeHtml(options.ctaUrl)}</a>
        </p>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(options.heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F5F5F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111111;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F5F5F5;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#FFFFFF;border-radius:16px;border:1px solid #E5E5E5;overflow:hidden;box-shadow:0 4px 12px rgba(0,0,0,0.04);">
          <tr>
            <td style="background-color:#111111;padding:24px 32px;border-bottom:4px solid #F4C430;">
              <span style="font-size:22px;font-weight:800;letter-spacing:-0.02em;color:#FFFFFF;">Scholario</span>
              <span style="font-size:13px;font-weight:600;color:#F4C430;margin-left:8px;">· SHS Virtual Academy</span>
            </td>
          </tr>
          <tr>
            <td style="padding:30px 32px;">
              <h1 style="margin:0 0 14px 0;font-size:21px;font-weight:800;color:#111111;line-height:1.3;">
                ${escapeHtml(options.heading)}
              </h1>
              ${greeting}
              <div style="font-size:14px;line-height:1.65;color:#262626;margin:0 0 22px 0;">
                ${options.bodyHtml}
              </div>
              ${buttonHtml}
              <p style="margin:0;font-size:12px;line-height:1.5;color:#737373;">
                ${escapeHtml(options.footerNote || 'If you need help, reply to support@scholario.me.')}
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#FAFAFA;padding:18px 32px;border-top:1px solid #EEEEEE;text-align:center;">
              <p style="margin:0;font-size:12px;color:#737373;">
                SHS Virtual Academy · <a href="https://scholario.me" style="color:#111111;font-weight:600;text-decoration:none;">scholario.me</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();
}
