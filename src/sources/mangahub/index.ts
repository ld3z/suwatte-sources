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
  LabeledOption,
  PagedItemList,
  PickerFilter,
  SearchFilter,
  SearchRequest,
  SelectFilter,
  SortOptions,
  SourceConfiguration,
  SourceInfo,
  UIForm,
} from "@suwatte/toolchain";

import { CACHE_TTL, SourceCache, stableKey } from "../../shared/cache";
import { AccumulatorPool } from "../../shared/accumulator";
import { cloudflareClientConfig } from "../../shared/cloudflare";
import { MangaHubSession } from "./api";
import {
  ADULT_GENRE_SLUGS,
  BASE_URL,
  FEEDS,
  FeedDefinition,
  PAGE_SIZE,
  SearchMod,
  SORT_OPTIONS,
  SORT_RELEVANCE,
  STATUS_OPTIONS,
  VALID_SORTS,
  VALID_STATUSES,
} from "./constants";
import { info } from "./info";
import {
  parseDeepLink,
  toChapterPages,
  toChapters,
  toContent,
  toItem,
} from "./parsers";
import {
  CHAPTER_QUERY,
  GENRES_QUERY,
  MANGA_QUERY,
  SEARCH_QUERY,
} from "./queries";
import {
  buildSettingsForm,
  loadPreferences,
  Preferences,
  savePreferences,
} from "./settings";
import {
  ChapterDetail,
  Genre,
  MangaDetail,
  MangaItem,
  MangaList,
} from "./types";

const MANGA_CACHE_MS = 60_000;
const MANGA_CACHE_SIZE = 12;
/** Settings act as defaults for both search and directory feeds. */
function preferenceArgs(prefs: Preferences) {
  const showAdult = prefs.genres.some((id) => ADULT_GENRE_SLUGS.has(id));
  return {
    genre: prefs.genres.join(",") || undefined,
    excludeGenres: prefs.excludeGenres,
    hideNSFW: showAdult ? false : prefs.hideNSFW,
    hideYaoi: showAdult ? false : prefs.hideYaoi,
  };
}

export default class MangaHub implements Delegate {
  static info: SourceInfo = info;

  client = new HttpClient(
    cloudflareClientConfig(`${BASE_URL}/`, {
      baseUrl: BASE_URL,
      rateLimit: {
        permits: 6,
        period: 1,
      },
      headers: {
        Accept: "application/json",
        "Accept-Language": "en-US,en;q=0.9",
        "Content-Type": "application/json",
        Origin: BASE_URL,
        Referer: `${BASE_URL}/`,
      },
    })
  );

  private api = new MangaHubSession(this.client);
  private mangaCache = new Map<string, { at: number; promise: Promise<MangaDetail | null> }>();
  private genresPromise?: Promise<Genre[]>;
  private cache = new SourceCache();

  getConfiguration(): SourceConfiguration {
    return {
      imageReferer: `${BASE_URL}/`,
    };
  }

  // =============================== Settings ================================

  async getSettingsPage(): Promise<UIForm> {
    const [prefs, genres] = await Promise.all([
      loadPreferences(),
      this.getGenres(),
    ]);
    return buildSettingsForm(
      prefs,
      genres
        .filter((genre) => genre.count > 0)
        .map((genre) => ({ id: genre.slug, title: genre.title }))
    );
  }

  async onFormSubmitted(_id: string, data: Record<string, unknown>): Promise<void> {
    await savePreferences(data);
    this.cache.clearPrefix("search:");
    this.accumulatedSearches.clear();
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
    const feed: FeedDefinition = FEEDS.find((f) => f.id === request.key) ?? FEEDS[0];

    if (feed.id === "popular-updates") {
      const prefs = await loadPreferences();
      return this.searchLatestUpdatesUnique(page, preferenceArgs(prefs));
    }

    const prefs = await loadPreferences();
    if (feed.id === "updates") {
      return this.search(
        { mod: "LATEST", ...preferenceArgs(prefs) },
        page
      );
    }

    const list = await this.search(
      {
        mod: feed.mod ?? "POPULAR",
        ...preferenceArgs(prefs),
      },
      page
    );
    return list;
  }

