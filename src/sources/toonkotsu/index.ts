"use httpclient";

import {
  Chapter,
  ChapterPage,
  ChapterUnavailableError,
  Content,
  Delegate,
  HomePage,
  HttpClient as Client,
  HttpResponse,
  ItemListRequest,
  PagedItemList,
  SearchFilter,
  SearchRequest,
  SortOptions,
  SourceConfiguration,
  SourceInfo,
  UIForm,
} from "@suwatte/toolchain";

import {
  BASE_URL,
  FEEDS,
  FeedDefinition,
  IMG_BASE_URL,
  PAGE_SIZE,
} from "./constants";
import { flattenSvgPage, nextPageUrl, redirectCookies } from "./image";
import { info } from "./info";
import {
  allTagOptions,
  parseDeepLinkId,
  parseDescription,
  toChapterPages,
  chapterPageCount,
  toChapters,
  toContent,
  toItems,
  toLatestItems,
  toTagGroups,
} from "./parsers";
import {
  buildBrowseParams,
  buildSearchFilters,
  catalogueParams,
  hasNextPage,
  sortOptions,
  toQueryParams,
} from "./search";
import {
  buildSettingsForm,
  loadPreferences,
  savePreferences,
} from "./settings";
import {
  ChaptersResponse,
  FactsResponse,
  PagedResponse,
  Tag,
  TagsResponse,
  TitleItem,
} from "./types";

