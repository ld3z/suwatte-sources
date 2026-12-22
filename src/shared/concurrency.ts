/**
 * Maps items with a bounded number of concurrent workers.
 *
 * Sources often need to enrich a listing by fetching each entry's page. A bare
 * `Promise.all` launches every request at once, which bursts through the client
 * rate limiter and makes one slow/failed request hold up the entire list. This
 * keeps a small, fixed number of requests in flight and preserves input order.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (!items.length) return [];
  const results = new Array<R>(items.length);
  const workers = Math.max(1, Math.min(limit, items.length));
  let next = 0;

  async function run(): Promise<void> {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index], index);
    }
  }

  await Promise.all(Array.from({ length: workers }, run));
  return results;
}
