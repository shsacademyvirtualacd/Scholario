import { mapAuthError } from '../../utils/authErrors';

export type EmailLinkType = 'signup' | 'recovery';
type LinkSession = { access_token: string; user: { id: string } };
type LinkResponse = Promise<{ data: { session: LinkSession | null }; error: unknown }>;
type LinkVerifier = {
  verifyOtp: (credentials: { token_hash: string; type: EmailLinkType }) => LinkResponse;
  getSession: () => LinkResponse;
};

export type EmailLinkOutcome = { userId: string; error?: never } | { userId?: never; error: string };

const invalidLink = 'This link is invalid, expired, or already used. Please request a new one.';

export function parseEmailLink(url: URL) {
  const hash = new URLSearchParams(url.hash.slice(1));
  const param = (name: string) => hash.get(name) ?? url.searchParams.get(name);
  return {
    tokenHash: param('token_hash') ?? param('token'),
    accessToken: hash.get('access_token'),
    type: param('type'),
    error: param('error_code') ?? param('error'),
  };
}

export async function resolveEmailLink(
  expected: EmailLinkType,
  link: ReturnType<typeof parseEmailLink>,
  auth: LinkVerifier,
): Promise<EmailLinkOutcome> {
  try {
    if (link.error || link.type !== expected) return { error: invalidLink };

    if (link.tokenHash) {
      const { data, error } = await auth.verifyOtp({ token_hash: link.tokenHash, type: expected });
      if (error) return { error: mapAuthError(error).message };
      return data.session ? { userId: data.session.user.id } : { error: invalidLink };
    }
    if (link.accessToken) {
      // For old Supabase callbacks, recognize only the SDK session established
      // for this link, not an unrelated existing session.
      const { data, error } = await auth.getSession();
      if (error) return { error: mapAuthError(error).message };
      if (data.session?.access_token === link.accessToken) {
        return { userId: data.session.user.id };
      }
    }
    return { error: invalidLink };
  } catch (error) {
    return { error: mapAuthError(error).message };
  }
}
