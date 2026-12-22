"use httpclient";

import {
  Chapter,
  ChapterUnavailableError,
  Content,
  Delegate,
  HomePage,
  ItemListRequest,
  LabeledOption,
  PagedItemList,
  SearchFilter,
  SearchRequest,
  SelectFilter,
  SortOptions,
  SourceChapterText,
  SourceChapterTextFormat,
  SourceConfiguration,
  SourceInfo,
  TextFilter,
  UIForm,
} from "@suwatte/toolchain";

import {
  BASE_URL,
  CHAPTER_PAGE_LIMIT,
  FEEDS,
  GENRE_OPTIONS,
  SORT_OPTIONS,
  STATUS_OPTIONS,
  FeedDefinition,
} from "./constants";
import { CACHE_TTL, SourceCache, stableKey } from "../../shared/cache";
import { info } from "./info";
import {
  novelUrl,
  parseDeepLinkSlug,
  toChapterHtml,
  toChapters,
  toContent,
} from "./parsers";
import { buildListPath, buildSearchPath, parseListResponse } from "./search";
import {
  buildSettingsForm,
  loadPreferences,
  Preferences,
  savePreferences,
} from "./settings";
import {
  ChikariChapterListResponse,
  ChikariChapterRead,
  ChikariGenre,
  ChikariNovel,
  ChikariNovelListResponse,
  ChikariTag,
} from "./types";

export default class Chikari implements Delegate {
  static info: SourceInfo = info;

  client = new HttpClient({
    baseUrl: BASE_URL,
    rateLimit: {
      permits: 8,
      period: 1,
    },
    headers: {
      Accept: "application/json",
      Referer: `${BASE_URL}/`,
    },
  });

  private cachedFilters: SearchFilter[] | null = null;
  private cache = new SourceCache();

  getConfiguration(): SourceConfiguration {
    return {
      imageReferer: `${BASE_URL}/`,
    };
  }

  // =============================== Home Page ===============================

  async getHomePage(): Promise<HomePage> {
    // Fetch every feed's first page at once so the app can render them all
    // immediately instead of waiting for a round-trip per feed. Failures are
    // ignored here; getItemList will simply fetch that feed on demand.
    const prefs = await loadPreferences();
    await Promise.allSettled([
      ...FEEDS.map((feed) => this.loadFeed(feed, 1, prefs)),
      // Warm the filter vocabulary too, so opening search is instant.
      this.getFilterOptions(),
    ]);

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
    const key = `feed:${request.key}:${page}`;
    const cached = this.cache.get<PagedItemList>(key);
    if (cached) return cached;

    const prefs = await loadPreferences();
    const feed = FEEDS.find((f) => f.id === request.key) ?? FEEDS[0];
    return this.loadFeed(feed, page, prefs);
  }

  private async loadFeed(
    feed: FeedDefinition,
    page: number,
    prefs: Preferences
  ): Promise<PagedItemList> {
    const key = `feed:${feed.id}:${page}`;
    const cached = this.cache.get<PagedItemList>(key);
    if (cached) return cached;

    const path = buildListPath(
      { sort: feed.sort, statuses: feed.status ? [feed.status] : undefined },
      page,
      prefs
    );
    const response = await this.client.get(path);
    const list = parseListResponse(
      await response.json<ChikariNovelListResponse>(),
      page
    );
    return this.cache.set(key, list, CACHE_TTL.feed);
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

    const { genres: genreOptions, tags: tagOptions } = await this.getFilterOptions();

    const filters = [
      SearchFilter("genres", "Genres", SelectFilter(genreOptions ?? GENRE_OPTIONS, true)),
      SearchFilter("status", "Status", SelectFilter(STATUS_OPTIONS, false)),
      SearchFilter("min_chapters", "Minimum Chapters", TextFilter()),
    ];
    if (tagOptions) {
      filters.splice(1, 0, SearchFilter("tags", "Tags", SelectFilter(tagOptions, true)));
    }

    this.cachedFilters = filters;
    return filters;
  }

