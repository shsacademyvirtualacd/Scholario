import type { Claim } from './storeClient';
/** A single failed guest order must not hide other independently verified orders.
 * Only retain the matching prior in-memory verified claim, never trust a saved
 * claim's client-provided status after a failed verification.
 */
export function mergeGuestClaimRefresh(
  keys: Claim[], results: PromiseSettledResult<Claim>[], previous: Claim[],
): Claim[] {
  return results.flatMap((result, index) => {
    const key = keys[index];
    if (!key) return [];
    if (result.status === 'fulfilled') return [result.value];
    return previous.filter(claim => claim.ref === key.ref && claim.secret === key.secret);
  });
}
