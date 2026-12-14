"use httpclient";

import {
  Chapter,
  ChapterPage,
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
  SourceConfiguration,
  SourceInfo,
  TextFilter,
  ToggleFilter,
  UIForm,
} from "@suwatte/toolchain";

import {
  BASE_URL,
  BROWSE_LIMIT,
  DEFAULT_CONTENT_TYPES,
  FEEDS,
  GENRE_OPTIONS,
  SORT_OPTIONS,
  STATUS_OPTIONS,
  TAG_EXCLUSION_THRESHOLD,
  TYPE_OPTIONS,
} from "./constants";
import { CACHE_TTL, SourceCache } from "../../shared/cache";
import { appHeaders, IMAGE_USER_AGENT } from "./fingerprint";
import { info } from "./info";
import {
  prefersStrip,
  toChapterPages,
  toChapters,
  toContent,
  toItem,
} from "./parsers";
import { buildSearchPath, parseDeepLinkId, parseSearchResponse } from "./search";
import {
  allowedContentRatings,
  buildSettingsForm,
  loadPreferences,
  savePreferences,
} from "./settings";
import {
  AtsumaruAllChaptersResponse,
  AtsumaruAvailableFilters,
  AtsumaruBrowseResponse,
  AtsumaruMangaInfo,
  AtsumaruMangaPageResponse,
  AtsumaruReadChapterResponse,
  AtsumaruSearchResponse,
  AtsumaruTag,
} from "./types";
import { isApiRequest, matchesHiddenKeyword } from "./utils";

/** Matches the app's PREFETCH_FRESH window for reused chapter responses (5 minutes). */
const PREFETCH_FRESH_MS = 5 * 60 * 1000;

export default class Atsumaru implements Delegate {
  static info: SourceInfo = info;

  client = new HttpClient({
    baseUrl: BASE_URL,
    rateLimit: {
      permits: 6,
      period: 1,
    },
    headers: appHeaders(),
  });

  constructor() {
    // The Android app uses its browser user agent for image bytes; API and
    // search calls keep the AtsuAndroid user agent from the client config.
    this.client.interceptors.request.use((request) => {
      if (!isApiRequest(request.url)) {
        request.headers.set("User-Agent", IMAGE_USER_AGENT);
      }
      return request;
    });
  }

  /** Scanlator id -> name, per content id. */
  private scanlatorMapCache = new Map<string, Map<string, string>>();
  /**
   * The app's `MangaInfo`, fetched from `/api/manga/info`. It carries the
   * `forceStrip` / `stripOverrides` flags that decide reader layout and are
   * absent from `/api/manga/page`.
   */
  private mangaInfoCache = new Map<string, AtsumaruMangaInfo>();
  /** Like the app's `warmed` map: chapter page lists stay fresh for 5 minutes. */
  private pageCache = new Map<string, { fetchedAt: number; pages: ChapterPage[] }>();
  private cachedFilters: SearchFilter[] | null = null;
  /** Shared cache for feed pages, series details, chapter lists and filter options. */
  private cache = new SourceCache();

