import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { clientCache } from '@/lib/client-cache';

type Options = {
  /** How long cached data counts as fresh (ms). Fresh data is shown with no request at all. Default 60 s. */
  ttl?: number;
  /** Do not fetch (for example while a required value is missing). */
  skip?: boolean;
};

/**
 * Stale-while-revalidate query keyed by a string.
 *
 *  - Come back to a page you already opened: data is on screen instantly, no spinner.
 *    If it is older than `ttl` it is refreshed quietly in the background.
 *  - Change the key (next page, new search): the previous result stays on screen, marked `placeholder`,
 *    until the new one arrives, so a table never blanks out.
 *  - `mutate()` drops this key's cache and refetches. After a write, call `clientCache.invalidatePrefix(...)`.
 *
 * Unlike useData, the data shown always belongs to the CURRENT key (or is explicitly a placeholder).
 */
export function useCachedQuery<T>(key: string | null, fetcher: () => Promise<T>, options: Options = {}) {
  const { ttl = 60_000, skip = false } = options;
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const previous = useRef<T | undefined>(undefined);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState('');

  const own = key ? clientCache.getStale<T>(key) : undefined;
  if (own !== undefined) previous.current = own;

  const run = useCallback(async () => {
    if (!key) return;
    setFetching(true);
    try {
      const data = await fetcherRef.current();
      clientCache.set(key, data);
      setError('');
      rerender();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setFetching(false);
    }
  }, [key]);

  useEffect(() => {
    if (skip || !key) return;
    if (clientCache.get<T>(key, ttl) !== undefined) return; // fresh: nothing to do
    void run();                                              // missing or stale: fetch (stale stays visible)
  }, [key, ttl, skip, run]);

  const data = own ?? previous.current;
  return {
    data,
    /** Showing the previous key's data while this key loads. */
    placeholder: own === undefined && data !== undefined,
    /** No data at all yet. Show a skeleton. */
    loading: data === undefined && !error,
    /** A request is in flight (use for a subtle indicator when data is already on screen). */
    fetching,
    error: data === undefined ? error : '',
    mutate: useCallback(() => { if (key) clientCache.invalidate(key); void run(); }, [key, run]),
  };
}

/** Drop every cached cooperative query. Call after any change that affects them. */
export function invalidateCoopCache() {
  clientCache.invalidatePrefix('coop:');
}
