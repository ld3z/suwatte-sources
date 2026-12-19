"use httpclient";

import {
  Chapter,
  Content,
  ContentDestination,
  Delegate,
  Destination,
  HomePage,
  ItemListRequest,
  LabeledOption,
  PagedItemList,
  PickerFilter,
  SearchFilter,
  SearchRequest,
  SelectFilter,
  SortOptions,
  SourceConfiguration,
  SourceInfo,
  SourceVariant,
  UIForm,
} from "@suwatte/toolchain";

import { CACHE_TTL, SourceCache } from "../../shared/cache";
import {
  ALL_LANGUAGES,
  BASE_URL,
  COLLECTION_OPTIONS,
  ENGLISH_COLLECTION_OPTIONS,
  FEEDS,
  GENRE_OPTIONS,
  SORT_OPTIONS,
} from "./constants";
import { info, variants } from "./info";
import {
  parseCatalogResponse,
  parseRecentResponse,
  toChapters,
  toContent,
} from "./parsers";
import { buildCatalogPath, parseDeepLink } from "./search";
import { buildSettingsForm, loadPreferences, savePreferences } from "./settings";
import {
  BunkobonBookResponse,
  BunkobonCatalogResponse,
  BunkobonCollection,
  BunkobonLang,
  BunkobonRecentResponse,
  BunkobonSeriesResponse,
} from "./types";
import {
  decodeContentId,
  encodeContentId,
  formatFacetLabel,
  isBunkobonLang,
  normalizeCollection,
  seriesWebUrl,
} from "./utils";

/** Minimum series count for a tag to appear in the search tag filter. */
const TAG_FILTER_THRESHOLD = 10;

export default class Bunkobon implements Delegate {
  static info: SourceInfo = info;
  static variants: SourceVariant[] = variants;

  client = new HttpClient({
    baseUrl: BASE_URL,
    rateLimit: {
      permits: 6,
      period: 1,
    },
    headers: {
      Accept: "application/json",
    },
  });

  /** Bunkobon collection scope for this variant (`en`, `jp`), or `"all"`. */
  private readonly language: BunkobonCollection;
  private cachedFilters: SearchFilter[] | null = null;
  private cache = new SourceCache();

  constructor(args?: Record<string, unknown>) {
    this.language = normalizeCollection(args?.language ?? ALL_LANGUAGES);
  }