  getConfiguration(): SourceConfiguration {
    return {
      imageReferer: `${BASE_URL}/`,
      // Users on some networks get pages that decode with overlapping panels
      // unless they use a VPN. Route image bytes through this source's client
      // so they take the same request path as the API calls, which work for
      // those users.
      useClientForImageRequests: true,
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
          `types=${(prefs.contentTypes ?? DEFAULT_CONTENT_TYPES).join(",")}`,
          "mediums=Comic",
          `contentRatings=${allowedContentRatings(prefs.maxContentRating).join(",")}`,
        ];
        if (prefs.showAdult) params.push("adult=1");
        if (feed.timeframe) params.push(`timeframe=${feed.timeframe}`);
        // The browse endpoint excludes by tag id; site genres are tag-table ids too,
        // so both preference groups flow through `excludedTags`.
        const excludedTagIds = new Set([...prefs.excludedGenres, ...prefs.excludedTags]);
        if (excludedTagIds.size > 0) {
          params.push(`excludedTags=${[...excludedTagIds].join(",")}`);
        }

        const response = await this.client.get(
          `/api/home2/${feed.endpoint}?${params.join("&")}`
        );
        const data = await response.json<AtsumaruBrowseResponse>();
        const rawItems = data.items || [];

        // Items without a chapter count are kept since they can't be checked.
        const items = rawItems
          .filter(
            (item) =>
              typeof item.chapterCount !== "number" ||
              item.chapterCount >= prefs.minChapters
          )
          .filter((item) => !matchesHiddenKeyword(item, prefs.hiddenKeywords))
          .map(toItem);

        return {
          items,
          isLastPage: rawItems.length < BROWSE_LIMIT,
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
    let tagOptions: LabeledOption[] = [];

    const data = await this.fetchAvailableFilters();
    if (data) {
      genreOptions = toOptions(
        data.genres?.map((g) => ({ id: String(g.id), name: g.name })),
        genreOptions
      );
      typeOptions = toOptions(data.types, typeOptions);
      statusOptions = toOptions(data.statuses, statusOptions);
      tagOptions = toTagOptions(data.tags ?? []);
    }

    this.cachedFilters = [
      SearchFilter("genres", "Genres", SelectFilter(genreOptions, true)),
      SearchFilter("types", "Content Type", SelectFilter(typeOptions, false)),
      SearchFilter("status", "Publishing Status", SelectFilter(statusOptions, false)),
      SearchFilter("year", "Release Year (e.g. 2024)", TextFilter()),
      SearchFilter("min_chapters", "Minimum Chapters", TextFilter()),
      SearchFilter("official", "Only Official Translations", ToggleFilter()),
    ];
    if (tagOptions.length > 0) {
      this.cachedFilters.splice(
        1,
        0,
        SearchFilter("tags", "Tags", SelectFilter(tagOptions, true))
      );
    }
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
              webUrl: `${BASE_URL}/manga/${deepLinkId}`,
              rating: content.rating,
            },
          ],
          isLastPage: true,
        };
      } catch {
        // Fall back to a normal search if the direct lookup fails.
      }
    }

    const prefs = await loadPreferences();
    const response = await this.client.get(buildSearchPath(request, page, prefs));
    const data = await response.json<AtsumaruSearchResponse>();
    return parseSearchResponse(data, page, prefs.hiddenKeywords);
  }

  // =========================== Content Details ============================

  async getContent(contentId: string): Promise<Content> {
    return this.cache.cached(`content:${contentId}`, CACHE_TTL.content, async () => {
      const [response, mangaInfo] = await Promise.all([
        this.client.get(`/api/manga/page?id=${contentId}`),
        this.getMangaInfo(contentId),
      ]);
      const data = await response.json<AtsumaruMangaPageResponse>();
      const page = data.mangaPage;

      if (page.scanlators && Array.isArray(page.scanlators)) {
        this.scanlatorMapCache.set(
          contentId,
          new Map(page.scanlators.map((s) => [s.id, s.name]))
        );
      }

      return toContent(page, contentId, prefersStrip(mangaInfo));
    });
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

  async getChapterPages(
    contentId: string,
    chapterId: string
  ): Promise<ChapterPage[]> {
    // The app reuses a warmed chapter response while it is still fresh.
    const key = `${contentId}:${chapterId}`;
    const cached = this.pageCache.get(key);
    if (cached && Date.now() - cached.fetchedAt < PREFETCH_FRESH_MS) {
      return cached.pages;
    }

    const response = await this.client.get(
      `/api/read/chapter?mangaId=${contentId}&chapterId=${chapterId}`
    );
    const data = await response.json<AtsumaruReadChapterResponse>();
    const pages = toChapterPages(data.readChapter?.pages || []);

    if (pages.length > 0) {
      this.pageCache.set(key, { fetchedAt: Date.now(), pages });
    }
    return pages;
  }

  // =============================== Settings ===============================

  async getSettingsPage(): Promise<UIForm> {
    const [prefs, tagOptions] = await Promise.all([
      loadPreferences(),
      this.fetchTagOptions(),
    ]);
    return buildSettingsForm(prefs, tagOptions);
  }

  async onFormSubmitted(_id: string, data: any): Promise<void> {
    await savePreferences(data);
    // Feed pages embed the preferences; drop them so the next load uses the new settings.
    this.cache.clearPrefix("feed:");
  }

  // =============================== Helpers ===============================

  /** Fetches the filter vocabulary once; shared by search filters and settings. */
  private async fetchAvailableFilters(): Promise<AtsumaruAvailableFilters | null> {
    const key = "options:availableFilters";
    const cached = this.cache.get<AtsumaruAvailableFilters | null>(key);
    if (cached !== undefined) return cached;
    try {
      const response = await this.client.get("/api/explore/availableFilters");
      return this.cache.set(key, await response.json<AtsumaruAvailableFilters>(), CACHE_TTL.options);
    } catch {
      // Keep the static fallback options if the request fails.
      return null;
    }
  }

  /** Tag options for the Excluded Tags control, or null so the control is omitted. */
  private async fetchTagOptions(): Promise<LabeledOption[] | null> {
    const data = await this.fetchAvailableFilters();
    if (!data) return null;
    const tagOptions = toTagOptions(data.tags ?? []);
    return tagOptions.length > 0 ? tagOptions : null;
  }

  /** `moe.atsu.reader.AtsuSource.info()` equivalent, cached per content id. */
  private async getMangaInfo(contentId: string): Promise<AtsumaruMangaInfo | null> {
    const cached = this.mangaInfoCache.get(contentId);
    if (cached) {
      return cached;
    }

    try {
      const response = await this.client.get(
        `/api/manga/info?mangaId=${contentId}`
      );
      const data = await response.json<AtsumaruMangaInfo>();
      if (data && typeof data === "object" && typeof data.id === "string") {
        this.mangaInfoCache.set(contentId, data);
        return data;
      }
    } catch {
      // Fall back to the content-type reading mode when this endpoint fails.
    }
    return null;
  }

  private async getScanlators(contentId: string): Promise<Map<string, string>> {
    const cached = this.scanlatorMapCache.get(contentId);
    if (cached) return cached;

    const response = await this.client.get(`/api/manga/page?id=${contentId}`);
    const data = await response.json<AtsumaruMangaPageResponse>();
    const scanlators = new Map(
      (data.mangaPage?.scanlators || []).map((s) => [s.id, s.name])
    );
    this.scanlatorMapCache.set(contentId, scanlators);
    return scanlators;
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

/** Popular tags as options; the raw vocabulary (thousands of tags) is too large for a select. */
function toTagOptions(tags: AtsumaruTag[]): LabeledOption[] {
  const useCount = (t: AtsumaruTag) =>
    (t.safeCount ?? 0) + (t.adultCount ?? 0);
  return tags
    .filter((t) => useCount(t) >= TAG_EXCLUSION_THRESHOLD)
    .sort((a, b) => useCount(b) - useCount(a))
    .map((t) => ({ id: String(t.id), title: t.name }));
}