  // =============================== Search =================================

  async getSortOptions(): Promise<SortOptions> {
    return {
      options: SORT_OPTIONS,
      disableOrdering: true,
    };
  }

  async getSearchFilters(): Promise<SearchFilter[]> {
    const genres = await this.getGenres();
    const options: LabeledOption[] = genres
      .filter((genre) => genre.count > 0)
      .map((genre) => ({ id: genre.slug, title: genre.title }));
    const filters = [
      SearchFilter("genres", "Genres", SelectFilter(options, true)),
      SearchFilter("status", "Status", PickerFilter(STATUS_OPTIONS)),
    ];
    if (options.length > 0) return filters;
    return filters.slice(1);
  }

  async getSearchResults(request: SearchRequest, page: number): Promise<PagedItemList> {
    const query = request.query?.trim() ?? "";
    const deepLink = parseDeepLink(query);
    if (deepLink && page === 1) {
      try {
        const manga = await this.fetchManga(deepLink.slug);
        if (manga) {
          return { items: [toItem(manga)], isLastPage: true };
        }
      } catch {
        // Fall back to a normal search if the deep link cannot be resolved.
      }
    }

    const prefs = await loadPreferences();
    const defaults = preferenceArgs(prefs);
    const mod = this.modFromRequest(request, SORT_RELEVANCE);
    const filters = (request.filters ?? {}) as Record<string, unknown>;
    const requestedGenres = (filters["genres"] as { include?: string[] } | undefined)?.include;
    const requestedExcludedGenres = (filters["genres"] as { exclude?: string[] } | undefined)?.exclude;
    const selectedGenres = requestedGenres?.filter(Boolean).length
      ? requestedGenres.filter(Boolean)
      : prefs.genres;
    const genre = selectedGenres.join(",") || undefined;
    const statusValue = filters["status"];
    const normalizedStatus = typeof statusValue === "string" ? statusValue.toUpperCase() : "";
    const status = VALID_STATUSES.has(normalizedStatus) ? normalizedStatus : undefined;
    // Selecting an adult genre implies the user wants those results visible.
    const showAdult = selectedGenres.some((value) => ADULT_GENRE_SLUGS.has(value));
    const hideNSFW = showAdult
      ? false
      : typeof filters["hideNSFW"] === "boolean"
        ? filters["hideNSFW"]
        : defaults.hideNSFW;
    const hideYaoi = showAdult
      ? false
      : typeof filters["hideYaoi"] === "boolean"
        ? filters["hideYaoi"]
        : defaults.hideYaoi;

    const results = await this.search(
      {
        q: query || undefined,
        mod,
        genre,
        excludeGenres: requestedExcludedGenres?.filter(Boolean).length
          ? requestedExcludedGenres.filter(Boolean)
          : prefs.excludeGenres,
        status,
        hideNSFW,
        hideYaoi,
      },
      page
    );

    // The directory retries adult-or-yaoi titles with `alt` when they are hidden.
    if (query && results.items.length === 0 && page === 1) {
      return this.search(
        {
          q: query,
          mod,
          genre,
          excludeGenres: requestedExcludedGenres?.filter(Boolean).length
            ? requestedExcludedGenres.filter(Boolean)
            : prefs.excludeGenres,
          status,
          hideNSFW: false,
          hideYaoi: false,
          alt: true,
        },
        page
      );
    }
    return results;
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
    return toChapters(contentId, manga.chapters);
  }

  // ============================ Chapter Pages =============================

