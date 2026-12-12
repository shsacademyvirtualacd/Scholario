import { initialEmailLinkUrl, supabase } from '../../lib/supabase';
import { parseEmailLink, resolveEmailLink, type EmailLinkType } from './emailLinkResult';

export function consumeEmailLink(expected: EmailLinkType) {
  const url = new URL(window.location.href);
  const path = url.pathname;
  let link = parseEmailLink(url);
  if (!link.accessToken && !link.error && !link.tokenHash && initialEmailLinkUrl?.pathname === path) {
    const original = parseEmailLink(initialEmailLinkUrl);
    if (original.accessToken || original.error) link = original;
  }
  // The SDK may need the original URL until it finishes initializing a legacy session.
  return resolveEmailLink(expected, link, supabase.auth).finally(() => {
    if (window.location.pathname === path && (window.location.href === url.href || !window.location.hash) &&
        (link.tokenHash || link.accessToken || link.error)) {
      window.history.replaceState(window.history.state, '', path);
    }
    if (initialEmailLinkUrl?.pathname === path) {
      initialEmailLinkUrl.search = '';
      initialEmailLinkUrl.hash = '';
    }
  });
}
