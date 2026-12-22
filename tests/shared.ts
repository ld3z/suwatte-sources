import { CACHE_TTL, SourceCache, stableKey } from "../src/shared/cache";
import { mapWithConcurrency } from "../src/shared/concurrency";
import { AccumulatorPool, PagedAccumulator } from "../src/shared/accumulator";
import { normalizeChapters } from "../src/shared/chapters";
import { runWhenDirect } from "./support";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function testShared(): Promise<void> {
  console.log("\n==================================================");
  console.log("Testing shared helpers...");
  console.log("==================================================");

  console.log("\n1. stableKey...");
  if (stableKey({ b: 1, a: [2, 3] }) !== stableKey({ a: [2, 3], b: 1 })) {
    throw new Error("Expected stableKey to ignore object property order");
  }
  if (stableKey({ a: 1 }) === stableKey({ a: 2 })) {
    throw new Error("Expected stableKey to differ for different values");
  }

  console.log("\n2. SourceCache TTL...");
  const ttlCache = new SourceCache();
  ttlCache.set("k", "v", 5);
  if (ttlCache.get("k") !== "v") throw new Error("Expected a fresh cache hit");
  await sleep(10);
  if (ttlCache.get("k") !== undefined) {
    throw new Error("Expected an expired entry to be dropped");
  }

  console.log("\n3. SourceCache in-flight dedupe...");
  const dedupeCache = new SourceCache();
  let loads = 0;
  const load = async () => {
    loads++;
    await sleep(5);
    return "value";
  };
  const [a, b] = await Promise.all([
    dedupeCache.cached("same", CACHE_TTL.feed, load),
    dedupeCache.cached("same", CACHE_TTL.feed, load),
  ]);
  if (a !== "value" || b !== "value" || loads !== 1) {
    throw new Error(`Expected concurrent cached() calls to share one load, got ${loads}`);
  }
  await dedupeCache.cached("same", CACHE_TTL.feed, load);
  if (loads !== 1) throw new Error("Expected a later call to reuse the cached value");

  console.log("\n4. SourceCache does not cache failures...");
  let attempts = 0;
  const failing = async () => {
    attempts++;
    if (attempts === 1) throw new Error("boom");
    return "recovered";
  };
  await dedupeCache.cached("retry", CACHE_TTL.feed, failing).catch(() => undefined);
  if ((await dedupeCache.cached("retry", CACHE_TTL.feed, failing)) !== "recovered" || attempts !== 2) {
    throw new Error("Expected a failed load to be retried");
  }

  console.log("\n5. SourceCache bound and clearPrefix...");
  const bounded = new SourceCache(2);
  bounded.set("a", 1, CACHE_TTL.feed);
  bounded.set("b", 2, CACHE_TTL.feed);
  bounded.set("c", 3, CACHE_TTL.feed);
  if (bounded.get("a") !== undefined || bounded.get("b") !== 2 || bounded.get("c") !== 3) {
    throw new Error("Expected the oldest entry to be evicted past the bound");
  }
  bounded.clearPrefix("b");
  if (bounded.get("b") !== undefined || bounded.get("c") !== 3) {
    throw new Error("Expected clearPrefix to drop only matching keys");
  }

  console.log("\n6. mapWithConcurrency...");
  let active = 0;
  let peak = 0;
  const mapped = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
    active++;
    peak = Math.max(peak, active);
    await sleep(2);
    active--;
    return n * 2;
  });
  if (mapped.join() !== "2,4,6,8,10,12,14" || peak > 3) {
    throw new Error(`Expected ordered results with bounded concurrency, got ${mapped} peak ${peak}`);
  }
  if ((await mapWithConcurrency([], 3, async () => 1)).length !== 0) {
    throw new Error("Expected mapWithConcurrency to handle an empty input");
  }

  console.log("\n7. PagedAccumulator...");
  let fetched = 0;
  const rows = [1, 2, 3, 4, 5];
  const acc = new PagedAccumulator<number>(CACHE_TTL.feed);
  const fetchMore = async () => {
    if (acc.offset >= rows.length) return false;
    fetched++;
    acc.items.push(rows[acc.offset]);
    acc.offset++;
    acc.count = rows.length;
    return acc.offset < rows.length;
  };
  await acc.extend(() => acc.items.length < 3, fetchMore);
  if (fetched !== 3 || acc.items.join() !== "1,2,3") {
    throw new Error(`Expected 3 rows fetched, got ${fetched} (${acc.items})`);
  }
  // Already satisfied: no further request.
  await acc.extend(() => acc.items.length < 3, fetchMore);
  if (fetched !== 3) throw new Error("Expected extend to skip fetching when satisfied");
  // Concurrent extends are serialized, not duplicated.
  await Promise.all([
    acc.extend(() => acc.items.length < 5, fetchMore),
    acc.extend(() => acc.items.length < 5, fetchMore),
  ]);
  if (fetched !== 5 || acc.items.join() !== "1,2,3,4,5") {
    throw new Error(`Expected serialized extension, got ${fetched} (${acc.items})`);
  }

  console.log("\n8. AccumulatorPool...");
  const pool = new AccumulatorPool<number>(CACHE_TTL.feed, 2);
  const first = pool.get("x");
  if (pool.get("x") !== first) throw new Error("Expected the same accumulator for one key");
  pool.get("y");
  pool.get("z");
  if (pool.get("x") === first) {
    throw new Error("Expected old accumulators to be evicted past the bound");
  }
  const kept = pool.get("z");
  pool.clear();
  if (pool.get("z") === kept) {
    throw new Error("Expected clear() to drop accumulated states");
  }

  console.log("\n9. normalizeChapters...");
  const normalized = normalizeChapters([
    { id: "a", index: 0, number: 1 },
    { id: "b", index: 0, number: 5 },
    { id: "a", index: 0, number: 1 },
    { id: "c", index: 0, number: -1 },
    { id: "", index: 0, number: 2 },
  ]);
  if (
    normalized.map((c) => c.id).join() !== "b,a,c" ||
    normalized.map((c) => c.index).join() !== "0,1,2"
  ) {
    throw new Error(
      `Expected dedupe + newest-first + unknown-last, got ${normalized
        .map((c) => `${c.id}:${c.number}:${c.index}`)
        .join(", ")}`
    );
  }
  const dated = normalizeChapters([
    { id: "old", index: 0, number: 3, date: new Date(1000) },
    { id: "new", index: 0, number: 3, date: new Date(2000) },
  ]);
  if (dated[0].id !== "new") throw new Error("Expected newest date first on number ties");

  console.log("\nAll shared helper tests passed.");
}

runWhenDirect(import.meta.url, testShared);
