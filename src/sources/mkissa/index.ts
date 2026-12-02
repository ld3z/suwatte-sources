"use httpclient";

import {
  Chapter,
  ChapterPage,
  Content,
  Delegate,
  HomePage,
  HttpClient as Client,
  ItemListRequest,
  NetworkRequest,
  PagedItemList,
  PickerFilter,
  SearchFilter,
  SearchRequest,
  SelectFilter,
  SortOptions,
  SourceConfiguration,
  SourceInfo,
  ToggleFilter,
} from "@suwatte/toolchain";

import { MkissaApi } from "./api";
import {
  API_HASH,
  BASE_URL,
  COUNTRY_OPTIONS,
  FEEDS,
  GENRES,
  PAGE_SIZE,
  POPULAR_SIZE,
  SORT_OPTIONS,
  VALID_COUNTRIES,
  VALID_SORTS,
} from "./constants";
import { info } from "./info";
import {
  parseChapterId,
  parseDeepLink,
  toChapterPages,
  toChapters,
  toCommunityItems,
  toContent,
  toItem,
  toItems,
  toPopularItem,
} from "./parsers";
import { ChapterPages, CommunityRail, Manga, MangaList, PopularEntry } from "./types";

const DETAIL_CACHE_MS = 60_000;
const DETAIL_CACHE_SIZE = 12;
const CHAPTER_PAGE_LIMIT = 100;

type SearchFilters = {
  genres?: { include?: string[] };
  country?: string;
  allowAdult?: boolean;
  allowUnknown?: boolean;
  denyEcchi?: boolean;
};

export default class Mkissa implements Delegate {
  static info: SourceInfo = info;

  client = new HttpClient({
    baseUrl: "https://api.mkissa.net",
    rateLimit: { permits: 5, period: 1 },
    headers: {
      Accept: "*/*",
      Origin: BASE_URL,
      Referer: `${BASE_URL}/`,
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
      "x-build-id": "194",
    },
  });

  private api = new MkissaApi(this.client);
  private detailCache = new Map<string, { at: number; promise: Promise<Manga | null> }>();

  getConfiguration(): SourceConfiguration {
    return { imageReferer: `${BASE_URL}/` };
  }

  async willRequestImage(request: NetworkRequest): Promise<NetworkRequest> {
    return {
      ...request,
      headers: {
        ...request.headers,
        Referer: `${BASE_URL}/`,
      },
    };
  }

  // =============================== Home Page ===============================

  async getHomePage(): Promise<HomePage> {
    return {
      feeds: FEEDS.map((feed) => ({
        id: feed.id,
        title: feed.title,
        content: { list: { key: feed.id } },
      })),
    };
  }

  async getItemList(request: ItemListRequest, page: number): Promise<PagedItemList> {
    const feed = FEEDS.find((candidate) => candidate.id === request.key) ?? FEEDS[0];
    if (feed.id === "popular") {
      const data = await this.api.query<{
        queryPopular?: { total?: number; recommendations?: PopularEntry[] } | null;
      }>(API_HASH.popular, {
        type: "manga",
        size: POPULAR_SIZE,
        dateRange: 1,
        page,
        allowAdult: false,
        allowUnknown: false,
      });
      const items = (data.queryPopular?.recommendations ?? [])
        .map(toPopularItem)
        .filter((item): item is NonNullable<typeof item> => Boolean(item));
      const total = data.queryPopular?.total ?? 0;
      return { items, total, isLastPage: items.length === 0 || page * POPULAR_SIZE >= total };
    }
    if (feed.id === "community") {
      if (page > 1) return { items: [], isLastPage: true };
      const data = await this.api.query<{ communityRecommendRail?: CommunityRail }>(
        API_HASH.community,
        { size: 24, allowAdult: false, denyEcchi: false }
      );
      return { items: toCommunityItems(data.communityRecommendRail ?? {}), isLastPage: true };
    }
    const list = await this.browse(
      {
        sortBy: feed.sortBy,
        allowAdult: false,
        allowUnknown: false,
        denyEcchi: false,
      },
      page
    );
    return list;
  }

  // =============================== Search =================================

  async getSortOptions(): Promise<SortOptions> {
    return { options: SORT_OPTIONS, disableOrdering: true };
  }

  async getSearchFilters(): Promise<SearchFilter[]> {
    return [
      SearchFilter("genres", "Genres", SelectFilter(GENRES, true)),
      SearchFilter("country", "Origin", PickerFilter(COUNTRY_OPTIONS)),
      SearchFilter("allowAdult", "Include Adult", ToggleFilter()),
      SearchFilter("allowUnknown", "Include Unknown", ToggleFilter()),
      SearchFilter("denyEcchi", "Hide Ecchi", ToggleFilter()),
    ];
  }

