import type { HttpClient as Client } from "@suwatte/toolchain";
import { CHAPTER_DATE_BATCH, CHAPTER_DATE_DELAY_MS, CHAPTER_EDGE_LIMIT } from "./constants";
import { dateFrom } from "./parsers";
import type { ChapterDateConnection, ChapterPageGroup } from "./types";

/** The site wants an interactive captcha before serving protected fields. */
export class MkissaCaptchaError extends Error {}

/** Captcha-gated reads are retried this many times before giving up. */
const CAPTCHA_ATTEMPTS = 5;
/** Quick reads draw a captcha that usually clears a couple of seconds later. */
const CAPTCHA_RETRY_MS = 2_000;

type GraphQLResponse = {
  data?: Record<string, unknown>;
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

function errorsOf(payload: GraphQLResponse): never | void {
  if (!payload.errors?.length) return;
  const message = payload.errors.map((error) => error.message).join("; ");
  if (/NEED_CAPTCHA/.test(message)) throw new MkissaCaptchaError(message);
  throw new Error(message);
}

/** GraphQL persisted queries against the MKissa API. */
export class MkissaApi {
  private dateCache = new Map<string, Map<string, Date>>();

  constructor(private readonly client: Client) {}

  /** Ordinary, unencrypted persisted query. */
  async query<T>(hash: string, variables: Record<string, unknown>): Promise<T> {
    return withRateLimitRetry(async () => {
      const extensions = { persistedQuery: { version: 1, sha256Hash: hash } };
      const path =
        `/api?variables=${encodeURIComponent(JSON.stringify(variables))}` +
        `&extensions=${encodeURIComponent(JSON.stringify(extensions))}`;
      const response = await this.client.get(path);
      if (!response.ok) {
        throw new Error(`MKissa API request failed (${response.status}).`);
      }
      const payload = await response.json<GraphQLResponse>();
      errorsOf(payload);
      if (!payload.data) throw new Error("MKissa API returned no data.");
      return payload.data as T;
    });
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
      errorsOf(payload);
      if (!payload.data) throw new Error("MKissa API returned no data.");
      return payload.data as T;
    });
  }

  /**
   * Reader pages. `chaptersForRead` is an unsigned query that lists every
   * upload group, so it avoids the signed reader query. Protected picture
   * fields answer NEED_CAPTCHA on quick reads; that reply usually clears a
   * moment later, so retry briefly before asking the reader for a captcha.
   */
  async readChapterPages(
    mangaId: string,
    chapter: string,
    type: "sub" | "raw"
  ): Promise<ChapterPageGroup[]> {
    const query =
      `query($mangaId:String!,$translationType:VaildTranslationTypeMangaEnumType!,` +
      `$chapterString:String!,$limit:Int!){` +
      `chaptersForRead(mangaId:$mangaId,translationType:$translationType,` +
      `chapterString:$chapterString,limit:$limit){` +
      `edges{streamerId pictureUrlHead pictureUrls}}}`;
    for (let attempt = 0; ; attempt++) {
      try {
        const data = await this.queryRaw<{
          chaptersForRead?: { edges?: ChapterPageGroup[] | null } | null;
        }>(query, {
          mangaId,
          translationType: type,
          chapterString: chapter,
          limit: CHAPTER_EDGE_LIMIT,
        });
        return data.chaptersForRead?.edges ?? [];
      } catch (error) {
        if (!(error instanceof MkissaCaptchaError) || attempt >= CAPTCHA_ATTEMPTS - 1) {
          throw error;
        }
        await wait(CAPTCHA_RETRY_MS);
      }
    }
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
}
