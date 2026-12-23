"use httpclient";

import {
  Chapter,
  ChapterUnavailableError,
  Content,
  Delegate,
  HomePage,
  ItemListRequest,
  PagedItemList,
  PickerFilter,
  SearchFilter,
  SearchRequest,
  SelectFilter,
  SortOptions,
  SourceChapterText,
  SourceChapterTextFormat,
  SourceConfiguration,
  SourceInfo,
  TextFilter,
} from "@suwatte/toolchain";

import { CACHE_TTL, SourceCache, stableKey } from "../../shared/cache";
import { rethrowCloudflare } from "../../shared/cloudflare";
import {
  BASE_URL,
  FEEDS,
  GENRE_MODE_OPTIONS,
  GENRE_OPTIONS,
  LANGUAGE_OPTIONS,
  SORT_OPTIONS,
  STATUS_OPTIONS,
  USER_AGENT,
} from "./constants";
import { info } from "./info";
import {
  chapterUrl,
  parseChapterArchive,
  parseChapterOptions,
  parseChapterText,
  parseContent,
  parseDeepLinkSlug,
  parseListing,
} from "./parsers";
import { buildFeedPath, buildSearchPath } from "./search";

export default class NovelPing implements Delegate {
  static info: SourceInfo = info;

  client = new HttpClient({
    baseUrl: BASE_URL,
    cloudflareResolutionURL: BASE_URL,
    rateLimit: {
      permits: 6,
      period: 1,
    },
    headers: {
      "User-Agent": USER_AGENT,
      Referer: `${BASE_URL}/`,
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.8",
    },
  });

  /** Caches HTML pages and chapter lists to avoid duplicate round-trips. */
  private cache = new SourceCache();

  getConfiguration(): SourceConfiguration {
    return {
      imageReferer: `${BASE_URL}/`,
    };
  }

  // =============================== Home Page ===============================

  async getHomePage(): Promise<HomePage> {
    // Prefetch every feed's first page in parallel so subsequent getItemList
    // calls return immediately instead of waiting on sequential round-trips.
    await Promise.allSettled(
      FEEDS.map((feed) => this.fetchHtml(buildFeedPath(feed, 1)))
    );

    return {
      feeds: FEEDS.map((feed) => ({
        id: feed.id,
        title: feed.title,
        content: {
          list: { key: feed.id },
        },
      })),
    };
  }

  // ============================== Item List ===============================

  async getItemList(
    request: ItemListRequest,
    page: number
  ): Promise<PagedItemList> {
    const feed = FEEDS.find((f) => f.id === request.key) ?? FEEDS[0];
    return parseListing(await this.fetchHtml(buildFeedPath(feed, page)));
  }

  // =============================== Search ===============================

  async getSortOptions(): Promise<SortOptions> {
    return {
      options: SORT_OPTIONS,
      disableOrdering: true,
    };
  }

  async getSearchFilters(): Promise<SearchFilter[]> {
    return [
      SearchFilter("genres", "Genres", SelectFilter(GENRE_OPTIONS, true)),
      SearchFilter("genre_mode", "Genre Matching", PickerFilter(GENRE_MODE_OPTIONS)),
      SearchFilter("status", "Status", PickerFilter(STATUS_OPTIONS)),
      SearchFilter("language", "Language", PickerFilter(LANGUAGE_OPTIONS)),
      SearchFilter("min_chapters", "Min Chapters", TextFilter()),
      SearchFilter("max_chapters", "Max Chapters", TextFilter()),
      SearchFilter("author", "Author", TextFilter()),
    ];
  }

  async getSearchResults(
    request: SearchRequest,
    page: number
  ): Promise<PagedItemList> {
    const deepLinkSlug = parseDeepLinkSlug(request.query?.trim());
    if (deepLinkSlug && page === 1) {
      try {
        const content = await this.getContent(deepLinkSlug);
        return {
          items: [
            {
              id: deepLinkSlug,
              title: content.title,
              coverImage: content.coverImage,
              webUrl: content.webUrl,
              rating: content.rating,
              statistics: content.statistics,
            },
          ],
          isLastPage: true,
        };
      } catch (error) {
        rethrowCloudflare(error);
        // Fall back to a normal search if the direct lookup fails.
      }
    }

    const key = `search:${stableKey({ ...request, page })}`;
    return this.cache.cached(key, CACHE_TTL.search, async () =>
      parseListing(await this.fetchHtml(buildSearchPath(request, page)))
    );
  }

  // =========================== Content Details ============================

  async getContent(contentId: string): Promise<Content> {
    return this.cache.cached(`content:${contentId}`, CACHE_TTL.content, async () =>
      parseContent(await this.fetchHtml(`/book/${encodeURIComponent(contentId)}`), contentId)
    );
  }

  // =============================== Chapters ===============================

  async getChapters(contentId: string): Promise<Chapter[]> {
    return this.cache.cached(`chapters:${contentId}`, CACHE_TTL.chapters, async () => {
      const encoded = encodeURIComponent(contentId);
      const optionHtml = await this.fetchHtml(`/ajax/chapter-option?novelId=${encoded}`);
      const chapters = parseChapterOptions(optionHtml, contentId);
      if (chapters.length > 0) return chapters;

      const archiveHtml = await this.fetchHtml(`/ajax/chapter-archive?novelId=${encoded}`);
      return parseChapterArchive(archiveHtml, contentId);
    });
  }

  // ============================= Chapter Text =============================

  async getChapterText(
    contentId: string,
    chapterId: string
  ): Promise<SourceChapterText> {
    const path = `/book/${encodeURIComponent(contentId)}/${encodeURIComponent(chapterId)}`;
    const body = parseChapterText(await this.fetchHtml(path));
    if (!body) {
      throw new ChapterUnavailableError(
        `Chapter text unavailable: ${chapterUrl(contentId, chapterId)}`
      );
    }

    return {
      format: SourceChapterTextFormat.HTML,
      body,
      resources: [],
    };
  }

  // =============================== Helpers ===============================

  private async fetchHtml(path: string): Promise<string> {
    return this.cache.cached(`html:${path}`, CACHE_TTL.content, async () => {
      const response = await this.client.get(path);
      return response.text();
    });
  }
}
