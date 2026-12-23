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
  PickerFilter,
  SearchFilter,
  SearchRequest,
  SelectFilter,
  SortOptions,
  SourceConfiguration,
  SourceError,
  SourceInfo,
  TextFilter,
  ToggleFilter,
  UIForm,
} from "@suwatte/toolchain";

import { CACHE_TTL, SourceCache, stableKey } from "../../shared/cache";
import { rethrowCloudflare } from "../../shared/cloudflare";
import {
  BASE_URL,
  DETAIL_CACHE_TTL_MS,
  FEEDS,
  HOME_URL,
  QUERY_LIST_PREFIX,
  SORT_OPTIONS,
  SortKey,
  STATUS_OPTIONS,
  TYPE_OPTIONS,
  USER_AGENT,
  sortById,
} from "./constants";
import { info } from "./info";
import {
  cardToItem,
  detailToItem,
  galleryUrl,
  isCardVisible,
  parseDetailHtml,
  parseListingHtml,
  parseReaderData,
  toChapterPages,
  toChapters,
  toContent,
} from "./parsers";
import {
  buildBrowseRoute,
  buildSearchRoute,
  hasActiveFilters,
  parseDeepLink,
} from "./search";
import {
  Preferences,
  buildSettingsForm,
  loadPreferences,
  savePreferences,
} from "./settings";
import { ParsedDetail } from "./types";

const DETAIL_CACHE_SIZE = 100;

export default class HentaiHere implements Delegate {
  static info: SourceInfo = info;

  client = new HttpClient({
    baseUrl: BASE_URL,
    cookies: [{ name: "adult", value: "1" }],
    maxRedirects: 5,
    cloudflareResolutionURL: HOME_URL,
    timeout: 30_000,
    retries: 2,
    rateLimit: {
      permits: 4,
      period: 1,
    },
    headers: {
      "User-Agent": USER_AGENT,
      Referer: HOME_URL,
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.8",
    },
  });

  private detailCache = new Map<
    string,
    { detail: ParsedDetail; fetchedAt: number }
  >();
  /** Listing/search results by route + preferences. */
  private listingCache = new SourceCache();
  /** Reader HTML by chapter path, so reopening a chapter avoids a refetch. */
  private pagesCache = new SourceCache();

