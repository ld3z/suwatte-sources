/**
 * Shared accumulator for filtered searches.
 *
 * Some sources filter a paged API result locally (excluded genres, duplicate
 * titles). Walking the source again from page 1 for every requested page is
 * O(n²), so the walked rows are kept per filter set and extended on demand.
 * `PagedAccumulator` owns one walk; `AccumulatorPool` keeps a bounded, expiring
 * set of them keyed by the filter set.
 */
export class PagedAccumulator<T> {
  items: T[] = [];
  /** How far the source has been walked (rows or pages, per source). */
  offset = 0;
  /** Total reported by the source, or 0 while unknown. */
  count = 0;
  done = false;
  at = Date.now();

  constructor(private readonly ttlMs: number) {}

  get fresh(): boolean {
    return Date.now() - this.at < this.ttlMs;
  }

  /**
   * Runs `fetchMore` while `needed()` holds and the source may have more rows.
   * `fetchMore` appends its rows and returns whether the source has more.
   * Concurrent callers for the same accumulator are serialized.
   */
  async extend(needed: () => boolean, fetchMore: () => Promise<boolean>): Promise<void> {
    const run = async () => {
      while (!this.done && needed()) {
        this.at = Date.now();
        if (!(await fetchMore())) this.done = true;
      }
    };
    this.pending = (this.pending ?? Promise.resolve()).then(run);
    await this.pending;
  }

  private pending?: Promise<void>;
}

/** Bounded, TTL-expiring pool of accumulators keyed by a filter set. */
export class AccumulatorPool<T> {
  private states = new Map<string, PagedAccumulator<T>>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 8
  ) {}

  get(key: string): PagedAccumulator<T> {
    const cached = this.states.get(key);
    if (cached?.fresh) return cached;
    const state = new PagedAccumulator<T>(this.ttlMs);
    this.states.set(key, state);
    while (this.states.size > this.maxEntries) {
      this.states.delete(this.states.keys().next().value as string);
    }
    return state;
  }

  clear(): void {
    this.states.clear();
  }
}