  async getChapterPages(contentId: string, chapterId: string): Promise<ChapterPage[]> {
    const number = Number(chapterId);
    if (!Number.isFinite(number)) {
      throw new ChapterUnavailableError(`Invalid chapter number: ${chapterId}`);
    }
    const data = await this.api.query<{ chapter: ChapterDetail | null }>(CHAPTER_QUERY, {
      slug: contentId,
      number,
    });
    const chapter = data.chapter;
    if (!chapter) {
      throw new ChapterUnavailableError(
        `Chapter ${chapterId} is unavailable: ${BASE_URL}/chapter/${contentId}/chapter-${chapterId}`
      );
    }
    if (chapter.pages.startsWith("enc:v1:")) {
      throw new ChapterUnavailableError(
        "MangaHub returned an encrypted chapter. Open the chapter on the website to read it."
      );
    }
    return toChapterPages(chapter.pages, chapter.s);
  }

  // =============================== Helpers ===============================

  private modFromRequest(request: SearchRequest, defaultSort: string): SearchMod {
    const key = request.sort?.key;
    return key && VALID_SORTS.has(key)
      ? (key as SearchMod)
      : (defaultSort as SearchMod);
  }

  private async search(
    args: {
      q?: string;
      mod: SearchMod;
      genre?: string;
      status?: string;
      hideNSFW?: boolean;
      hideYaoi?: boolean;
      alt?: boolean;
      excludeGenres?: string[];
    },
    page: number
  ): Promise<PagedItemList> {
    return this.cache.cached(
      `search:${stableKey(args)}:${page}`,
      CACHE_TTL.feed,
      async () => this.searchUncached(args, page)
    );
  }

  private async searchUncached(
    args: {
      q?: string;
      mod: SearchMod;
      genre?: string;
      status?: string;
      hideNSFW?: boolean;
      hideYaoi?: boolean;
      alt?: boolean;
      excludeGenres?: string[];
    },
    page: number
  ): Promise<PagedItemList> {
    if (args.excludeGenres?.length) {
      const excluded = new Set(args.excludeGenres.map((genre) => genre.toLocaleLowerCase()));
      const start = (page - 1) * PAGE_SIZE;
      const state = this.accumulatedSearches.get(`search:${stableKey(args)}`);
      await state.extend(
        () => state.items.length <= start + PAGE_SIZE,
        async () => {
          const data = await this.api.query<{ search: MangaList }>(SEARCH_QUERY, {
            q: args.q ?? "",
            mod: args.mod,
            genre: args.genre ?? "",
            status: args.status ?? null,
            hideNSFW: args.hideNSFW ?? true,
            hideYaoi: args.hideYaoi ?? true,
            alt: args.alt ?? false,
            limit: PAGE_SIZE,
            offset: state.offset,
          });
          const rows = data.search?.rows ?? [];
          state.count = data.search?.count ?? 0;
          if (!rows.length) return false;
          state.items.push(
            ...rows.filter((manga) =>
              !(manga.genres ?? "")
                .split(",")
                .some((genre) => excluded.has(genre.trim().toLocaleLowerCase()))
            )
          );
          state.offset += rows.length;
          return state.count === 0 || state.offset < state.count;
        }
      );
      const items = state.items.slice(start, start + PAGE_SIZE).map(toItem);
      return { items, total: state.count, isLastPage: state.items.length <= start + PAGE_SIZE };
    }

    const data = await this.api.query<{ search: MangaList }>(SEARCH_QUERY, {
      q: args.q ?? "",
      mod: args.mod,
      genre: args.genre ?? "",
      status: args.status ?? null,
      hideNSFW: args.hideNSFW ?? true,
      hideYaoi: args.hideYaoi ?? true,
      alt: args.alt ?? false,
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
    });
    const rows = data.search?.rows ?? [];
    const count = data.search?.count ?? 0;
    return {
      items: rows.map(toItem),
      total: count,
      isLastPage: rows.length === 0 || page * PAGE_SIZE >= count,
    };
  }

  /** Builds pages from the start so duplicate titles cannot reappear later. */
  private async searchLatestUpdatesUnique(
    page: number,
    prefs: ReturnType<typeof preferenceArgs>
  ): Promise<PagedItemList> {
    return this.cache.cached(
      `search:latestUnique:${stableKey(prefs)}:${page}`,
      CACHE_TTL.feed,
      () => this.searchLatestUpdatesUniqueUncached(page, prefs)
    );
  }