  getConfiguration(): SourceConfiguration {
    return { imageReferer: HOME_URL };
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

  async getItemList(
    request: ItemListRequest,
    page: number
  ): Promise<PagedItemList> {
    const prefs = await loadPreferences();
    const key = request.key ?? "lt";

    if (key.startsWith(QUERY_LIST_PREFIX)) {
      const query = key.slice(QUERY_LIST_PREFIX.length);
      const route = buildSearchRoute(
        { query, sort: request.sort },
        sortById(request.sort?.key),
        page,
        prefs
      );
      return this.executeRoute(route, prefs, false);
    }

    const sort = sortById(key);
    const route = buildBrowseRoute(sort, page, prefs);
    return this.executeRoute(
      route,
      prefs,
      sort === "ranking" || route.path === "/search"
    );
  }

  // =============================== Search ===============================

  async getSortOptions(): Promise<SortOptions> {
    return { options: SORT_OPTIONS, disableOrdering: true };
  }

  async getSearchFilters(): Promise<SearchFilter[]> {
    return [
      SearchFilter("type", "Type", SelectFilter(TYPE_OPTIONS, true)),
      SearchFilter("status", "Status", SelectFilter(STATUS_OPTIONS, true)),
      SearchFilter(
        "tags",
        "Tags",
        TextFilter(),
        'Comma-separated; prefix with - to exclude. Names with spaces work as-is.'
      ),
      SearchFilter(
        "artists",
        "Artists",
        TextFilter(),
        "Comma-separated; prefix with - to exclude"
      ),
      SearchFilter(
        "categories",
        "Categories",
        TextFilter(),
        "Comma-separated; prefix with - to exclude"
      ),
      SearchFilter(
        "parodies",
        "Parodies / Series",
        TextFilter(),
        "Comma-separated; prefix with - to exclude"
      ),
      SearchFilter(
        "characters",
        "Characters",
        TextFilter(),
        "Comma-separated; prefix with - to exclude"
      ),
      SearchFilter(
        "groups",
        "Groups / Circles",
        TextFilter(),
        "Comma-separated; prefix with - to exclude"
      ),
      SearchFilter("random", "Random Gallery", ToggleFilter()),
    ];
  }

  async getSearchResults(
    request: SearchRequest,
    page: number
  ): Promise<PagedItemList> {
    const prefs = await loadPreferences();
    const filters = (request.filters ?? {}) as Record<string, unknown>;

    if (filters.random === true) {
      if (page > 1) return { items: [], isLastPage: true };
      const detail = await this.fetchRandomGallery();
      return {
        items: [detailToItem(detail, prefs)],
        total: 1,
        isLastPage: true,
      };
    }

    const filtersActive = hasActiveFilters(filters);
    const deepLink = parseDeepLink(request.query ?? "", !filtersActive);
    if (deepLink && page === 1) {
      try {
        const detail =
          deepLink.kind === "random"
            ? await this.fetchRandomGallery()
            : await this.fetchDetail(deepLink.id);
        return {
          items: [detailToItem(detail, prefs)],
          total: 1,
          isLastPage: true,
        };
      } catch (error) {
        rethrowCloudflare(error);
        // Unknown ID — fall back to a normal text search.
      }
    }

    const sort = sortById(request.sort?.key);
    return this.executeRoute(
      buildSearchRoute(request, sort, page, prefs),
      prefs,
      true
    );
  }

  // =========================== Content Details ============================

  async getContent(contentId: string): Promise<Content> {
    const [detail, prefs] = await Promise.all([
      this.fetchDetail(contentId),
      loadPreferences(),
    ]);
    this.assertReadable(detail);
    return toContent(detail, prefs);
  }

  // =============================== Chapters ===============================

  async getChapters(contentId: string): Promise<Chapter[]> {
    const detail = await this.fetchDetail(contentId);
    this.assertReadable(detail);
    return toChapters(detail);
  }

  async getChapterPages(
    contentId: string,
    chapterId: string
  ): Promise<ChapterPage[]> {
    const id = this.normalizeId(contentId);
    const chapterPath = `/reader/${encodeURIComponent(id)}/${encodeURIComponent(chapterId)}/page-1`;
    const [html, prefs] = await Promise.all([
      this.pagesCache.cached(`reader:${chapterPath}`, CACHE_TTL.pages, async () =>
        (await this.client.get(chapterPath)).text()
      ),
      loadPreferences(),
    ]);
    const data = parseReaderData(html);
    const pages = data ? toChapterPages(data, prefs.imageFormat) : [];
    if (pages.length === 0) {
      throw new ChapterUnavailableError(
        `Chapter pages unavailable: ${galleryUrl(id)}`
      );
    }
    return pages;
  }

  // =============================== Settings ===============================

  async getSettingsPage(): Promise<UIForm> {
    return buildSettingsForm(await loadPreferences());
  }

  async onFormSubmitted(
    _id: string,
    data: Record<string, unknown>
  ): Promise<void> {
    await savePreferences(data ?? {});
    this.listingCache.clear();
  }

  // =============================== Helpers ===============================

  /** Video entries have episodes instead of image pages, so they can't be read here. */
  private assertReadable(detail: ParsedDetail): void {
    if (detail.video) {
      throw new SourceError(
        "unavailable",
        `HentaiHere entry ${detail.id} is a video, which this source cannot read: ${detail.webUrl}`
      );
    }
  }

  private async executeRoute(
    route: { path: string; params?: Record<string, string | number> },
    prefs: Preferences,
    singlePage: boolean
  ): Promise<PagedItemList> {
    const key = `listing:${stableKey(route)}:${singlePage}:${stableKey(prefs)}`;
    return this.listingCache.cached(key, CACHE_TTL.feed, () =>
      this.executeRouteUncached(route, prefs, singlePage)
    );
  }

  private async executeRouteUncached(
    route: { path: string; params?: Record<string, string | number> },
    prefs: Preferences,
    singlePage: boolean
  ): Promise<PagedItemList> {
    const response = await this.client.get(route.path, {
      params: route.params,
    });
    const parsed = parseListingHtml(await response.text());
    const visible = parsed.items.filter((card) =>
      isCardVisible(card, prefs)
    );
    return {
      items: visible.map((card) => cardToItem(card, prefs)),
      total: parsed.total ?? visible.length,
      isLastPage: singlePage || !parsed.hasNextPage || parsed.items.length === 0,
    };
  }

  private normalizeId(raw: string): string {
    const value = raw.trim();
    const deepLink = parseDeepLink(value, false);
    if (deepLink?.kind === "gallery") return deepLink.id;
    return value.replace(/^#/, "");
  }

  private async fetchDetail(rawId: string): Promise<ParsedDetail> {
    const id = this.normalizeId(rawId);
    const cached = this.detailCache.get(id);
    if (cached && Date.now() - cached.fetchedAt < DETAIL_CACHE_TTL_MS) {
      return cached.detail;
    }

    const response = await this.client.get(
      `/doujinshi/${encodeURIComponent(id)}/`
    );
    const detail = parseDetailHtml(await response.text(), id);
    this.detailCache.set(id, { detail, fetchedAt: Date.now() });
    while (this.detailCache.size > DETAIL_CACHE_SIZE) {
      this.detailCache.delete(this.detailCache.keys().next().value as string);
    }
    return detail;
  }

  private async fetchRandomGallery(): Promise<ParsedDetail> {
    const response = await this.client.get("/books/random", {
      headers: { Accept: "application/json" },
    });
    const body = (await response.json()) as { url?: unknown };
    const target =
      typeof body.url === "string" ? parseDeepLink(body.url, false) : null;
    if (target?.kind !== "gallery") {
      throw new Error("Could not resolve a random HentaiHere gallery.");
    }
    const detail = await this.fetchDetail(target.id);
    this.detailCache.set(target.id, { detail, fetchedAt: Date.now() });
    return detail;
  }
}
