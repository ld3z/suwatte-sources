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
  ToggleFilter,
  UIForm,
} from "@suwatte/toolchain";

import {
  BASE_URL,
  BROWSE_LIMIT,
  FEEDS,
  GENRE_OPTIONS,
  SORT_OPTIONS,
  STATUS_OPTIONS,
  TYPE_OPTIONS,
} from "./constants";
import { info } from "./info";
import { renderNovelChapter, toChapters, toContent, toItem } from "./parsers";
import { buildSearchPath, parseDeepLinkId, parseSearchResponse } from "./search";
import { buildSettingsForm, loadPreferences, savePreferences } from "./settings";
import {
  AtsumaruAllChaptersResponse,
  AtsumaruAvailableFilters,
  AtsumaruBrowseResponse,
  AtsumaruMangaPageResponse,
  AtsumaruReadNovelChapterResponse,
  AtsumaruSearchResponse,
} from "./types";

import { CACHE_TTL, SourceCache, stableKey } from "../../shared/cache";

export default class AtsumaruNovels implements Delegate {
  static info: SourceInfo = info;

  client = new HttpClient({
    baseUrl: BASE_URL,
    rateLimit: {
      permits: 6,
      period: 1,
    },
    headers: {
      Accept: "*/*",
      "Content-Type": "application/json",
    },
  });

  /** Scanlator id -> name, per content id. */
  private scanlatorMapCache = new Map<string, Map<string, string>>();
  private cachedFilters: SearchFilter[] | null = null;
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
    const prefs = await loadPreferences();
    const feed = FEEDS.find((f) => f.id === request.key) ?? FEEDS[0];