  private async searchLatestUpdatesUniqueUncached(
    page: number,
    prefs: ReturnType<typeof preferenceArgs>
  ): Promise<PagedItemList> {
    const start = (page - 1) * PAGE_SIZE;
    const end = page * PAGE_SIZE;
    const excluded = new Set((prefs.excludeGenres ?? []).map((genre) => genre.toLocaleLowerCase()));
    const state = this.accumulatedSearches.get(`search:latestUnique:${stableKey(prefs)}`);
    const seenTitles = new Set<string>();
    const seenSlugs = new Set<string>();
    const seenIds = new Set<number>();
    // Rebuilt per fetch: concurrent page requests extend the same state, so the
    // sets must reflect everything already accumulated.
    const syncSeen = () => {
      seenTitles.clear();
      seenSlugs.clear();
      seenIds.clear();
      for (const manga of state.items) {
        seenTitles.add(manga.title.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ""));
        seenIds.add(manga.id);
        const slug = manga.slug.toLocaleLowerCase();
        if (slug) seenSlugs.add(slug);
      }
    };

    await state.extend(
      () => state.items.length < end + 1,
      async () => {
        syncSeen();
        const data = await this.api.query<{ search: MangaList }>(SEARCH_QUERY, {
          q: "",
          mod: "LATEST",
          genre: prefs.genre ?? "",
          status: null,
          hideNSFW: prefs.hideNSFW ?? true,
          hideYaoi: prefs.hideYaoi ?? true,
          alt: false,
          limit: PAGE_SIZE,
          offset: state.offset,
        });
        const rows = data.search?.rows ?? [];
        state.count = data.search?.count ?? 0;
        if (rows.length === 0) return false;

        for (const manga of rows) {
          const mangaGenres = (manga.genres ?? "").split(",").map((genre) => genre.trim().toLocaleLowerCase());
          if (mangaGenres.some((genre) => excluded.has(genre))) continue;
          const title = manga.title.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
          const slug = manga.slug.toLocaleLowerCase();
          if (
            !title ||
            seenTitles.has(title) ||
            seenIds.has(manga.id) ||
            (slug && seenSlugs.has(slug))
          ) continue;
          seenTitles.add(title);
          seenIds.add(manga.id);
          if (slug) seenSlugs.add(slug);
          state.items.push(manga);
        }
        state.offset += rows.length;
        return state.count === 0 || state.offset < state.count;
      }
    );

    const items = state.items.slice(start, end).map(toItem);
    return {
      items,
      isLastPage: state.items.length <= start + PAGE_SIZE,
    };
  }

  /**
   * Walked-once accumulators for filtered searches. Each page used to restart
   * from offset 0, so deep pages re-walked the whole catalogue; the state is
   * kept per filter set and shared between pages instead.
   */
  private accumulatedSearches = new AccumulatorPool<MangaItem>(CACHE_TTL.feed);

  private getGenres(): Promise<Genre[]> {
    this.genresPromise ??= this.api.query<{ genres: Genre[] }>(GENRES_QUERY)
      .then((data) => data.genres ?? [])
      .catch((error: unknown) => {
        this.genresPromise = undefined;
        throw error;
      });
    return this.genresPromise;
  }

  /** Content details and chapters come from one response, so it is cached briefly. */
  private fetchManga(slug: string): Promise<MangaDetail | null> {
    const now = Date.now();
    const cached = this.mangaCache.get(slug);
    if (cached && now - cached.at < MANGA_CACHE_MS) return cached.promise;

    const promise = this.api.query<{ manga: MangaDetail | null }>(MANGA_QUERY, {
      slug,
    })
      .then((data) => data.manga ?? null)
      .catch((error: unknown) => {
        if (this.mangaCache.get(slug)?.promise === promise) this.mangaCache.delete(slug);
        throw error;
      });
    this.mangaCache.set(slug, { at: now, promise });
    while (this.mangaCache.size > MANGA_CACHE_SIZE) {
      this.mangaCache.delete(this.mangaCache.keys().next().value as string);
    }
    return promise;
  }
}
