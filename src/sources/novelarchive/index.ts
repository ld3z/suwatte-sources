"use httpclient";

import {
  Chapter,
  Content,
  Delegate,
  HomePage,
  ItemListRequest,
  LabeledOption,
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
} from "@suwatte/toolchain";

import { CACHE_TTL, SourceCache, stableKey } from "../../shared/cache";
import { isCloudflareError } from "../../shared/cloudflare";
import {
  BASE_URL,
  FEEDS,
  GENRE_MATCH_OPTIONS,
  GENRE_OPTIONS,
  SHORT_LIST_LIMIT,
  SORT_OPTIONS,
  STATUS_OPTIONS,
} from "./constants";
import { info } from "./info";
import {
  novelUrl,
  parseDeepLinkId,
  parseListResponse,
  toChapterHtml,
  toChapters,
  toContent,
} from "./parsers";
import { buildListPath, buildSearchPath } from "./search";
import { escapeHtml } from "./utils";
import {
  NovelArchiveChapterResponse,
  NovelArchiveGenre,
  NovelArchiveListResponse,
  NovelArchiveNovel,
  NovelArchiveNovelResponse,
} from "./types";

/** The API answers failed chapter reads with an `error` object instead of `chapter`. */
type ChapterResponse = NovelArchiveChapterResponse & { error?: { message?: string } };

/** Don't let a stalled chapter request leave the reader loading forever. */
const CHAPTER_TEXT_TIMEOUT_MS = 15_000;

export default class NovelArchive implements Delegate {
  static info: SourceInfo = info;

  client = new HttpClient({
    baseUrl: `${BASE_URL}/api`,
    cloudflareResolutionURL: BASE_URL,
    rateLimit: {
      permits: 6,
      period: 1,
    },
    headers: {
      Accept: "application/json",
      Referer: `${BASE_URL}/`,
    },
  });

  private cachedFilters: SearchFilter[] | null = null;
  /** Caches every JSON response by path, deduping novel/details/feed requests. */
  private cache = new SourceCache();

  getConfiguration(): SourceConfiguration {
    return {
      imageReferer: `${BASE_URL}/`,
    };
  }

  // =============================== Home Page ===============================

  async getHomePage(): Promise<HomePage> {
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
    if (feed.endpoint) {
      if (page > 1) return { items: [], isLastPage: true };
      const data = await this.fetchJson<NovelArchiveListResponse>(
        `${feed.endpoint}?limit=${SHORT_LIST_LIMIT}`
      );
      return parseListResponse(data, false);
    }

    const path = buildListPath({ sort: feed.sort, status: feed.status }, page);
    return parseListResponse(await this.fetchJson<NovelArchiveListResponse>(path), true);
  }

  // =============================== Search ===============================

  async getSortOptions(): Promise<SortOptions> {
    return {
      options: SORT_OPTIONS,
      disableOrdering: true,
    };
  }

  async getSearchFilters(): Promise<SearchFilter[]> {
    if (this.cachedFilters) {
      return this.cachedFilters;
    }

    const genreOptions = await this.fetchGenreOptions();
    const filters = [
      SearchFilter("genres", "Genres", SelectFilter(genreOptions ?? GENRE_OPTIONS, true)),
      SearchFilter("genre_match", "Genre Matching", PickerFilter(GENRE_MATCH_OPTIONS)),
      SearchFilter("status", "Status", PickerFilter(STATUS_OPTIONS)),
    ];
    if (genreOptions) {
      this.cachedFilters = filters;
    }
    return filters;
  }

  async getSearchResults(
    request: SearchRequest,
    page: number
  ): Promise<PagedItemList> {
    const deepLinkId = parseDeepLinkId(request.query?.trim() || "");
    if (deepLinkId && page === 1) {
      try {
        const content = await this.getContent(deepLinkId);
        return {
          items: [
            {
              id: deepLinkId,
              title: content.title,
              coverImage: content.coverImage,
              webUrl: novelUrl(deepLinkId),
              rating: content.rating,
            },
          ],
          isLastPage: true,
        };
      } catch {
        // Fall back to a normal search if the direct lookup fails.
      }
    }

    const key = `search:${stableKey({ ...request, page })}`;
    return this.cache.cached(key, CACHE_TTL.search, async () => {
      const path = buildSearchPath(request, page);
      return parseListResponse(await this.fetchJson<NovelArchiveListResponse>(path), true);
    });
  }

  // =========================== Content Details ============================

  async getContent(contentId: string): Promise<Content> {
    return toContent(await this.fetchNovel(contentId));
  }

  // =============================== Chapters ===============================

  async getChapters(contentId: string): Promise<Chapter[]> {
    return toChapters(await this.fetchNovel(contentId));
  }

  // ============================= Chapter Text =============================

  /** `prefetch=1` skips the full chapter-name list and the view count. */
  async getChapterText(
    contentId: string,
    chapterId: string
  ): Promise<SourceChapterText> {
    const path = `/novels/${encodeURIComponent(contentId)}/chapters/${encodeURIComponent(chapterId)}?prefetch=1`;
    const cacheKey = `text:${path}`;

    const cached = this.cache.get<string>(cacheKey);
    if (cached !== undefined) return this.chapterText(cached);

    let data: ChapterResponse;
    try {
      const response = await this.client.get(path, {
        timeout: CHAPTER_TEXT_TIMEOUT_MS,
      });
      data = await response.json<ChapterResponse>();
    } catch (error) {
      const detail = isCloudflareError(error)
        ? "Novel Archive is showing a Cloudflare challenge."
        : `Request failed${(error as any)?.response?.status ? ` (HTTP ${(error as any).response.status})` : ""}.`;
      return this.chapterError(detail);
    }

    const body = data.chapter?.content ? toChapterHtml(data.chapter.content) : "";
    if (!body) {
      return this.chapterError(
        data.error?.message?.trim() ||
          "Novel Archive did not return any text for this chapter."
      );
    }

    this.cache.set(cacheKey, body, CACHE_TTL.text);
    return this.chapterText(body);
  }

  // =============================== Helpers ===============================

  private chapterText(body: string): SourceChapterText {
    return { format: SourceChapterTextFormat.HTML, body, resources: [] };
  }

  /** Render failures as reader text; throwing leaves the chapter loading forever. */
  private chapterError(message: string): SourceChapterText {
    return this.chapterText(
      "<h3>Chapter unavailable</h3>" +
        `<p>${escapeHtml(message)}</p>` +
        "<p>Check the website.</p>"
    );
  }

  private async fetchNovel(id: string): Promise<NovelArchiveNovel> {
    const data = await this.fetchJson<NovelArchiveNovelResponse>(
      `/novels/${encodeURIComponent(id)}`
    );
    return data.novel;
  }

  /** Fetches the live genre list, or returns null so the static fallback can be used. */
  private async fetchGenreOptions(): Promise<LabeledOption[] | null> {
    try {
      const data = await this.fetchJson<{ genres: NovelArchiveGenre[] }>("/novels/genres");
      const genres = (data.genres ?? []).filter((g) => g.value && g.label);
      return genres.length > 0 ? genres.map((g) => ({ id: g.value, title: g.label })) : null;
    } catch {
      return null;
    }
  }

  private async fetchJson<T>(path: string): Promise<T> {
    return this.cache.cached(`json:${path}`, CACHE_TTL.content, async () => {
      const response = await this.client.get(path);
      return response.json<T>();
    });
  }
}