const API_PATH_REGEX = /\/api\//;
const IMAGE_REGEX = /\.(?:avif|gif|jpe?g|png|webp|bin)(?:[?#]|$)/i;
/** Matches Suwatte's in-app webview: cf_clearance is bound to the User-Agent. */
const VERIFY_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
/** Lets refused requests through so their status can be inspected. */
const acceptAnyStatus = () => true;
/** Titles, chapters and tags are reused by the detail and page calls. */
const CACHE_MS = 60_000;
/** The origin answers 502 during bursts; retry before surfacing the failure. */
const SERVER_ERROR_RETRIES = 2;
const SERVER_ERROR_DELAY_MS = 300;

/** Waits when the runtime provides timers; otherwise resolves immediately. */
function wait(ms: number): Promise<void> {
  const setTimer = (globalThis as any).setTimeout;
  return typeof setTimer === "function" ? new Promise((resolve) => setTimer(resolve, ms)) : Promise.resolve();
}

interface Cached<T> {
  at: number;
  promise: Promise<T>;
}

export default class Toonkotsu implements Delegate {
  static info: SourceInfo = info;

  /**
   * Page images are plain files, but the first request for a page answers with
   * a redirect to a signed CDN URL (a bot check). Retries re-request the page,
   * which the origin then serves directly — the same recovery the site uses.
   */
  /**
   * Image requests (covers and reader pages) must never raise CloudflareError:
   * the app reopens the verification webview for every one of them, so a
   * challenged image would reload the page over and over. Return the raw
   * response instead; the API client below owns the single verification flow.
   */
  client = new HttpClient({
    baseUrl: BASE_URL,
    maxRedirects: 0,
    retries: { count: 3, delay: 250 },
    rateLimit: {
      permits: 12,
      period: 1,
    },
    validateStatus: acceptAnyStatus,
    cloudflareResolutionURL: `${BASE_URL}/`,
  });

  /**
   * Origin retries are made on their own client: a nested call through the
   * image client deadlocks its rate limiter.
   */
  private pageFetch = new HttpClient({
    baseUrl: BASE_URL,
    maxRedirects: 0,
    rateLimit: { permits: 32, period: 1 },
    cloudflareResolutionURL: `${BASE_URL}/`,
  });

  /** API calls keep their own budget, so page loads don't hold up browsing. */
  private api = new HttpClient({
    baseUrl: BASE_URL,
    retries: { count: 2, delay: 250 },
    rateLimit: {
      permits: 5,
      period: 1,
    },
    cloudflareResolutionURL: `${BASE_URL}/`,
  });

  private titleCache = new Map<string, Cached<TitleItem | undefined>>();
  /** Fixed-size ranking feeds are fetched once and paged locally by the app. */
  private feedCache = new Map<string, Cached<TitleItem[]>>();
  /** Browse pages appended after a ranking runs out. */
  private feedBrowseCache = new Map<string, Cached<PagedResponse>>();
  private chapterCache = new Map<string, Cached<ChaptersResponse>>();
  private parsedChapterCache = new Map<string, Cached<Chapter[]>>();
  private tagsPromise?: Promise<Tag[]>;

  constructor() {
    for (const client of [this.client, this.pageFetch, this.api]) this.setUpClient(client);
    this.client.interceptors.response.use((response) => this.handlePageResponse(response));
  }

  /**
   * A page's first request 302s to a signed CDN URL that the app can't always
   * reach; retrying the image host with its cookie (as the site's reader does)
   * serves the image directly. Split pages arrive as an SVG wrapper, which is
   * flattened here.
   */
  private async handlePageResponse(response: HttpResponse): Promise<HttpResponse> {
    const url = response.request.url;
    if (!/\/api\/page\//.test(url)) return response;

    let current = response;
    for (let attempt = 0; attempt < 5 && current.status >= 300 && current.status < 400; attempt++) {
      const location = current.headers.get("location");
      if (!location || location.startsWith(`${BASE_URL}/`)) break;
      // The cookie is issued by the image host; retry there, not on the site host.
      const retryUrl = location.startsWith(`${IMG_BASE_URL}/`)
        ? nextPageUrl(location)
        : nextPageUrl(current.request.url);
      current = await this.pageFetch.get(retryUrl, {
        maxRedirects: 0,
        validateStatus: acceptAnyStatus,
        cookies: redirectCookies(current.headers.get("set-cookie")),
      });
    }

    if (current.ok && /image\/svg\+xml/i.test(current.headers.get("content-type") ?? "")) {
      try {
        const flat = await flattenSvgPage(await current.bytes());
        if (flat) return current.rebuild({ body: flat.body, headers: { "content-type": flat.mime } });
      } catch {
        // Leave the original body when the native image pipeline is unavailable.
      }
    }
    return current;
  }

  private setUpClient(client: Client) {
    client.interceptors.request.use((request) => {
      const isApi = API_PATH_REGEX.test(request.url);
      const isPage = /\/api\/page\//.test(request.url);
      const isImage = isPage || !!request.context?.image || IMAGE_REGEX.test(request.url);
      request.headers.set(
        "Accept",
        isApi && !isImage
          ? "application/json, text/plain, */*"
          : isImage
            ? "image/avif,image/webp,image/apng,image/png,image/jpeg,image/*,*/*;q=0.8"
            : "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
      );
      request.headers.set("Referer", `${BASE_URL}/`);
      // Cloudflare binds cf_clearance to the User-Agent. Use the same UA as
      // Suwatte's verification webview so one solve clears every request;
      // a different UA makes the cookie invalid and asks again immediately.
      request.headers.set("User-Agent", VERIFY_USER_AGENT);
      request.headers.set("Accept-Language", "en-US,en;q=0.9");
      return request;
    });
    // Cloudflare challenges are handled by HttpClient's built-in detection:
    // a non-2xx response with a challenge is raised as CloudflareError using
    // the client's cloudflareResolutionURL. Adding a second check here made
    // every challenged request (including image retries) surface the
    // verification prompt again on top of the framework's own handling.
  }

  getConfiguration(): SourceConfiguration {
    return {
      imageReferer: `${BASE_URL}/`,
      useClientForImageRequests: true,
    };
  }

  // =============================== Home Page ===============================

  async getHomePage(): Promise<HomePage> {
    const hidden = new Set((await loadPreferences()).hiddenFeeds);
    return {
      feeds: FEEDS.filter((feed) => !hidden.has(feed.id)).map((feed) => ({
        id: feed.id,
        title: feed.title,
        content: { list: { key: feed.id } },
      })),
    };
  }

  // ============================== Item List ===============================

  async getItemList(request: ItemListRequest, page: number): Promise<PagedItemList> {
    const prefs = await loadPreferences();
    const feed = FEEDS.find((f) => f.id === request.key) ?? FEEDS[0];
    const params = catalogueParams(prefs, prefs.contentRatings);

    if (feed.source.kind === "latest") {
      const data = await this.getJson<PagedResponse>("/api/browse", {
        ...params,
        sort: "updated",
        page: page - 1,
      });
      // Browse responses often include each title's latest chapter already.
      // Only pay for the facts request when a card needs that fallback label.
      const missingLatest = data.items
        .filter((item) => !item.latest?.label)
        .map((item) => item.id);
      const facts = await this.getFacts(missingLatest);
      return {
        items: toLatestItems(data, facts),
        isLastPage: !hasNextPage(data, page),
      };
    }

    if (feed.source.kind === "browse") {
      const data = await this.getJson<PagedResponse>("/api/browse", {
        ...params,
        ...feed.source.params,
        page: page - 1,
      });
      return {
        items: toItems(data.items),
        isLastPage: !hasNextPage(data, page),
      };
    }

    const start = (Math.max(1, page) - 1) * PAGE_SIZE;
    const { items: all, exhausted } = await this.feedItems(feed, start + PAGE_SIZE);
    return {
      items: toItems(all.slice(start, start + PAGE_SIZE)),
      isLastPage: exhausted && start + PAGE_SIZE >= all.length,
    };
  }

  /**
   * Rankings are fixed lists: `/api/home/popular` answers all 60 titles at once
   * and ignores paging, while `/api/top` supplies 50 per page. Neither can be
   * paged by the app directly, so the whole list is read once, de-duplicated
   * and cached, then sliced into `PAGE_SIZE` pages above.
   */
  private loadFixedFeed(feed: FeedDefinition): Promise<TitleItem[]> {
    return this.cached(this.feedCache, `feed:${feed.id}`, async () => {
      const responses: PagedResponse[] = [];
      if (feed.source.kind === "home") {
        responses.push(
          await this.getJson<PagedResponse>("/api/home/popular", { period: feed.source.period })
        );
      } else if (feed.source.kind === "top") {
        const metric = feed.source.metric;
        const first = await this.getJson<PagedResponse>("/api/top", {
          kind: metric,
          page: 0,
        });
        responses.push(first);
        const pages = Math.max(1, first.pages ?? 1);
        // The first response tells us how many pages exist, so the rest can be
        // fetched together instead of waiting on each other.
        const rest = await Promise.all(
          Array.from({ length: pages - 1 }, (_, i) =>
            this.getJson<PagedResponse>("/api/top", {
              kind: metric,
              page: i + 1,
            })
          )
        );
        responses.push(...rest.filter((page) => page.items?.length));
      }

      const seen = new Set<string>();
      return responses.flatMap((data) => data.items ?? []).filter((item) => {
        if (!item?.id || seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });
    });
  }

  /**
   * The rankings are finite, so deeper pages continue with the full catalogue
   * sorted the same way (popularity for the daily/weekly/monthly/all-time
   * feeds). Titles already present in the ranking are skipped to avoid dupes.
   */
  private async feedItems(
    feed: FeedDefinition,
    needed: number
  ): Promise<{ items: TitleItem[]; exhausted: boolean }> {
    const fixed = await this.loadFixedFeed(feed);
    const items = [...fixed];
    const seen = new Set(fixed.map((item) => item.id).filter(Boolean));
    const sort = feed.source.kind === "top" ? feed.source.metric : "follows";
    let apiPage = 0;
    let exhausted = false;

    while (items.length < needed && !exhausted) {
      const data = await this.cached(this.feedBrowseCache, `feed:${feed.id}:${apiPage}`, () =>
        this.getJson<PagedResponse>("/api/browse", { sort, page: apiPage, limit: PAGE_SIZE })
      );
      for (const item of data.items ?? []) {
        if (!item?.id || seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
      }
      exhausted = !hasNextPage(data, apiPage + 1);
      apiPage++;
    }
    return { items, exhausted };
  }

  // =============================== Search ===============================

  async getSortOptions(): Promise<SortOptions> {
    return sortOptions();
  }

  async getSearchFilters(): Promise<SearchFilter[]> {
    const prefs = await loadPreferences();
    const tags = await this.getTags().catch((): Tag[] => []);
    return buildSearchFilters(toTagGroups(tags, prefs.contentRatings), allTagOptions(tags));
  }

  async getSearchResults(request: SearchRequest, page: number): Promise<PagedItemList> {
    const deepLinkId = parseDeepLinkId(request.query?.trim() ?? "");
    if (deepLinkId) {
      try {
        const title = await this.getTitle(deepLinkId);
        if (!title) throw new Error(`Toonkotsu has no title with id ${deepLinkId}.`);
        return {
          items: toItems([title]),
          isLastPage: true,
        };
      } catch (error) {
        if (error instanceof CloudflareError) throw error;
        // Fall back to a normal search if the direct lookup fails.
      }
    }

    const prefs = await loadPreferences();
    const tags = await this.getTags().catch((): Tag[] => []);
    const data = await this.getJson<PagedResponse>(
      "/api/browse",
      buildBrowseParams(request, page, prefs, toTagGroups(tags, prefs.contentRatings))
    );
    return {
      items: toItems(data.items),
      total: data.total ?? undefined,
      isLastPage: !hasNextPage(data, page),
    };
  }

  // =========================== Content Details ============================

  async getContent(contentId: string): Promise<Content> {
    // The title request goes first. If it hits a Cloudflare challenge it raises
    // one error, and the app shows the verification page once — firing the
    // optional tag/description requests in parallel used to raise a second
    // challenge before the clearance cookie was available.
    const item = await this.getTitle(contentId);
    if (!item) throw new Error(`Toonkotsu has no title with id ${contentId}.`);
    const [tags, summary] = await Promise.all([
      this.getTags().catch((): Tag[] => []),
      this.getDescription(contentId),
    ]);
    return toContent(item, tags, summary);
  }

  // =============================== Chapters ===============================

  async getChapters(contentId: string): Promise<Chapter[]> {
    return this.cached(this.parsedChapterCache, `chapters:${contentId}`, async () =>
      toChapters(await this.getChapterList(contentId))
    );
  }

  /**
   * The reader serves each page as a plain image at a numbered path. The
   * chapter list is the only source for the page count, so it is read (and
   * cached) here as well.
   */
  async getChapterPages(contentId: string, chapterId: string): Promise<ChapterPage[]> {
    const chapters = (await this.getChapterList(contentId)).chapters;
    const chapter = chapters.find((entry) => entry.id === chapterId);
    if (!chapter) {
      throw new ChapterUnavailableError(`Toonkotsu has no chapter ${chapterId} for ${contentId}.`);
    }
    const pages = toChapterPages(chapterId, chapterPageCount(chapter));
    if (!pages.length) throw new ChapterUnavailableError(`Chapter ${chapterId} has no pages.`);
    return pages;
  }

  // =============================== Settings ===============================

  async getSettingsPage(): Promise<UIForm> {
    const prefs = await loadPreferences();
    let tagOptions: { id: string; title: string }[] = [];
    try {
      const tags = await this.getTags();
      tagOptions = toTagGroups(tags, ["pornographic"])
        .flatMap(({ tags: groupTags }) => groupTags)
        .sort((a, b) => a.title.localeCompare(b.title));
    } catch {
      // The tag list is optional; the other settings still work without it.
    }
    return buildSettingsForm(prefs, tagOptions);
  }

  async onFormSubmitted(_id: string, data: any): Promise<void> {
    await savePreferences(data ?? {});
  }

  // =============================== Helpers ===============================

  private async getJson<T>(path: string, params: Record<string, string | number | boolean | undefined> = {}): Promise<T> {
    const query = toQueryParams(params);
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await this.api.get(path, { params: query });
        return response.json<T>();
      } catch (error) {
        const status = (error as any)?.response?.status;
        if (typeof status !== "number" || status < 500 || attempt >= SERVER_ERROR_RETRIES) throw error;
        await wait(SERVER_ERROR_DELAY_MS * (attempt + 1));
      }
    }
  }

  private getTitle(id: string): Promise<TitleItem | undefined> {
    return this.cached(this.titleCache, `title:${id}`, async () => {
      const data = await this.getJson<PagedResponse>("/api/titles", { ids: id });
      return data.items?.[0];
    });
  }

  private getChapterList(id: string): Promise<ChaptersResponse> {
    return this.cached(this.chapterCache, `chapters:${id}`, () =>
      this.getJson<ChaptersResponse>(`/api/chapters/${encodeURIComponent(id)}`)
    );
  }

  private getTags(): Promise<Tag[]> {
    this.tagsPromise ??= this.getJson<TagsResponse>("/api/tags")
      .then((data) => data.tags ?? [])
      .catch((error: unknown) => {
        this.tagsPromise = undefined;
        throw error;
      });
    return this.tagsPromise;
  }

  /** Latest chapter labels shown under Latest Updates cards. */
  private async getFacts(ids: string[]): Promise<Record<string, { label?: string | null }>> {
    if (!ids.length) return {};
    try {
      const data = await this.getJson<FactsResponse>("/api/facts", { ids: ids.join(",") });
      const facts: Record<string, { label?: string | null }> = {};
      for (const [id, fact] of Object.entries(data.facts ?? {})) {
        facts[id] = { label: fact?.latest?.label ?? null };
      }
      return facts;
    } catch {
      return {};
    }
  }

  /** The description is only in the server-rendered title page, not the API. */
  private async getDescription(id: string): Promise<string | undefined> {
    try {
      const response = await this.client.get(`/manga/${encodeURIComponent(id)}`, {
        validateStatus: acceptAnyStatus,
      });
      if (!response.ok) return undefined;
      return parseDescription(await response.text());
    } catch {
      return undefined;
    }
  }

  private cached<T>(cache: Map<string, Cached<T>>, key: string, load: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const entry = cache.get(key);
    if (entry && now - entry.at < CACHE_MS) return entry.promise;
    const promise = load().catch((error: unknown) => {
      if (cache.get(key)?.promise === promise) cache.delete(key);
      throw error;
    });
    cache.set(key, { at: now, promise });
    if (cache.size > 16) cache.delete(cache.keys().next().value as string);
    return promise;
  }
}
