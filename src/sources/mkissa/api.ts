import type { HttpClient as Client } from "@suwatte/toolchain";
import {
  BOOT_GT_PREFIX,
  BUILD_ID,
  CHAPTER_DATE_BATCH,
  CHAPTER_DATE_DELAY_MS,
  EPOCH_HINT,
  LANE,
  MASK_B64,
} from "./constants";
import { dateFrom } from "./parsers";
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  concatBytes,
  decodeBase64,
  encodeBase64,
  hex,
  hmacSha256,
  utf8Decode,
  utf8Encode,
} from "./crypto";
import type { ChapterDateConnection } from "./types";

type LaneState = { epoch: number; key: Uint8Array };

/** The site wants an interactive captcha before serving protected fields. */
export class MkissaCaptchaError extends Error {}

type GraphQLResponse = {
  data?: Record<string, unknown> & { tobeparsed?: string };
  errors?: { message: string }[];
};

/** Waits if the runtime provides timers; otherwise resolves immediately. */
function wait(ms: number): Promise<void> {
  const setTimer = (globalThis as any).setTimeout;
  return typeof setTimer === "function"
    ? new Promise((resolve) => setTimer(resolve, ms))
    : Promise.resolve();
}

function isRateLimited(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /too many requests/i.test(message);
}

/** The site throttles chapter lookups to roughly three per five seconds. */
async function withRateLimitRetry<T>(send: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send();
    } catch (error) {
      if (attempt >= 2 || !isRateLimited(error)) throw error;
      await wait(CHAPTER_DATE_DELAY_MS);
    }
  }
}

/** GraphQL persisted queries plus the site's request/response signing layer. */
export class MkissaApi {
  private lane?: LaneState;
  private lanePromise?: Promise<LaneState>;
  private dateCache = new Map<string, Map<string, Date>>();

  constructor(private readonly client: Client) {}

  /** Ordinary, unencrypted persisted query. */
  async query<T>(hash: string, variables: Record<string, unknown>): Promise<T> {
    return this.graphql<T>(hash, variables);
  }