  async getSearchResults(request: SearchRequest, page: number): Promise<PagedItemList> {
    const query = request.query?.trim() ?? "";
    const deepLink = parseDeepLink(query);
    if (deepLink && page === 1) {
      try {
        const manga = await this.fetchManga(deepLink);
        if (manga) return { items: [toItem(manga)], isLastPage: true };
      } catch {
        // Fall through to the regular catalog search.
      }
    }

    const filters = (request.filters ?? {}) as SearchFilters;
    const key = request.sort?.key;
    return this.browse(
      {
        query: query || undefined,
        sortBy: key && VALID_SORTS.has(key) ? key : undefined,
        genres: filters.genres?.include?.filter(Boolean),
        country: filters.country && VALID_COUNTRIES.has(filters.country) ? filters.country : undefined,
        allowAdult: Boolean(filters.allowAdult),
        allowUnknown: Boolean(filters.allowUnknown),
        denyEcchi: Boolean(filters.denyEcchi),
      },
      page
    );
  }

  // =========================== Content Details ============================

  async getContent(contentId: string): Promise<Content> {
    const manga = await this.fetchManga(contentId);
    if (!manga) throw new Error(`Manga not found: ${BASE_URL}/manga/${contentId}`);
    return toContent(manga);
  }

  // =============================== Chapters ===============================

  async getChapters(contentId: string): Promise<Chapter[]> {
    const manga = await this.fetchManga(contentId);
    if (!manga) throw new Error(`Manga not found: ${BASE_URL}/manga/${contentId}`);
    return toChapters(manga);
  }

  // ============================ Chapter Pages =============================

  async getChapterPages(contentId: string, chapterId: string): Promise<ChapterPage[]> {
    const { chapter, type } = parseChapterId(chapterId);
    if (!chapter) throw new Error("Invalid chapter id.");
    const data = await this.api.querySigned<{ chapterPages?: ChapterPages }>(
      API_HASH.chapterPages,
      {
        mangaId: contentId,
        translationType: type,
        chapterString: chapter,
        limit: CHAPTER_PAGE_LIMIT,
        offset: 0,
      }
    );
    const pages = data.chapterPages;
    const groups = pages?.edges ?? [];
    if (!groups.length) throw new Error(`No pages available for chapter ${chapter}.`);
    const first = toChapterPages(contentId, chapterId, groups);
    if (!first.length) throw new Error(`No images available for chapter ${chapter}.`);
    const total = pages?.pageInfo?.total ?? 1;
    for (let offset = 1; offset < total; offset++) {
      const extra = await this.api.querySigned<{ chapterPages?: ChapterPages }>(
        API_HASH.chapterPages,
        {
          mangaId: contentId,
          translationType: type,
          chapterString: chapter,
          limit: CHAPTER_PAGE_LIMIT,
          offset,
        }
      );
      first.push(...toChapterPages(contentId, chapterId, extra.chapterPages?.edges ?? []));
    }
    return first;
  }

  // =============================== Helpers ===============================

  private browse(
    args: {
      query?: string;
      sortBy?: string;
      genres?: string[];
      country?: string;
      allowAdult: boolean;
      allowUnknown: boolean;
      denyEcchi: boolean;
    },
    page: number
  ): Promise<PagedItemList> {
    const search: Record<string, unknown> = {
      isManga: true,
      listProfile: "browse",
      allowAdult: args.allowAdult,
      allowUnknown: args.allowUnknown,
      denyEcchi: args.denyEcchi,
      lite: false,
    };
    if (args.query) search.query = args.query;
    if (args.sortBy) search.sortBy = args.sortBy;
    if (args.genres?.length) search.genres = args.genres;
    if (args.country) search.countryOrigin = args.country;
    return this.api
      .query<{ mangas?: MangaList }>(API_HASH.browse, {
        search,
        limit: PAGE_SIZE,
        page,
        translationType: "sub",
      })
      .then((data) => {
        const { items, total } = toItems(data.mangas ?? {});
        return {
          items,
          total,
          isLastPage: items.length === 0 || (total ? page * PAGE_SIZE >= total : items.length < PAGE_SIZE),
        };
      });
  }

  private fetchManga(id: string): Promise<Manga | null> {
    const now = Date.now();
    const cached = this.detailCache.get(id);
    if (cached && now - cached.at < DETAIL_CACHE_MS) return cached.promise;

    const promise = this.api
      .query<{ manga?: Manga }>(API_HASH.detail, {
        _id: id,
        search: {
          allowAdult: true,
          allowUnknown: true,
          denyEcchi: false,
          lite: false,
          forMe: false,
        },
      })
      .then((data) => data.manga ?? null)
      .catch((error: unknown) => {
        if (this.detailCache.get(id)?.promise === promise) this.detailCache.delete(id);
        throw error;
      });
    this.detailCache.set(id, { at: now, promise });
    while (this.detailCache.size > DETAIL_CACHE_SIZE) {
      this.detailCache.delete(this.detailCache.keys().next().value as string);
    }
    return promise;
  }
}