    return this.cache.cached(
      `feed:${request.key}:${page}`,
      CACHE_TTL.feed,
      async () => {
        const params = [
          `offset=${(page - 1) * BROWSE_LIMIT}`,
          `limit=${BROWSE_LIMIT}`,
          "mediums=Novel",
        ];
        if (prefs.showAdult) params.push("adult=1");
        if (prefs.excludedGenres.length > 0) {
          params.push(`excludedTags=${prefs.excludedGenres.join(",")}`);
        }
        if (feed.timeframe) params.push(`timeframe=${feed.timeframe}`);

        const response = await this.client.get(
          `/api/home2/${feed.endpoint}?${params.join("&")}`
        );
        const data = await response.json<AtsumaruBrowseResponse>();
        const items = (data.items || []).map(toItem);

        return {
          items,
          isLastPage: items.length < BROWSE_LIMIT,
        };
      }
    );
  }

  // =============================== Search ===============================

  async getSortOptions(): Promise<SortOptions> {
    return {
      options: SORT_OPTIONS,
    };
  }

  async getSearchFilters(): Promise<SearchFilter[]> {
    if (this.cachedFilters) {
      return this.cachedFilters;
    }

    let genreOptions = GENRE_OPTIONS;
    let typeOptions = TYPE_OPTIONS;
    let statusOptions = STATUS_OPTIONS;

    const data = await this.fetchAvailableFilters();
    if (data) {
      genreOptions = toOptions(
        data.genres?.map((g) => ({ id: String(g.id), name: g.name })),
        genreOptions
      );
      typeOptions = toOptions(data.types, typeOptions);
      statusOptions = toOptions(data.statuses, statusOptions);
    }

    this.cachedFilters = [
      SearchFilter("genres", "Genres", SelectFilter(genreOptions, true)),
      SearchFilter("types", "Content Type", SelectFilter(typeOptions, false)),
      SearchFilter("status", "Publishing Status", SelectFilter(statusOptions, false)),
      SearchFilter("year", "Release Year (e.g. 2024)", TextFilter()),
      SearchFilter("min_chapters", "Minimum Chapters", TextFilter()),
      SearchFilter("official", "Only Official Translations", ToggleFilter()),
    ];
    return this.cachedFilters;
  }

  async getSearchResults(
    request: SearchRequest,
    page: number
  ): Promise<PagedItemList> {
    const deepLinkId = parseDeepLinkId(request.query?.trim() || "");
    if (deepLinkId) {
      try {
        const content = await this.getContent(deepLinkId);
        return {
          items: [
            {
              id: deepLinkId,
              title: content.title,
              coverImage: content.coverImage,
              webUrl: `${BASE_URL}/novel/${deepLinkId}`,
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
      const { showAdult } = await loadPreferences();
      const response = await this.client.get(buildSearchPath(request, page, showAdult));
      const data = await response.json<AtsumaruSearchResponse>();
      return parseSearchResponse(data, page);
    });
  }

  // =========================== Content Details ============================

  async getContent(contentId: string): Promise<Content> {
    return this.cache.cached(`content:${contentId}`, CACHE_TTL.content, async () =>
      toContent(await this.fetchSeriesPage(contentId), contentId)
    );
  }

  // =============================== Chapters ===============================

  async getChapters(contentId: string): Promise<Chapter[]> {
    return this.cache.cached(`chapters:${contentId}`, CACHE_TTL.chapters, async () => {
      const [scanlators, chaptersResponse] = await Promise.all([
        this.getScanlators(contentId),
        this.client.get(`/api/manga/allChapters?mangaId=${contentId}`),
      ]);
      const data = await chaptersResponse.json<AtsumaruAllChaptersResponse>();
      return toChapters(data.chapters || [], scanlators, contentId);
    });
  }

  // ============================= Chapter Text =============================

  async getChapterText(
    contentId: string,
    chapterId: string
  ): Promise<SourceChapterText> {
    const response = await this.client.get(
      `/api/read/novelChapter?mangaId=${contentId}&chapterId=${chapterId}`
    );
    const data = await response.json<AtsumaruReadNovelChapterResponse>();
    const novelChapter = data.readNovelChapter;

    if (!novelChapter || !Array.isArray(novelChapter.paragraphs)) {
      throw new ChapterUnavailableError("Chapter text unavailable");
    }

    const { body, resources } = renderNovelChapter(novelChapter);
    return {
      format: SourceChapterTextFormat.HTML,
      body,
      resources,
    };
  }

  // =============================== Settings ===============================

  async getSettingsPage(): Promise<UIForm> {
    return buildSettingsForm(await loadPreferences());
  }

  async onFormSubmitted(_id: string, data: any): Promise<void> {
    await savePreferences(data);
    this.cache.clearPrefix("feed:");
    this.cache.clearPrefix("search:");
  }

  // =============================== Helpers ===============================

  /** Fetches the filter vocabulary once, shared with settings if needed later. */
  private async fetchAvailableFilters(): Promise<AtsumaruAvailableFilters | null> {
    const key = "options:availableFilters";
    const cached = this.cache.get<AtsumaruAvailableFilters | null>(key);
    if (cached !== undefined) return cached;
    try {
      const response = await this.client.get("/api/explore/availableFilters");
      return this.cache.set(key, await response.json<AtsumaruAvailableFilters>(), CACHE_TTL.options);
    } catch {
      // Keep the static fallback options if the request fails, and remember
      // the failure so repeated searches do not refetch.
      return this.cache.set(key, null, CACHE_TTL.options);
    }
  }

  /**
   * The series page request is shared by content details and the scanlator map,
   * so opening a chapter list directly does not fetch it twice.
   */
  private fetchSeriesPage(contentId: string): Promise<AtsumaruMangaPageResponse["mangaPage"]> {
    return this.cache.cached(`mangaPage:${contentId}`, CACHE_TTL.content, async () => {
      const response = await this.client.get(`/api/manga/page?id=${contentId}`);
      const data = await response.json<AtsumaruMangaPageResponse>();
      const page = data.mangaPage;
      if (page.scanlators && Array.isArray(page.scanlators)) {
        this.scanlatorMapCache.set(
          contentId,
          new Map(page.scanlators.map((s) => [s.id, s.name]))
        );
      }
      return page;
    });
  }

  private async getScanlators(contentId: string): Promise<Map<string, string>> {
    const cached = this.scanlatorMapCache.get(contentId);
    if (cached) return cached;

    try {
      await this.fetchSeriesPage(contentId);
      return this.scanlatorMapCache.get(contentId) ?? new Map();
    } catch {
      // The scanlator map is decorative; chapters must still render.
      return new Map();
    }
  }
}

/** Maps API `{ id, name }` entries to options, or returns the fallback if there are none. */
function toOptions(
  entries: { id: string; name: string }[] | undefined,
  fallback: LabeledOption[]
): LabeledOption[] {
  return entries && entries.length > 0
    ? entries.map((e) => ({ id: e.id, title: e.name }))
    : fallback;
}