  /**
   * Raw GraphQL POST. The persisted GET endpoint only accepts the site's
   * pre-registered documents, so requests we build ourselves go through here.
   */
  async queryRaw<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    return withRateLimitRetry(async () => {
      const response = await this.client.post("/api", { query, variables });
      if (!response.ok) {
        throw new Error(`MKissa API request failed (${response.status}).`);
      }
      const payload = await response.json<GraphQLResponse>();
      if (payload.errors?.length) {
        throw new Error(payload.errors.map((error) => error.message).join("; "));
      }
      if (!payload.data) throw new Error("MKissa API returned no data.");
      return payload.data as T;
    });
  }

  /**
   * Upload dates for the chapter list. `episodeInfos` accepts a chapter range
   * for a manga (with `manga@` prefixed ids) and returns every date at once,
   * so the slow per-chapter lookup is only a fallback for odd chapter numbers.
   * Results are cached for the lifetime of this source.
   */
  async chapterDates(
    mangaId: string,
    chapters: { chapter: string; type: "sub" | "raw" }[]
  ): Promise<Map<string, Date>> {
    const keyOf = (entry: { chapter: string; type: "sub" | "raw" }) =>
      entry.type === "raw" ? `raw:${entry.chapter}` : entry.chapter;
    const cached = this.dateCache.get(mangaId) ?? new Map<string, Date>();
    const missing = chapters.filter((entry) => !cached.has(keyOf(entry)));
    if (!missing.length) return this.cachedDates(chapters, cached);

    // Fast path: one range query covers all numbered chapters and both types.
    const numbered = missing.filter((entry) => Number.isFinite(Number(entry.chapter)));
    if (numbered.length) {
      const values = numbered.map((entry) => Number(entry.chapter));
      const start = Math.floor(Math.min(...values));
      const end = Math.ceil(Math.max(...values));
      try {
        const data = await this.queryRaw<{
          infos?: { episodeIdNum: number; uploadDates?: Record<string, string | null> }[];
        }>(
          `query($id:String!){infos:episodeInfos(showId:$id,` +
            `episodeNumStart:${start},episodeNumEnd:${end})` +
            `{episodeIdNum uploadDates}}`,
          { id: `manga@${mangaId}` }
        );
        const byNumber = new Map<number, Map<"sub" | "raw", Date>>();
        for (const info of data.infos ?? []) {
          const number = Number(info.episodeIdNum);
          if (!Number.isFinite(number)) continue;
          const dates = new Map<"sub" | "raw", Date>();
          for (const type of ["sub", "raw"] as const) {
            const date = this.dateFromString(info.uploadDates?.[type]);
            if (date) dates.set(type, date);
          }
          if (dates.size) byNumber.set(number, dates);
        }
        for (const entry of numbered) {
          const date = byNumber.get(Number(entry.chapter))?.get(entry.type);
          if (date) cached.set(keyOf(entry), date);
        }
        this.dateCache.set(mangaId, new Map(cached));
      } catch {
        // Fall through to the per-chapter lookup below.
      }
    }

    // Fallback: chapters with non-numeric labels or no bulk result. These are
    // rate-limited by the site, so fetch them a few at a time, paced.
    const remaining = missing.filter((entry) => !cached.has(keyOf(entry)));
    for (let index = 0; index < remaining.length; index += CHAPTER_DATE_BATCH) {
      if (index > 0) await wait(CHAPTER_DATE_DELAY_MS);
      const batch = remaining.slice(index, index + CHAPTER_DATE_BATCH);
      const fields = batch
        .map(
          (entry, offset) =>
            `c${offset}:chaptersForRead(mangaId:$mangaId,` +
            `chapterString:${JSON.stringify(entry.chapter)},` +
            `translationType:${entry.type},limit:4)` +
            `{edges{uploadDate chapterAiredDateString}}`
        )
        .join("");
      try {
        const data = await this.queryRaw<Record<string, ChapterDateConnection>>(
          `query($mangaId:String!){${fields}}`,
          { mangaId }
        );
        batch.forEach((entry, offset) => {
          const edges = data[`c${offset}`]?.edges ?? [];
          for (const edge of edges) {
            const date =
              dateFrom(edge.uploadDate) ?? this.dateFromString(edge.chapterAiredDateString);
            if (date) {
              cached.set(keyOf(entry), date);
              break;
            }
          }
        });
        this.dateCache.set(mangaId, new Map(cached));
      } catch {
        // Keep the dates gathered so far; later calls retry missing chapters.
        break;
      }
    }

    return this.cachedDates(chapters, cached);
  }

  private cachedDates(
    chapters: { chapter: string; type: "sub" | "raw" }[],
    cached: Map<string, Date>
  ): Map<string, Date> {
    const dates = new Map<string, Date>();
    for (const entry of chapters) {
      const key = entry.type === "raw" ? `raw:${entry.chapter}` : entry.chapter;
      const date = cached.get(key);
      if (date) dates.set(key, date);
    }
    return dates;
  }

  private dateFromString(value?: string | null): Date | undefined {
    if (!value) return undefined;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date;
  }

  /** Chapter pages: signed request, encrypted response. */
  async querySigned<T>(hash: string, variables: Record<string, unknown>): Promise<T> {
    const state = await this.getLane();
    const ts = Math.floor(Date.now() / 300_000) * 300_000;
    const iv = new Uint8Array(
      await Crypto.sha256(
        utf8Encode(`${state.epoch}:${BUILD_ID}:${hash}:${ts}:${LANE}`)
      )
    ).subarray(0, 12);
    const proof = encodeBase64(
      concatBytes(
        new Uint8Array([1]),
        iv,
        aesGcmEncrypt(
          state.key,
          iv,
          utf8Encode(
            JSON.stringify({ v: 1, ts, epoch: state.epoch, buildId: BUILD_ID, qh: hash, k: LANE })
          )
        )
      )
    );
    return this.graphql<T>(hash, variables, { k: LANE, aaReq: proof }, state.key);
  }

  private async graphql<T>(
    hash: string,
    variables: Record<string, unknown>,
    extra: Record<string, unknown> = {},
    key?: Uint8Array
  ): Promise<T> {
    return withRateLimitRetry(() => this.sendGraphql<T>(hash, variables, extra, key));
  }

  private async sendGraphql<T>(
    hash: string,
    variables: Record<string, unknown>,
    extra: Record<string, unknown>,
    key?: Uint8Array
  ): Promise<T> {
    const extensions = {
      persistedQuery: { version: 1, sha256Hash: hash },
      ...extra,
    };
    const path =
      `/api?variables=${encodeURIComponent(JSON.stringify(variables))}` +
      `&extensions=${encodeURIComponent(JSON.stringify(extensions))}`;
    const response = await this.client.get(path);
    if (!response.ok) {
      throw new Error(`MKissa API request failed (${response.status}).`);
    }
    const payload = await response.json<GraphQLResponse>();
    if (payload.errors?.length) {
      const message = payload.errors.map((error) => error.message).join("; ");
      if (/NEED_CAPTCHA/.test(message)) throw new MkissaCaptchaError(message);
      throw new Error(message);
    }
    const data = payload.data;
    if (!data) throw new Error("MKissa API returned no data.");
    if (typeof data.tobeparsed !== "string") return data as T;
    if (!key) throw new Error("MKissa API returned an encrypted response unexpectedly.");
    const raw = decodeBase64(data.tobeparsed);
    const iv = raw.subarray(1, 13);
    return JSON.parse(utf8Decode(aesGcmDecrypt(key, iv, raw.subarray(13)))) as T;
  }

  private getLane(): Promise<LaneState> {
    if (this.lane) return Promise.resolve(this.lane);
    this.lanePromise ??= this.bootstrap()
      .then((state) => {
        this.lane = state;
        return state;
      })
      .catch((error: unknown) => {
        this.lanePromise = undefined;
        throw error;
      });
    return this.lanePromise;
  }

  private async bootstrap(): Promise<LaneState> {
    const mask = decodeBase64(MASK_B64);
    const stage = await hmacSha256(mask, `${BOOT_GT_PREFIX}${BUILD_ID}`);
    let lastError: unknown;
    for (const epoch of [EPOCH_HINT, EPOCH_HINT - 1, EPOCH_HINT + 1]) {
      const proof = hex(
        await hmacSha256(stage, `${LANE}/mkissa/${epoch}/${BUILD_ID}/mkissa.to`)
      );
      const response = await this.client.get(
        `/client-crypto/v1/bootstrap?buildId=${BUILD_ID}&k=${LANE}`,
        { headers: { "x-aa-boot": proof } }
      );
      if (!response.ok) {
        lastError = new Error(`MKissa bootstrap failed (${response.status}).`);
        continue;
      }
      const boot = await response.json<{
        epoch?: number;
        partB?: string;
        k?: string;
      }>();
      if (!boot.partB) continue;
      const partB = decodeBase64(boot.partB);
      const key = new Uint8Array(32);
      for (let i = 0; i < key.length; i++) key[i] = mask[i] ^ partB[i % partB.length];
      return { epoch: typeof boot.epoch === "number" ? boot.epoch : epoch, key };
    }
    throw lastError ?? new Error("MKissa bootstrap did not return a key.");
  }
}
