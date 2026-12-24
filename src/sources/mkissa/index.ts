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

import { CACHE_TTL, SourceCache } from "../../shared/cache";
import { MkissaApi, MkissaCaptchaError } from "./api";
import {
  API_HASH,
  BASE_URL,
  BUILD_ID,
  COUNTRY_OPTIONS,
  FALLBACK_TAG_OPTIONS,
  FEEDS,
  GENRES,
  PAGE_SIZE,
  POPULAR_SIZE,
  PREF_CAPTCHA_URL,
  PREF_EXCLUDE_TAGS,
  PREF_TAGS,
  SORT_OPTIONS,
  TAG_MAX_PAGES,
  TAG_OPTIONS_KEY,
  TAG_PAGE_SIZE,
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
import {
  ChapterPageGroup,
  CommunityRail,
  Manga,
  MangaList,
  PopularEntry,
  TagEntry,
} from "./types";

const DETAIL_CACHE_MS = 60_000;
const DETAIL_CACHE_SIZE = 12;
/**
 * The API resolves only a handful of aliased lookups per request before it
 * answers "Too many requests", so metadata batches stay small.
 */
const META_BATCH_SIZE = 5;

type SearchFilters = {
  genres?: { include?: string[]; exclude?: string[] };
  tags?: { include?: string[]; exclude?: string[] };
  country?: string;
  allowAdult?: boolean;
  allowUnknown?: boolean;
  denyEcchi?: boolean;
};

/** Fields needed to filter Popular/Community cards by preference. */
type ItemMeta = {
  genres?: string[] | null;
  tags?: string[] | null;
  countryOfOrigin?: string | null;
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
      "x-build-id": String(BUILD_ID),
    },
  });

  private api = new MkissaApi(this.client);
  private detailCache = new Map<string, { at: number; promise: Promise<Manga | null> }>();
  private metaCache = new SourceCache();

  getConfiguration(): SourceConfiguration {
    return { imageReferer: `${BASE_URL}/` };
  }

  // =============================== Settings ================================

  async getSettingsPage(): Promise<UIForm> {
    const [prefs, tagOptions, verifyUrl] = await Promise.all([
      loadPreferences(),
      this.getTagOptions(),
      ObjectStore.string(PREF_CAPTCHA_URL),
    ]);
    return buildSettingsForm(prefs, tagOptions, verifyUrl || BASE_URL);
  }

  async onFormSubmitted(_id: string, data: Record<string, unknown>): Promise<void> {
    await savePreferences(data);
    this.metaCache.clearPrefix("meta:");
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
      if (
        prefs.genres.length ||
        prefs.excludeGenres.length ||
        prefs.tags.length ||
        prefs.excludeTags.length ||
        prefs.country
      ) {
        // The popular rail has no filters of its own; the browse query with
        // the Popular order applies every preference on the server.
        return this.browse(
          {
            sortBy: "Popular",
            genres: prefs.genres,
            excludeGenres: prefs.excludeGenres,
            tags: prefs.tags,
            excludeTags: prefs.excludeTags,
            country: prefs.country || undefined,
            allowAdult: prefs.allowAdult,
            allowUnknown: prefs.allowUnknown,
            denyEcchi: prefs.denyEcchi,
          },
          page
        );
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
      return { items: await this.filterItems(items, prefs), isLastPage: true };
    }
    const list = await this.browse(
      {
        sortBy: feed.sortBy,
        genres: prefs.genres,
        excludeGenres: prefs.excludeGenres,
        tags: prefs.tags,
        excludeTags: prefs.excludeTags,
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
    const tagOptions = await this.getTagOptions();
    return [
      SearchFilter("genres", "Genres", SelectFilter(GENRES, true)),
      SearchFilter("tags", "Tags", SelectFilter(tagOptions, true)),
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
        tags: filters.tags?.include?.filter(Boolean).length
          ? filters.tags.include.filter(Boolean)
          : prefs.tags,
        excludeTags: filters.tags?.exclude?.filter(Boolean).length
          ? filters.tags.exclude.filter(Boolean)
          : prefs.excludeTags,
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
    let groups: ChapterPageGroup[];
    try {
      groups = await this.api.readChapterPages(contentId, chapter, type);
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
    if (!groups.length) throw new ChapterUnavailableError(`No pages available for chapter ${chapter}.`);
    const pages = toChapterPages(contentId, chapterId, groups);
    if (!pages.length) throw new ChapterUnavailableError(`No images available for chapter ${chapter}.`);
    return pages;
  }

  // =============================== Helpers ===============================

  /**
   * Applies the preference filters to feeds that cannot filter on the server
   * (Popular and Community). Genres, tags and origin are fetched in one
   * aliased GraphQL query per batch instead of one detail request per card,
   * which avoids tripping the site's rate limiter.
   */
  private async filterItems(items: Item[], prefs: Preferences): Promise<Item[]> {
    const excluded = new Set(prefs.excludeGenres.map((genre) => genre.toLocaleLowerCase()));
    const included = new Set(prefs.genres.map((genre) => genre.toLocaleLowerCase()));
    const excludedTags = new Set(prefs.excludeTags.map((tag) => tag.toLocaleLowerCase()));
    const includedTags = new Set(prefs.tags.map((tag) => tag.toLocaleLowerCase()));
    const country = prefs.country;
    const missing = items.filter(
      (item) => this.metaCache.get<ItemMeta>(`meta:${item.id}`) === undefined
    );

    for (let start = 0; start < missing.length; start += META_BATCH_SIZE) {
      const batch = missing.slice(start, start + META_BATCH_SIZE);
      const decls = batch.map((_, i) => `$id${i}:String!`).join(",");
      const fields = batch
        .map((_, i) => `m${i}:manga(_id:$id${i}){genres tags countryOfOrigin}`)
        .join(" ");
      const variables = Object.fromEntries(batch.map((item, i) => [`id${i}`, item.id]));
      try {
        const data = await this.api.queryRaw<Record<string, ItemMeta | null>>(
          `query(${decls}){${fields}}`,
          variables
        );
        batch.forEach((item, i) => {
          const meta = data[`m${i}`];
          if (meta) {
            this.metaCache.set<ItemMeta>(`meta:${item.id}`, meta, CACHE_TTL.content);
          }
        });
      } catch {
        // Keep feed items whose metadata could not be verified.
      }
    }

    const matchesCountry = (origin?: string | null): boolean => {
      if (!country) return true;
      const value = (origin ?? "").toUpperCase();
      if (!value) return true;
      if (country === "OTHER") return !["JP", "CN", "KR"].includes(value);
      return value === country;
    };

    return items.filter((item) => {
      const meta = this.metaCache.get<ItemMeta>(`meta:${item.id}`);
      const genres = meta?.genres;
      if (Array.isArray(genres)) {
        if (genres.some((genre) => excluded.has(genre.toLocaleLowerCase()))) return false;
        if (included.size && !genres.some((genre) => included.has(genre.toLocaleLowerCase()))) {
          return false;
        }
      }
      const tags = meta?.tags;
      if (Array.isArray(tags)) {
        if (tags.some((tag) => excludedTags.has(tag.toLocaleLowerCase()))) return false;
        if (includedTags.size && !tags.some((tag) => includedTags.has(tag.toLocaleLowerCase()))) {
          return false;
        }
      }
      return matchesCountry(meta?.countryOfOrigin);
    });
  }

  /**
   * Live tag vocabulary from `queryTags`, shared by the settings form and the
   * search filter. Only namespaced theme/format tags are usable in
   * `SearchInput.tags`; studio and magazine entries are excluded.
   */
  private getTagOptions(): Promise<LabeledOption[]> {
    return this.metaCache
      .cached(TAG_OPTIONS_KEY, CACHE_TTL.options, async () => {
        const seen = new Set<string>();
        const collected: { option: LabeledOption; count: number }[] = [];
        for (let page = 1; page <= TAG_MAX_PAGES; page++) {
          const data = await this.api.query<{ queryTags?: { edges?: TagEntry[] | null } | null }>(
            API_HASH.tags,
            { limit: TAG_PAGE_SIZE, page }
          );
          const edges = data.queryTags?.edges ?? [];
          for (const entry of edges) {
            const slug = entry.slug?.trim();
            if (!slug || !slug.includes(":") || seen.has(slug)) continue;
            seen.add(slug);
            const title =
              entry.name?.trim() ||
              slug.replace(/^[^:]+:/, "").replace(/_/g, " ");
            collected.push({
              option: { id: slug, title },
              count: entry.mangaCount ?? 0,
            });
          }
          if (edges.length < TAG_PAGE_SIZE) break;
        }
        if (!collected.length) throw new Error("MKissa returned no tag options.");
        return collected
          .sort((a, b) => b.count - a.count || a.option.title.localeCompare(b.option.title))
          .map(({ option }) => option);
      })
      .catch(() => FALLBACK_TAG_OPTIONS);
  }

  private async browse(
    args: {
      query?: string;
      sortBy?: string;
      genres?: string[];
      excludeGenres?: string[];
      tags?: string[];
      excludeTags?: string[];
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
    if (args.excludeGenres?.length) search.excludeGenres = args.excludeGenres;
    if (args.tags?.length) search.tags = args.tags;
    if (args.excludeTags?.length) search.excludeTags = args.excludeTags;
    // countryOrigin is an argument of the mangas query, not a SearchInput field.
    const variables: Record<string, unknown> = {
      search,
      limit: PAGE_SIZE,
      page,
      translationType: "sub",
    };
    if (args.country) variables.countryOrigin = args.country;

    const data = await this.api.query<{ mangas?: MangaList }>(API_HASH.browse, variables);
    const { items, total } = toItems(data.mangas ?? {});
    return {
      items,
      total,
      isLastPage: items.length === 0 || (total ? page * PAGE_SIZE >= total : items.length < PAGE_SIZE),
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
