"use httpclient";

import {
  Chapter,
  ChapterPage,
  ChapterUnavailableError,
  Content,
  Delegate,
  HomePage,
  ItemListRequest,
  PagedItemList,
  SearchFilter,
  SearchRequest,
  SelectFilter,
  SortOptions,
  SourceConfiguration,
  SourceInfo,
  TextFilter,
} from "@suwatte/toolchain";

import { CACHE_TTL, SourceCache, stableKey } from "../../shared/cache";
import {
  API_URL,
  BASE_URL,
  FEEDS,
  PAGE_SIZE,
  SORT_OPTIONS,
  SORT_RECENT,
} from "./constants";
import { info } from "./info";
import {
  parseDeepLinkId,
  toChapterPages,
  toChapters,
  toContent,
  toItem,
  toItems,
} from "./parsers";
import {
  ApiResponse,
  ChapterDetail,
  GenreEntry,
  HomeData,
  Pagination,
  SeriesDetail,
  TitleSummary,
} from "./types";

type Json = ApiResponse<unknown> & { pagination?: Pagination };
type Params = Record<string, string | number | undefined>;

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";

/** Turns a parameter object into a query string, dropping empty values. */
function queryString(params: Params): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === "") continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return parts.length ? `?${parts.join("&")}` : "";
}

export default class BaeToon implements Delegate {
  static info: SourceInfo = info;

  client = new HttpClient({
    baseUrl: API_URL,
    cloudflareResolutionURL: BASE_URL,
    rateLimit: { permits: 6, period: 1 },
    headers: {
      Accept: "application/json, text/plain, */*",
      Referer: `${BASE_URL}/`,
      "User-Agent": USER_AGENT,
      "Accept-Language": "en-US,en;q=0.9",
    },
  });

  private cache = new SourceCache();

