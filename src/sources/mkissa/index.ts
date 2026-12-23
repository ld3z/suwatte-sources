"use httpclient";

import {
  Chapter,
  ChapterPage,
  ChapterUnavailableError,
  Content,
  Delegate,
  HomePage,
  HttpClient as Client,
  Item,
  ItemListRequest,
  NetworkRequest,
  PagedItemList,
  PickerFilter,
  SearchFilter,
  SearchRequest,
  SelectFilter,
  SortOptions,
  SourceConfiguration,
  SourceError,
  SourceInfo,
  UIForm,
} from "@suwatte/toolchain";

import { CACHE_TTL, SourceCache, stableKey } from "../../shared/cache";
import { AccumulatorPool } from "../../shared/accumulator";
import { mapWithConcurrency } from "../../shared/concurrency";
import { MkissaApi, MkissaCaptchaError } from "./api";
import {
  API_HASH,
  BASE_URL,
  COUNTRY_OPTIONS,
  FEEDS,
  GENRES,
  PAGE_SIZE,
  POPULAR_SIZE,
  PREF_CAPTCHA_URL,
  SORT_OPTIONS,
  VALID_COUNTRIES,
  VALID_SORTS,
} from "./constants";
import { info } from "./info";
import {
  chapterWebUrl,
  dateFrom,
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
import {
  buildSettingsForm,
  loadPreferences,
  Preferences,
  savePreferences,
} from "./settings";
import { ChapterPages, CommunityRail, Manga, MangaList, PopularEntry } from "./types";

const DETAIL_CACHE_MS = 60_000;
const DETAIL_CACHE_SIZE = 12;
const CHAPTER_PAGE_LIMIT = 100;
/** Upper bound on the parallel signed requests for extra page groups. */
const MAX_CHAPTER_PAGE_REQUESTS = 8;

type SearchFilters = {
  genres?: { include?: string[]; exclude?: string[] };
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
  private genreCache = new SourceCache();
  /** Walked-once results for filtered feeds, shared between pages. */
  private popularAccumulators = new AccumulatorPool<Item>(CACHE_TTL.feed);
  private browseAccumulators = new AccumulatorPool<Manga>(CACHE_TTL.feed);

  getConfiguration(): SourceConfiguration {
    return { imageReferer: `${BASE_URL}/` };
  }

  // =============================== Settings ================================

  async getSettingsPage(): Promise<UIForm> {
    const [prefs, verifyUrl] = await Promise.all([
      loadPreferences(),
      ObjectStore.string(PREF_CAPTCHA_URL),
    ]);
    return buildSettingsForm(prefs, verifyUrl || BASE_URL);
  }

  async onFormSubmitted(_id: string, data: Record<string, unknown>): Promise<void> {
    await savePreferences(data);
    this.popularAccumulators.clear();
    this.browseAccumulators.clear();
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
    const prefs = await loadPreferences();
    if (feed.id === "popular") {
      if (prefs.excludeGenres.length) {
        return this.popularWithoutExcludedGenres(page, prefs);
      }
      const data = await this.api.query<{
        queryPopular?: { total?: number; recommendations?: PopularEntry[] } | null;
      }>(API_HASH.popular, {
        type: "manga",
        size: POPULAR_SIZE,
        dateRange: 1,
        page,
        allowAdult: prefs.allowAdult,
        allowUnknown: prefs.allowUnknown,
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
        { size: 24, allowAdult: prefs.allowAdult, denyEcchi: prefs.denyEcchi }
      );
      const items = toCommunityItems(data.communityRecommendRail ?? {});
      return {
        items: prefs.excludeGenres.length
          ? await this.filterItemsByExcludedGenres(items, prefs.excludeGenres)
          : items,
        isLastPage: true,
      };
    }
    const list = await this.browse(
      {
        sortBy: feed.sortBy,
        genres: prefs.genres,
        excludeGenres: prefs.excludeGenres,
        country: prefs.country || undefined,
        allowAdult: prefs.allowAdult,
        allowUnknown: prefs.allowUnknown,
        denyEcchi: prefs.denyEcchi,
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

    const prefs = await loadPreferences();
    const filters = (request.filters ?? {}) as SearchFilters;
    const key = request.sort?.key;
    const requestedGenres = filters.genres?.include?.filter(Boolean);
    return this.browse(
      {
        query: query || undefined,
        sortBy: key && VALID_SORTS.has(key) ? key : undefined,
        genres: requestedGenres?.length ? requestedGenres : prefs.genres,
        excludeGenres: filters.genres?.exclude?.filter(Boolean).length
          ? filters.genres.exclude.filter(Boolean)
          : prefs.excludeGenres,
        country:
          filters.country && VALID_COUNTRIES.has(filters.country)
            ? filters.country
            : prefs.country || undefined,
        allowAdult:
          typeof filters.allowAdult === "boolean" ? filters.allowAdult : prefs.allowAdult,
        allowUnknown:
          typeof filters.allowUnknown === "boolean" ? filters.allowUnknown : prefs.allowUnknown,
        denyEcchi:
          typeof filters.denyEcchi === "boolean" ? filters.denyEcchi : prefs.denyEcchi,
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
    const chapters = toChapters(manga);

    // The detail query only lists chapter numbers; upload times come from
    // chaptersForRead. Dates are best-effort so a metadata failure never
    // removes chapters from the list.
    try {
      const dates = await this.api.chapterDates(
        manga._id,
        chapters.map((chapter) => {
          const parsed = parseChapterId(chapter.id);
          return { chapter: parsed.chapter, type: parsed.type };
        })
      );
      for (const chapter of chapters) {
        const date = dates.get(chapter.id);
        if (date) chapter.date = date;
      }
    } catch {
      // Keep the undated chapters.
    }
    if (chapters[0] && !chapters[0].date) {
      chapters[0].date = dateFrom(manga.lastChapterDate?.sub);
    }
    return chapters;
  }

  // ============================ Chapter Pages =============================

  async getChapterPages(contentId: string, chapterId: string): Promise<ChapterPage[]> {
    const { chapter, type } = parseChapterId(chapterId);
    if (!chapter) throw new Error("Invalid chapter id.");
    let data: { chapterPages?: ChapterPages };
    try {
      data = await this.api.querySigned<{ chapterPages?: ChapterPages }>(
        API_HASH.chapterPages,
        {
          mangaId: contentId,
          translationType: type,
          chapterString: chapter,
          limit: CHAPTER_PAGE_LIMIT,
          offset: 0,
        }
      );
    } catch (error) {
      if (error instanceof MkissaCaptchaError) {
        // The site's captcha can only be solved in a browser. Remember the
        // chapter so the settings form can reopen it for the reader.
        await ObjectStore.set(PREF_CAPTCHA_URL, chapterWebUrl(contentId, chapterId)).catch(
          () => undefined
        );
        throw new SourceError(
          "authRequired",
          "MKissa requires a captcha before chapter pages load. Open the source settings, tap \"Verify in Browser\", solve the check, then try again."
        );
      }
      throw error;
    }
    const pages = data.chapterPages;
    const groups = pages?.edges ?? [];
    if (!groups.length) throw new ChapterUnavailableError(`No pages available for chapter ${chapter}.`);
    const first = toChapterPages(contentId, chapterId, groups);
    if (!first.length) throw new ChapterUnavailableError(`No images available for chapter ${chapter}.`);
    // Page offsets are independent; fetching them together avoids one
    // round-trip per page on long chapters. Bounded concurrency and per
    // request error isolation so one bad page cannot discard the rest.
    const total = pages?.pageInfo?.total ?? 1;
    const extraCount = Math.max(0, Math.min(total - 1, MAX_CHAPTER_PAGE_REQUESTS));
    const extras = await mapWithConcurrency(
      Array.from({ length: extraCount }, (_, i) => i),
      4,
      async (i) => {
        try {
          return await this.api.querySigned<{ chapterPages?: ChapterPages }>(
            API_HASH.chapterPages,
            {
              mangaId: contentId,
              translationType: type,
              chapterString: chapter,
              limit: CHAPTER_PAGE_LIMIT,
              offset: i * CHAPTER_PAGE_LIMIT,
            }
          );
        } catch {
          return null;
        }
      }
    );
    for (const extra of extras) {
      if (extra) {
        first.push(...toChapterPages(contentId, chapterId, extra.chapterPages?.edges ?? []));
      }
    }
    return first;
  }

  // =============================== Helpers ===============================

  private async popularWithoutExcludedGenres(
    page: number,
    prefs: Preferences
  ): Promise<PagedItemList> {
    const start = (page - 1) * POPULAR_SIZE;
    const state = this.popularAccumulators.get(`popular:${stableKey(prefs)}`);
    const seen = new Set(state.items.map((item) => item.id));

    await state.extend(
      () => state.items.length <= start + POPULAR_SIZE,
      async () => {
        const data = await this.api.query<{
          queryPopular?: { total?: number; recommendations?: PopularEntry[] } | null;
        }>(API_HASH.popular, {
          type: "manga",
          size: POPULAR_SIZE,
          dateRange: 1,
          page: state.offset + 1,
          allowAdult: prefs.allowAdult,
          allowUnknown: prefs.allowUnknown,
        });
        const result = data.queryPopular;
        const rawItems = (result?.recommendations ?? [])
          .map(toPopularItem)
          .filter((item): item is NonNullable<typeof item> => Boolean(item));
        state.count = result?.total ?? state.count;
        if (!rawItems.length) return false;

        const filtered = await this.filterItemsByExcludedGenres(rawItems, prefs.excludeGenres);
        for (const item of filtered) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          state.items.push(item);
        }
        state.offset += 1;
        return state.count > 0 ? state.offset * POPULAR_SIZE < state.count : true;
      }
    );

    const items = state.items.slice(start, start + POPULAR_SIZE);
    return {
      items,
      total: state.count,
      isLastPage: state.items.length <= start + POPULAR_SIZE,
    };
  }

  private async filterItemsByExcludedGenres(items: Item[], genres: string[]): Promise<Item[]> {
    const excluded = new Set(genres.map((genre) => genre.toLocaleLowerCase()));
    const missing = items.filter((item) => this.genreCache.get<string[]>(`genres:${item.id}`) === undefined);

    // Fetch genres in one aliased GraphQL query per batch instead of one detail
    // request per card, which avoids tripping the site's rate limiter.
    for (let start = 0; start < missing.length; start += 20) {
      const batch = missing.slice(start, start + 20);
      const decls = batch.map((_, i) => `$id${i}:String!`).join(",");
      const fields = batch.map((_, i) => `m${i}:manga(_id:$id${i}){genres}`).join(" ");
      const variables = Object.fromEntries(batch.map((item, i) => [`id${i}`, item.id]));
      try {
        const data = await this.api.queryRaw<Record<string, { genres?: string[] } | null>>(
          `query(${decls}){${fields}}`,
          variables
        );
        batch.forEach((item, i) => {
          const itemGenres = data[`m${i}`]?.genres;
          if (Array.isArray(itemGenres)) {
            this.genreCache.set(`genres:${item.id}`, itemGenres, CACHE_TTL.content);
          }
        });
      } catch {
        // Keep feed items whose genres could not be verified.
      }
    }

    return items.filter((item) => {
      const itemGenres = this.genreCache.get<string[]>(`genres:${item.id}`);
      return !itemGenres?.some((genre) => excluded.has(genre.toLocaleLowerCase()));
    });
  }

  private async browse(
    args: {
      query?: string;
      sortBy?: string;
      genres?: string[];
      excludeGenres?: string[];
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
    if (!args.excludeGenres?.length) {
      const data = await this.api.query<{ mangas?: MangaList }>(API_HASH.browse, {
        search, limit: PAGE_SIZE, page, translationType: "sub",
      });
      const { items, total } = toItems(data.mangas ?? {});
      return {
        items,
        total,
        isLastPage: items.length === 0 || (total ? page * PAGE_SIZE >= total : items.length < PAGE_SIZE),
      };
    }

    const excluded = new Set(args.excludeGenres.map((genre) => genre.toLocaleLowerCase()));
    const start = (page - 1) * PAGE_SIZE;
    const state = this.browseAccumulators.get(`browse:${stableKey(args)}`);
    await state.extend(
      () => state.items.length <= start + PAGE_SIZE,
      async () => {
        const data = await this.api.query<{ mangas?: MangaList }>(API_HASH.browse, {
          search,
          limit: PAGE_SIZE,
          page: state.offset + 1,
          translationType: "sub",
        });
        const list = data.mangas ?? {};
        const rows = (list.edges ?? []).filter((manga): manga is Manga => Boolean(manga?._id));
        state.count = list.pageInfo?.total ?? state.count;
        if (rows.length === 0) return false;
        state.items.push(
          ...rows.filter(
            (manga) =>
              !(manga.genres ?? []).some((genre) => excluded.has(genre.toLocaleLowerCase()))
          )
        );
        state.offset += 1;
        return state.count > 0 ? state.offset * PAGE_SIZE < state.count : true;
      }
    );
    const items = state.items.slice(start, start + PAGE_SIZE).map(toItem);
    return {
      items,
      isLastPage: state.items.length <= start + PAGE_SIZE,
    };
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
