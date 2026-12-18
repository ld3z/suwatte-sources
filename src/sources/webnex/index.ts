"use httpclient";

import {
  Chapter,
  ChapterDestination,
  ChapterPage,
  ChapterUnavailableError,
  Content,
  ContentDestination,
  Delegate,
  Destination,
  HomePage,
  ItemListRequest,
  PagedItemList,
  SearchFilter,
  SearchRequest,
  SortOptions,
  SourceConfiguration,
  SourceInfo,
  UIForm,
} from "@suwatte/toolchain";

import { CACHE_TTL, SourceCache, stableKey } from "../../shared/cache";
import {
  BASE_URL,
  CHAPTER_LIST_TTL_MS,
  CHAPTER_PAGE_CONCURRENCY,
  FEEDS,
  HOME_URL,
  USER_AGENT,
} from "./constants";
import { info } from "./info";
import {
  cardToItem,
  extractReaderCookie,
  loadStreamedHtml,
  normalizeListingTitle,
  parseBrowseHtml,
  parseChapterList,
  parseRscChapterList,
  parseSeriesHtml,
  toChapterPages,
  toChapters,
  toContent,
} from "./parsers";
import {
  buildFeedUrl,
  buildSearchFilters,
  buildSearchUrl,
  extractChapterSlug,
  extractSeriesId,
  parseDeepLink,
  sortOptions,
} from "./search";
import {
  buildSettingsForm,
  isSafeModeEnabled,
  loadPreferences,
  preferenceCookies,
  Preferences,
  savePreferences,
} from "./settings";
import { ParsedChapterRow, ParsedSeriesPage } from "./types";

/** Page number encoded in a browse URL (defaults to the first page). */
function browsePage(url: string): number {
  const match = url.match(/[?&]page=(\d+)/);
  const page = match ? Number(match[1]) : 1;
  return Number.isFinite(page) && page >= 1 ? page : 1;
}

/** Browse URL without its `page` parameter, used to group paginated requests. */
function browseScope(url: string): string {
  const question = url.indexOf("?");
  if (question < 0) return url;
  const params = url
    .slice(question + 1)
    .split("&")
    .filter((part) => part && !/^page=\d+$/.test(part));
  const base = url.slice(0, question);
  return params.length ? `${base}?${params.join("&")}` : base;
}

export default class Webnex implements Delegate {
  static info: SourceInfo = info;

  client = new HttpClient({
    baseUrl: BASE_URL,
    maxRedirects: 5,
    timeout: 30_000,
    retries: { count: 2, delay: 300 },
    rateLimit: {
      permits: 20,
      period: 1,
    },
    cloudflareResolutionURL: HOME_URL,
    headers: {
      "User-Agent": USER_AGENT,
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
    },
  });

  private cache = new SourceCache();
  /**
   * One promise per in-flight cache key. `SourceCache` intentionally lets
   * concurrent callers each run a loader; for this runner that duplicates
   * network round-trips and HTML parsing when the app asks for the same data
   * from multiple screens at once.
   */
  private inflight = new Map<string, Promise<unknown>>();
  /**
   * Series already returned for each browse/search request. Webnex can list the
   * same work under several IDs, and an entry can shift from one page to the
   * next while the app is paginating, so per-page de-duplication in the parser
   * is not enough to keep a title from appearing twice in a list.
   */
  private listedKeys = new Map<string, Set<string>>();

  getConfiguration(): SourceConfiguration {
    return {
      imageReferer: HOME_URL,
      urlHosts: ["webnex.cc"],
    };
  }

  async handleURL(url: string): Promise<Destination | null> {
    const target = parseDeepLink(url);
    if (!target) return null;
    if (target.kind === "chapter") {
      return ChapterDestination({
        contentId: target.contentId,
        chapterId: target.chapterId,
      });
    }
    return ContentDestination(target.id);
  }

  // =============================== Home Page ===============================

  async getHomePage(): Promise<HomePage> {
    const prefs = await loadPreferences();
    const hidden = new Set(prefs.hiddenFeeds);
    const visible = FEEDS.filter((feed) => !hidden.has(feed.id));
    const feeds = visible.length > 0 ? visible : FEEDS;

    return {
      feeds: feeds.map((feed) => ({
        id: feed.id,
        title: feed.title,
        content: { list: { key: feed.id } },
      })),
    };
  }

  // ============================== Item List ===============================

  async getItemList(
    request: ItemListRequest,
    page: number
  ): Promise<PagedItemList> {
    const [prefs, safeMode] = await Promise.all([
      loadPreferences(),
      isSafeModeEnabled(),
    ]);
    const feed = FEEDS.find((f) => f.id === request.key) ?? FEEDS[0];
    const url = buildFeedUrl(feed, Math.max(1, page), prefs, safeMode);
    return this.fetchBrowseList(url, prefs, safeMode, CACHE_TTL.feed);
  }