  getConfiguration(): SourceConfiguration {
    return { imageReferer: `${BASE_URL}/` };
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

  // ============================== Item List ===============================

  async getItemList(request: ItemListRequest, page: number): Promise<PagedItemList> {
    const feed = FEEDS.find((f) => f.id === request.key) ?? FEEDS[0];

    if (feed.source.kind === "home" || feed.source.kind === "sidebar") {
      const home = await this.getHome();
      const list =
        feed.source.kind === "home"
          ? (home as Record<string, TitleSummary[] | undefined>)[feed.source.key] ?? []
          : home.sidebarHot?.[feed.source.period] ?? [];
      const start = (Math.max(1, page) - 1) * PAGE_SIZE;
      return {
        items: toItems(list.slice(start, start + PAGE_SIZE)),
        isLastPage: start + PAGE_SIZE >= list.length,
      };
    }

    const params: Params = {
      sort: feed.source.sort,
      page,
      limit: PAGE_SIZE,
    };
    if (feed.source.genre) params.tag = feed.source.genre;
    return this.search(params, stableKey({ feed: feed.id, page }));
  }

  // =============================== Search ===============================

  async getSortOptions(): Promise<SortOptions> {
    return { options: SORT_OPTIONS };
  }

  async getSearchFilters(): Promise<SearchFilter[]> {
    const genres = await this.getGenres().catch((): GenreEntry[] => []);
    const options = genres
      .map((genre) => ({ id: genre.name, title: genre.name }))
      .sort((a, b) => a.title.localeCompare(b.title));
    return [
      SearchFilter("genres", "Genre", SelectFilter(options)),
      SearchFilter("author", "Author", TextFilter()),
      SearchFilter("keywords", "Keywords", TextFilter()),
    ];
  }

  async getSearchResults(request: SearchRequest, page: number): Promise<PagedItemList> {
    const query = request.query?.trim() ?? "";
    const deepLinkId = parseDeepLinkId(query);
    if (deepLinkId && page === 1) {
      try {
        const series = await this.getSeries(deepLinkId);
        return { items: [toItem(summaryOf(series))], isLastPage: true };
      } catch (error) {
        if (isCloudflare(error)) throw error;
        // A bad link falls back to an ordinary search.
      }
    }

    const filters = (request.filters ?? {}) as Record<string, unknown>;
    const selected = (id: string): string | undefined => {
      const value = filters[id] as { include?: string[] } | undefined;
      return value?.include?.[0];
    };
    const text = (id: string): string | undefined => {
      const value = filters[id];
      return typeof value === "string" && value.trim() ? value.trim() : undefined;
    };

    const params: Params = {
      page,
      limit: PAGE_SIZE,
      sort: request.sort?.key ?? SORT_RECENT,
      text: query || undefined,
      tag: selected("genres"),
      author: text("author"),
      keywords: text("keywords"),
    };
    return this.search(params, stableKey({ query, sort: params.sort, filters, page }));
  }

  // =========================== Content Details ============================

  async getContent(contentId: string): Promise<Content> {
    return toContent(await this.getSeries(contentId));
  }

  // =============================== Chapters ===============================

  async getChapters(contentId: string): Promise<Chapter[]> {
    return toChapters(await this.getSeries(contentId));
  }

  async getChapterPages(
    _contentId: string,
    chapterId: string
  ): Promise<ChapterPage[]> {
    const chapter = await this.getChapter(chapterId);
    const pages = toChapterPages(chapter.pages);
    if (!pages.length) throw new ChapterUnavailableError(`Chapter ${chapterId} has no pages.`);
    return pages;
  }

  // =============================== Helpers ===============================

  private async getJson<T>(path: string): Promise<ApiResponse<T> & { pagination?: Pagination }> {
    const response = await this.client.get(path);
    return response.json<ApiResponse<T> & { pagination?: Pagination }>();
  }

  private getHome(): Promise<HomeData> {
    return this.cache.cached("home", CACHE_TTL.feed, async () => {
      const json = await this.getJson<HomeData>("/home");
      return json.data ?? {};
    });
  }

  private getGenres(): Promise<GenreEntry[]> {
    return this.cache.cached("genres", CACHE_TTL.options, async () => {
      const json = await this.getJson<GenreEntry[]>("/index/genres");
      return Array.isArray(json.data) ? json.data : [];
    });
  }

  private getSeries(idOrSlug: string): Promise<SeriesDetail> {
    return this.cache.cached(`series:${idOrSlug}`, CACHE_TTL.content, async () => {
      const json = await this.getJson<SeriesDetail>(
        `/titles/${encodeURIComponent(idOrSlug)}`
      );
      if (!json.data?.title) throw new Error(`BaeToon has no title with id ${idOrSlug}.`);
      return json.data;
    });
  }

  private getChapter(id: string): Promise<ChapterDetail> {
    return this.cache.cached(`chapter:${id}`, CACHE_TTL.pages, async () => {
      const json = await this.getJson<ChapterDetail>(
        `/chapters/${encodeURIComponent(id)}`
      );
      if (!json.data?.pages) throw new ChapterUnavailableError(`BaeToon has no chapter with id ${id}.`);
      return json.data;
    });
  }

  /** Runs `/api/titles/search` and maps its result into an app item list. */
  private search(params: Params, key: string): Promise<PagedItemList> {
    return this.cache.cached(`search:${key}`, CACHE_TTL.search, async () => {
      const json = await this.getJson<TitleSummary[]>(`/titles/search${queryString(params)}`);
      const items = toItems(json.data);
      const pagination = json.pagination;
      const isLastPage = pagination
        ? Number(params.page) >= pagination.totalPages
        : items.length < PAGE_SIZE;
      return {
        items,
        total: pagination?.total,
        isLastPage,
      };
    });
  }
}

/** Series details carry the summary fields under slightly different names. */
function summaryOf(detail: SeriesDetail): TitleSummary {
  return {
    id: detail.id,
    slug: detail.slug,
    title: detail.title,
    seriesHref: `/title-detail/${detail.slug}-${detail.id}`,
    coverNormal: detail.coverNormal,
    coverSmall: detail.coverSmall,
    fallback: detail.fallback,
    tags: detail.tags,
    author: detail.author,
    synopsis: detail.description,
    status: detail.status,
    views: detail.views,
    rating: detail.rating,
  };
}

function isCloudflare(error: unknown): boolean {
  return (
    error instanceof CloudflareError ||
    (error instanceof Error && /cloudflare/i.test(error.message))
  );
}