  async getSearchResults(
    request: SearchRequest,
    page: number
  ): Promise<PagedItemList> {
    const deepLinkSlug = parseDeepLinkSlug(request.query?.trim() || "");
    if (deepLinkSlug && page === 1) {
      try {
        const content = await this.getContent(deepLinkSlug);
        return {
          items: [
            {
              id: deepLinkSlug,
              title: content.title,
              coverImage: content.coverImage,
              webUrl: novelUrl(deepLinkSlug),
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
      const prefs = await loadPreferences();
      const response = await this.client.get(buildSearchPath(request, page, prefs));
      return parseListResponse(await response.json<ChikariNovelListResponse>(), page);
    });
  }

  // =========================== Content Details ============================

  async getContent(contentId: string): Promise<Content> {
    const key = `content:${contentId}`;
    const cached = this.cache.get<Content>(key);
    if (cached) return cached;

    const response = await this.client.get(`/api/novels/${contentId}`);
    const content = toContent(await response.json<ChikariNovel>());
    return this.cache.set(key, content, CACHE_TTL.content);
  }

  // =============================== Chapters ===============================

  /** Chapter lists are paginated (500 per page), so all pages are fetched and merged. */
  async getChapters(contentId: string): Promise<Chapter[]> {
    const key = `chapters:${contentId}`;
    const cached = this.cache.get<Chapter[]>(key);
    if (cached) return cached;

    const fetchPage = async (offset: number) => {
      const response = await this.client.get(
        `/api/novels/${contentId}/chapters?limit=${CHAPTER_PAGE_LIMIT}&offset=${offset}`
      );
      return response.json<ChikariChapterListResponse>();
    };

    const fetchPageWithRetry = async (offset: number) => {
      try {
        return await fetchPage(offset);
      } catch {
        return fetchPage(offset);
      }
    };

    const first = await fetchPage(0);
    const pageCount = Math.ceil((first.total ?? 0) / CHAPTER_PAGE_LIMIT);
    // A failed page must not discard the chapters from every other page.
    const results = await Promise.allSettled(
      Array.from({ length: Math.max(0, pageCount - 1) }, (_, i) =>
        fetchPageWithRetry((i + 1) * CHAPTER_PAGE_LIMIT)
      )
    );
    const rest: ChikariChapterListResponse[] = [];
    for (const result of results) {
      if (result.status === "fulfilled") rest.push(result.value);
    }

    const rawChapters = [first, ...rest].flatMap((p) => p.items ?? []);
    const chapters = toChapters(rawChapters, contentId);
    return this.cache.set(key, chapters, CACHE_TTL.chapters);
  }

  // ============================= Chapter Text =============================

  async getChapterText(
    contentId: string,
    chapterId: string
  ): Promise<SourceChapterText> {
    const response = await this.client.get(
      `/api/novels/${contentId}/chapters/${chapterId}/read`
    );
    const chapter = await response.json<ChikariChapterRead>();

    if (chapter.locked) {
      throw new ChapterUnavailableError(
        chapter.lock_reason || "This chapter is locked on chikari.moe"
      );
    }
    const body = chapter.body ? toChapterHtml(chapter.body) : "";
    if (!body) {
      throw new ChapterUnavailableError("Chapter text unavailable");
    }

    return {
      format: SourceChapterTextFormat.HTML,
      body,
      resources: [],
    };
  }

  // =============================== Settings ===============================

  async getSettingsPage(): Promise<UIForm> {
    return buildSettingsForm(await loadPreferences());
  }

  async onFormSubmitted(_id: string, data: any): Promise<void> {
    await savePreferences(data);
    // Browse feeds embed the content preferences; drop them so the next
    // request reflects the new settings instead of a stale cached page.
    this.cache.clearPrefix("feed:");
    this.cache.clearPrefix("search:");
  }

  // =============================== Helpers ===============================

  /** Genre/tag vocabularies, fetched once and shared by search and settings. */
  private async getFilterOptions(): Promise<{
    genres: LabeledOption[] | null;
    tags: LabeledOption[] | null;
  }> {
    const [genres, tags] = await Promise.all([
      this.fetchOptions<ChikariGenre>("/api/genres?novels=true", (g) => ({
        id: g.slug,
        title: g.name,
      })),
      this.fetchOptions<ChikariTag>("/api/tags?novels=true", (t) => ({
        id: String(t.id),
        title: t.name,
      })),
    ]);
    return { genres, tags };
  }

  /** Fetches filter options, or returns null so a static fallback can be used. */
  private async fetchOptions<T>(
    path: string,
    toOption: (entry: T) => LabeledOption
  ): Promise<LabeledOption[] | null> {
    const key = `options:${path}`;
    const cached = this.cache.get<LabeledOption[] | null>(key);
    if (cached !== undefined) return cached;

    try {
      const response = await this.client.get(path);
      const entries = await response.json<T[]>();
      const options =
        Array.isArray(entries) && entries.length > 0 ? entries.map(toOption) : null;
      return this.cache.set(key, options, CACHE_TTL.options);
    } catch {
      return null;
    }
  }
}
