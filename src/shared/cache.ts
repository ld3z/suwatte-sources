/**
 * Shared, dependency-free TTL cache for sources.
 *
 * Source methods are called repeatedly by the app (home feeds, search filters,
 * series details, chapter lists). Keeping the results for a short time avoids
 * duplicate network round-trips and makes reopening content feel instant.
 *
 * Each source should own its own instance; caches are intentionally not shared
 * across sources because preferences and auth differ between them.
 */
export class SourceCache {
  private entries = new Map<string, { value: unknown; expiresAt: number }>();
  private inflight = new Map<string, Promise<unknown>>();

  /**
   * Upper bound on stored entries. Expired entries are dropped lazily on read,
   * so an upper bound keeps long-lived sessions from growing without limit.
   * Sources never hold more than a handful of keys, so this only guards against
   * accidental key explosion (e.g. unbounded pagination).
   */
  constructor(private readonly maxEntries: number = 500) {}

  /** Returns a cached value, or `undefined` when missing/expired. */
  get<T>(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (Date.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    // Refresh insertion order so eviction stays close to least-recently-used.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value as T;
  }

  /** Stores a value with a TTL in milliseconds and returns it. */
  set<T>(key: string, value: T, ttlMs: number): T {
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: Date.now() + ttlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    return value;
  }

  /**
   * Cache-aside helper: return the cached value or run `loader` and cache it.
   * Concurrent callers asking for the same key share one in-flight promise, so
   * a feed opened twice does not trigger two identical network round-trips.
   * A failed load is never cached and is removed from the in-flight map so the
   * next caller can retry.
   */
  cached<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
    const hit = this.get<T>(key);
    if (hit !== undefined) return Promise.resolve(hit);

    const pending = this.inflight.get(key) as Promise<T> | undefined;
    if (pending) return pending;

    const promise = (async () => {
      const value = await loader();
      return this.set(key, value, ttlMs);
    })().finally(() => {
      if (this.inflight.get(key) === promise) {
        this.inflight.delete(key);
      }
    });

    this.inflight.set(key, promise);
    return promise;
  }

  /** Drops entries whose key starts with `prefix`. */
  clearPrefix(prefix: string): void {
    for (const key of [...this.entries.keys()]) {
      if (key.startsWith(prefix)) this.entries.delete(key);
    }
    for (const key of [...this.inflight.keys()]) {
      if (key.startsWith(prefix)) this.inflight.delete(key);
    }
  }

  /** Drops everything (e.g. on logout or a full preference reset). */
  clear(): void {
    this.entries.clear();
    this.inflight.clear();
  }
}

/** Deterministic string key for request objects, so equivalent filters share a cache entry. */
export function stableKey(value: unknown): string {
  return JSON.stringify(value, (_key, item) => {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      return Object.fromEntries(
        Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
      );
    }
    return item;
  });
}

/** Default TTLs, in milliseconds, for common source data. */
export const CACHE_TTL = {
  /** Browse/home feed pages – short so trending/updated lists stay fresh. */
  feed: 60_000,
  /** Search results for a given query/filter/page. */
  search: 60_000,
  /** Genre/tag/filter vocabularies – change very rarely. */
  options: 10 * 60_000,
  /** Series detail pages. */
  content: 60_000,
  /** Chapter lists (often many paginated requests to rebuild). */
  chapters: 60_000,
  /** Decrypted/fetched chapter page lists. */
  pages: 60_000,
  /** Chapter text for novels. */
  text: 60_000,
} as const;
