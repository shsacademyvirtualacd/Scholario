const readable = new Set(['catalog', 'access', 'mine', 'status']);
type StoreFetchOptions = { headers?: Record<string,string>; method?: string; body?: FormData | string; cache?: "no-store" };
export async function storeFetch(path: string, init: StoreFetchOptions, fetcher = fetch, delay: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  const safeRead = readable.has(path.split('?')[0]);
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetcher('/api/store/' + path, init);
      if (safeRead && attempt === 0 && [502, 503, 504].includes(response.status)) {
        await response.body?.cancel().catch(() => undefined);
        await delay(350);
        continue;
      }
      return response;
    } catch (error) {
      if (!safeRead || attempt > 0) {
        if (error instanceof TypeError) throw new Error('Store connection interrupted. Please retry.');
        throw error;
      }
      await delay(350);
    }
  }
}