  getConfiguration(): SourceConfiguration {
    return {
      imageReferer: `${BASE_URL}/`,
      urlHosts: ["bunkobon.moe"],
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
    const prefs = await loadPreferences(this.language);
    const feed = FEEDS.find((f) => f.id === request.key) ?? FEEDS[0];

    if (feed.kind === "recent") {
      const data = await this.fetchRecent();
      return parseRecentResponse(data, prefs.collection, page);
    }

    return this.cache.cached(
      `feed:${feed.id}:${prefs.collection}:${page}`,
      CACHE_TTL.feed,
      async () => {
        const path = buildCatalogPath(
          {
            sort: feed.sort ? { key: feed.sort, ascending: false } : undefined,
          },
          page,
          prefs.collection,
          this.language
        );
        const response = await this.client.get(path);
        const data = await response.json<BunkobonCatalogResponse>();
        return parseCatalogResponse(data, page);
      }
    );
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

    let genreOptions = GENRE_OPTIONS;
    let tagOptions: LabeledOption[] = [];

    const facets = await this.fetchFacets();
    if (facets) {
      if (facets.genres && facets.genres.length > 0) {
        genreOptions = facets.genres.map(([name]) => ({
          id: name.toLowerCase(),
          title: formatFacetLabel(name),
        }));
      }
      if (facets.tags && facets.tags.length > 0) {
        tagOptions = facets.tags
          .filter(([, count]) => count >= TAG_FILTER_THRESHOLD)
          .sort((a, b) => b[1] - a[1])
          .map(([name]) => ({
            id: name.toLowerCase(),
            title: formatFacetLabel(name),
          }));
      }
    }

    const filters: SearchFilter[] = [];
    if (this.language === ALL_LANGUAGES) {
      filters.push(
        SearchFilter("collection", "Collection", PickerFilter(COLLECTION_OPTIONS))
      );
    } else if (this.language === "en") {
      filters.push(
        SearchFilter("collection", "Edition", PickerFilter(ENGLISH_COLLECTION_OPTIONS))
      );
    }
    filters.push(SearchFilter("genres", "Genres", SelectFilter(genreOptions, false)));
    if (tagOptions.length > 0) {
      filters.push(SearchFilter("tags", "Tags", SelectFilter(tagOptions, false)));
    }

    this.cachedFilters = filters;
    return this.cachedFilters;
  }

  async getSearchResults(
    request: SearchRequest,
    page: number
  ): Promise<PagedItemList> {
    const deepLink = parseDeepLink(request.query);
    if (deepLink && page === 1) {
      try {
        const resolvedId = await this.resolveDeepLinkContentId(deepLink);
        if (resolvedId) {
          const decoded = decodeContentId(resolvedId)!;
          const content = await this.getContent(resolvedId);
          return {
            items: [
              {
                id: resolvedId,
                title: content.title,
                coverImage: content.coverImage,
                webUrl: seriesWebUrl(decoded.id, decoded.lang),
                rating: content.rating,
                statistics: content.statistics,
              },
            ],
            isLastPage: true,
          };
        }
      } catch {
        // Fall back to regular catalog search if direct lookup fails.
      }
    }

    const prefs = await loadPreferences(this.language);
    const path = buildCatalogPath(request, page, prefs.collection, this.language);
    const response = await this.client.get(path);
    const data = await response.json<BunkobonCatalogResponse>();
    return parseCatalogResponse(data, page);
  }

  async handleURL(url: string): Promise<Destination | null> {
    const target = parseDeepLink(url);
    if (!target) return null;

    const contentId = await this.resolveDeepLinkContentId(target);
    return contentId ? ContentDestination(contentId) : null;
  }

  // =========================== Content Details ============================

  async getContent(contentId: string): Promise<Content> {
    const decoded = decodeContentId(contentId);
    if (!decoded) {
      throw new Error(`Invalid Bunkobon content id: ${contentId}`);
    }

    const series = await this.fetchSeries(decoded.id, decoded.lang);
    return toContent(series, decoded.lang);
  }

  // =============================== Chapters ===============================

  async getChapters(contentId: string): Promise<Chapter[]> {
    const decoded = decodeContentId(contentId);
    if (!decoded) {
      throw new Error(`Invalid Bunkobon content id: ${contentId}`);
    }

    const series = await this.fetchSeries(decoded.id, decoded.lang);
    return toChapters(series.books ?? [], decoded.lang);
  }

  // =============================== Settings ===============================

  async getSettingsPage(): Promise<UIForm | null> {
    const prefs = await loadPreferences(this.language);
    return buildSettingsForm(prefs, this.language);
  }

  async onFormSubmitted(_id: string, data: Record<string, unknown>): Promise<void> {
    await savePreferences(data ?? {}, this.language);
    this.cache.clearPrefix("feed:");
  }

  // =============================== Helpers ===============================

  private async fetchSeries(
    seriesId: number,
    lang: BunkobonLang
  ): Promise<BunkobonSeriesResponse> {
    return this.cache.cached(
      `series:${lang}:${seriesId}`,
      CACHE_TTL.content,
      async () => {
        const response = await this.client.get(
          `/api/series?id=${seriesId}&lang=${lang}`
        );
        return response.json<BunkobonSeriesResponse>();
      }
    );
  }

  private async fetchRecent(): Promise<BunkobonRecentResponse> {
    return this.cache.cached("recent", CACHE_TTL.feed, async () => {
      const response = await this.client.get("/api/recent");
      return response.json<BunkobonRecentResponse>();
    });
  }

  private async fetchFacets(): Promise<BunkobonCatalogResponse["facets"] | null> {
    const key = "options:facets";
    const cached = this.cache.get<BunkobonCatalogResponse["facets"] | null>(key);
    if (cached !== undefined) return cached;

    try {
      const response = await this.client.get("/api/catalog?limit=1");
      const data = await response.json<BunkobonCatalogResponse>();
      return this.cache.set(key, data.facets ?? null, CACHE_TTL.options);
    } catch {
      return null;
    }
  }

  private async resolveDeepLinkContentId(
    target: NonNullable<ReturnType<typeof parseDeepLink>>
  ): Promise<string | null> {
    if (target.kind === "series") {
      return encodeContentId(target.lang, target.id);
    }

    const response = await this.client.get(
      `/api/books?id=${target.id}&lang=${target.lang}`
    );
    const book = await response.json<BunkobonBookResponse>();
    const seriesId = book.series?.id;
    if (typeof seriesId !== "number") return null;

    const lang: BunkobonLang = isBunkobonLang(book.series?.lang)
      ? book.series.lang
      : target.lang;
    return encodeContentId(lang, seriesId);
  }
}
