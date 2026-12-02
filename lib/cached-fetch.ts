/**
 * Short-lived cache for read-only admin GET requests.
 *
 * Going back to a page inside the TTL returns the previous response instantly instead of waiting on the network again.
 * Only use it for pages that never write data. Pages that mutate should use useCachedQuery and invalidate explicitly.
 */
type Entry = { at: number; status: number; body: string };
const store = new Map<string, Entry>();
const MAX_ENTRIES = 100;

export async function cachedFetch(url: string, ttlMs = 30_000): Promise<Response> {
  const hit = store.get(url);
  if (hit && Date.now() - hit.at < ttlMs) {
    return new Response(hit.body, { status: hit.status, headers: { 'Content-Type': 'application/json' } });
  }
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) return res; // never cache errors
  const body = await res.text();
  if (store.size >= MAX_ENTRIES) store.delete(store.keys().next().value as string);
  store.set(url, { at: Date.now(), status: res.status, body });
  return new Response(body, { status: res.status, headers: { 'Content-Type': 'application/json' } });
}

/** Drop everything, for example after signing out or switching account. */
export function clearCachedFetch() {
  store.clear();
}