  // =============================== Search ===============================

  async getSortOptions(): Promise<SortOptions> {
    return sortOptions();
  }

  async getSearchFilters(): Promise<SearchFilter[]> {
    return buildSearchFilters(await isSafeModeEnabled());
  }

  async getSearchResults(
    request: SearchRequest,
    page: number
  ): Promise<PagedItemList> {
    const [prefs, safeMode] = await Promise.all([
      loadPreferences(),
      isSafeModeEnabled(),
    ]);

    const deepLink = parseDeepLink(request.query ?? "");
    if (deepLink && page === 1) {
      const targetId =
        deepLink.kind === "chapter" ? deepLink.contentId : deepLink.id;
      try {
        const series = await this.fetchSeriesPage(targetId, prefs, safeMode);
        if (series.detail.title) {
          const content = toContent(series.detail);
          return {
            items: [
              {
                id: series.detail.id,
                title: content.title,
                subtitle: series.detail.kind,
                coverImage: series.detail.cover,
                webUrl: series.detail.canonicalUrl,
                rating: content.rating,
                statistics: content.statistics,
              },
            ],
            total: 1,
            isLastPage: true,
          };
        }
      } catch (error) {
        if (error instanceof CloudflareError) throw error;
        // Fall through to standard browse search if direct lookup fails.
      }
    }

    const url = buildSearchUrl(request, Math.max(1, page), prefs, safeMode);
    return this.fetchBrowseList(url, prefs, safeMode, CACHE_TTL.search);
  }

  // =========================== Content Details ============================

  async getContent(contentId: string): Promise<Content> {
    const [prefs, safeMode] = await Promise.all([
      loadPreferences(),
      isSafeModeEnabled(),
    ]);
    const id = this.normalizeSeriesId(contentId);
    const series = await this.fetchSeriesPage(id, prefs, safeMode);
    if (!series.detail.title) {
      throw new Error(`Webnex could not load series ${id}.`);
    }
    return toContent(series.detail);
  }

  // =============================== Chapters ===============================

  async getChapters(contentId: string): Promise<Chapter[]> {
    const [prefs, safeMode] = await Promise.all([
      loadPreferences(),
      isSafeModeEnabled(),
    ]);
    const id = this.normalizeSeriesId(contentId);
    const cacheKey = `chapters:${id}:${prefs.chapterMode}:${safeMode}`;

    return this.cachedDeduped(cacheKey, CHAPTER_LIST_TTL_MS, async () => {
      const cookies = preferenceCookies(prefs, safeMode);
      const firstPage = await this.fetchSeriesPage(id, prefs, safeMode, cookies);
      const allRows: ParsedChapterRow[] = [...firstPage.chapters];

      if (firstPage.totalChapterPages > 1) {
        const remainingPages = Array.from(
          { length: firstPage.totalChapterPages - 1 },
          (_, i) => i + 2
        );
        const pageRows: ParsedChapterRow[][] = new Array(remainingPages.length);
        let nextIndex = 0;

        const workerCount = Math.min(
          CHAPTER_PAGE_CONCURRENCY,
          remainingPages.length
        );
        await Promise.all(
          Array.from({ length: workerCount }, async () => {
            while (nextIndex < remainingPages.length) {
              const idx = nextIndex++;
              const pageNum = remainingPages[idx];
              const response = await this.client.get(
                `/manga/${encodeURIComponent(id)}?page=${pageNum}`,
                {
                  headers: {
                    RSC: "1",
                    Accept: "text/x-component, */*",
                  },
                  cookies,
                }
              );
              const body = await response.text();
              if (!body.trimStart().startsWith("<")) {
                const parsed = parseRscChapterList(body).chapters;
                if (parsed.length > 0) {
                  pageRows[idx] = parsed;
                  continue;
                }
              }
              pageRows[idx] = parseChapterList(loadStreamedHtml(body)).chapters;
            }
          })
        );

        for (const rows of pageRows) {
          if (rows) allRows.push(...rows);
        }
      }

      return toChapters(allRows, prefs.chapterMode);
    });
  }

  async getChapterPages(
    _contentId: string,
    chapterId: string
  ): Promise<ChapterPage[]> {
    const slug = extractChapterSlug(chapterId) ?? chapterId.trim();
    return this.cachedDeduped(`pages:${slug}`, CACHE_TTL.pages, async () => {
      const readPath = `/read/${encodeURIComponent(slug)}`;
      const readUrl = `${BASE_URL}${readPath}`;

      // Webnex embeds a short-lived signed `wnx_reader_v2` cookie in the HTML only
      // when the reader route is fetched with browser document-navigation headers.
      const readerResponse = await this.client.get(readPath, {
        headers: {
          Referer: HOME_URL,
          "Sec-Fetch-Dest": "document",
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Site": "same-origin",
          "Sec-Fetch-User": "?1",
        },
      });

      const token = extractReaderCookie(await readerResponse.text());
      if (!token) {
        throw new ChapterUnavailableError(
          `Could not obtain reader token for ${readUrl}`
        );
      }

      const pagesResponse = await this.client.get(`${readPath}/pages`, {
        headers: {
          Accept: "application/json, text/plain, */*",
          Referer: readUrl,
          "Sec-Fetch-Dest": "empty",
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Site": "same-origin",
        },
        cookies: [{ name: "wnx_reader_v2", value: token }],
      });

      const payload = (await pagesResponse.json()) as {
        pages?: unknown;
        message?: unknown;
      };
      const rawPages = Array.isArray(payload?.pages)
        ? payload.pages.filter((p): p is string => typeof p === "string")
        : [];

      const pages = toChapterPages(rawPages);
      if (pages.length === 0) {
        const reason =
          typeof payload?.message === "string" && payload.message
            ? payload.message
            : `Chapter pages unavailable: ${readUrl}`;
        throw new ChapterUnavailableError(reason);
      }

      return pages;
    });
  }

  // =============================== Settings ===============================

  async getSettingsPage(): Promise<UIForm> {
    const [prefs, safeMode] = await Promise.all([
      loadPreferences(),
      isSafeModeEnabled(),
    ]);
    return buildSettingsForm(prefs, safeMode);
  }

  async onFormSubmitted(
    _id: string,
    data: Record<string, unknown>
  ): Promise<void> {
    await savePreferences(data ?? {});
    this.cache.clear();
    this.inflight.clear();
    this.listedKeys.clear();
  }

  // =============================== Helpers ===============================

  private normalizeSeriesId(raw: string): string {
    return extractSeriesId(raw) ?? raw.trim();
  }

  /**
   * Cache-aside with in-flight deduplication. `SourceCache` deliberately allows
   * concurrent callers to each run a loader; here that would duplicate network
   * round-trips and HTML parsing when several screens request the same data.
   */
  private cachedDeduped<T>(
    key: string,
    ttlMs: number,
    loader: () => Promise<T>
  ): Promise<T> {
    const hit = this.cache.get<T>(key);
    if (hit !== undefined) return Promise.resolve(hit);

    const existing = this.inflight.get(key) as Promise<T> | undefined;
    if (existing) return existing;

    const promise = (async () => {
      const value = await loader();
      return this.cache.set(key, value, ttlMs);
    })().finally(() => {
      if (this.inflight.get(key) === promise) {
        this.inflight.delete(key);
      }
    });

    this.inflight.set(key, promise);
    return promise;
  }

  private async fetchBrowseList(
    url: string,
    prefs: Preferences,
    safeMode: boolean,
    ttlMs: number
  ): Promise<PagedItemList> {
    const cookies = preferenceCookies(prefs, safeMode);
    const cacheKey = `browse:${url}:${stableKey(cookies)}`;
    const listedKey = `listed:${browseScope(url)}:${stableKey(cookies)}`;

    // A fresh first page starts a new listing; later pages are filtered against
    // everything already returned for the same feed/search and preferences.
    if (browsePage(url) <= 1) this.listedKeys.delete(listedKey);
    let seen = this.listedKeys.get(listedKey);
    if (!seen) {
      seen = new Set<string>();
      this.listedKeys.set(listedKey, seen);
    }

    const page = await this.cachedDeduped(cacheKey, ttlMs, async () => {
      const response = await this.client.get(url, { cookies });
      const parsed = parseBrowseHtml(await response.text());
      return {
        items: parsed.items.map(cardToItem),
        total: parsed.total,
        isLastPage: !parsed.hasNextPage || parsed.items.length === 0,
      };
    });

    const items = page.items.filter((item) => {
      const titleKey = normalizeListingTitle(item.title ?? "");
      const keys = [`id:${item.id}`, titleKey ? `title:${titleKey}` : ""];
      if (keys.some((key) => key && seen!.has(key))) return false;
      for (const key of keys) {
        if (key) seen!.add(key);
      }
      return true;
    });

    return { ...page, items };
  }

  private fetchSeriesPage(
    id: string,
    prefs: Preferences,
    safeMode: boolean,
    cookies = preferenceCookies(prefs, safeMode)
  ): Promise<ParsedSeriesPage> {
    const cacheKey = `series:${id}:${stableKey(cookies)}`;

    return this.cachedDeduped(cacheKey, CACHE_TTL.content, async () => {
      const response = await this.client.get(
        `/manga/${encodeURIComponent(id)}`,
        { cookies }
      );
      return parseSeriesHtml(await response.text(), id);
    });
  }
}
