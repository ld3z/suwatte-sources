"use httpclient";

import {
  Chapter,
  ChapterPage,
  ChapterUnavailableError,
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
  SourceVariant,
  TextFilter,
  UIForm,
} from "@suwatte/toolchain";

import { query } from "./api";
import {
  BASE_URL,
  ALL_LANGUAGES,
  CHAPTER_COUNT_OPTIONS,
  CHAPTER_FULL_PAGE_SIZE,
  CHAPTER_PAGE_SIZE,
  CONTENT_RATING_OPTIONS,
  DEFAULT_SORT,
  DEMOGRAPHIC_OPTIONS,
  FEEDS,
  FORMAT_OPTIONS,
  GENRE_MODE_OPTIONS,
  GENRE_OPTIONS,
  LANGUAGE_OPTIONS,
  LATEST_UPLOADS_SIZE,
  PAGE_SIZE,
  RECENTLY_ADDED_SIZE,
  SORT_OPTIONS,
  STATUS_OPTIONS,
  TYPE_OPTIONS,
  resolveMirror,
} from "./constants";
import { info, variants } from "./info";
import {
  allowsComic,
  editionsForTitle,
  mergedEditions,
  pageUrls,
  publishedAt,
  toChapters,
  toContent,
  toItem,
  toPagedItems,
  rankEditions,
} from "./parsers";
import {
  CHAPTER_PAGES_QUERY,
  CHAPTER_SOURCE_QUERY,
  CHAPTERS_FULL_QUERY,
  CHAPTERS_UNIQUE_QUERY,
  COMIC_QUERY,
  EDITIONS_QUERY,
  LATEST_UPLOADS_QUERY,
  RECENTLY_ADDED_QUERY,
  TITLE_COMICS_QUERY,
  TITLE_NODE_QUERY,
  BROWSE_QUERY,
} from "./queries";
import {
  ContentDefaults,
  browseSelect,
  chosenOrDefault,
  excluded,
  included,
  parseDeepLink,
  parseYearRange,
} from "./search";
import {
  acceptLanguage,
  buildSettingsForm,
  loadPreferences,
  Preferences,
  savePreferences,
} from "./settings";
import {
  BrowseResponse,
  BrowseSelect,
  ChapterData,
  ChapterListPage,
  ChapterListResponse,
  ChapterPagesResponse,
  ComicData,
  ComicNodeResponse,
  LatestUploadsResponse,
  RecentlyAddedResponse,
  TitleNodeResponse,
} from "./types";

import { CACHE_TTL, SourceCache } from "../../shared/cache";

export default class XComic implements Delegate {
  static info: SourceInfo = info;
  static variants: SourceVariant[] = variants;

  private origin = BASE_URL;
  private client = this.makeClient(BASE_URL);
  private languages: string[];
  /** Cursor (`before`) that opens the next page of a cursor feed. */
  private cursors = new Map<string, number>();
  /** Caches series details and cursor-feed pages so deep links and paging reuse work. */
  private cache = new SourceCache();

  constructor(args?: Record<string, unknown>) {
    const language = args?.language;
    this.languages =
      typeof language === "string" && language && language !== ALL_LANGUAGES
        ? [language]
        : [];
  }

  private makeClient(origin: string): Client {
    return new HttpClient({
      baseUrl: origin,
      cloudflareResolutionURL: origin,
      timeout: 30_000,
      retries: 2,
      rateLimit: { permits: 6, period: 1 },
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Origin: origin,
        Referer: `${origin}/`,
      },
    });
  }

  getConfiguration(): SourceConfiguration {
    return { imageReferer: `${this.origin}/` };
  }

  async willRequestImage(request: NetworkRequest): Promise<NetworkRequest> {
    return {
      ...request,
      headers: { ...request.headers, Referer: `${this.origin}/` },
    };
  }

  // =============================== Settings ================================

  async getSettingsPage(): Promise<UIForm> {
    return buildSettingsForm(await loadPreferences());
  }

  async onFormSubmitted(_id: string, data: Record<string, unknown>): Promise<void> {
    await savePreferences(data);
    // Preferences can change the mirror, ratings and dedupe rules.
    this.cache.clear();
    this.cursors.clear();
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
    const session = await this.session();
    const feed = FEEDS.find((entry) => entry.id === request.key) ?? FEEDS[0];
    if (feed.kind === "latest") return this.latestUploads(session, page);
    if (feed.kind === "recent") return this.recentlyAdded(session, page);
    return this.browse(
      session,
      browseSelect({
        page,
        sortby: feed.sort ?? DEFAULT_SORT,
        ...this.defaults(session),
      }),
      false
    );
  }

  // =============================== Search ===============================

  async getSortOptions(): Promise<SortOptions> {
    return { options: SORT_OPTIONS, disableOrdering: true };
  }

  async getSearchFilters(): Promise<SearchFilter[]> {
    return [
      SearchFilter("ratings", "Content Rating", SelectFilter(CONTENT_RATING_OPTIONS, false)),
      SearchFilter("types", "Content Type", SelectFilter(TYPE_OPTIONS, false)),
      SearchFilter("demographics", "Demographics", SelectFilter(DEMOGRAPHIC_OPTIONS, false)),
      SearchFilter("genres", "Genres", SelectFilter(GENRE_OPTIONS, true)),
      SearchFilter("formats", "Formats", SelectFilter(FORMAT_OPTIONS, true)),
      SearchFilter("genre_mode", "Genre Match", PickerFilter(GENRE_MODE_OPTIONS)),
      SearchFilter("exclude_mode", "Excluded Genre Match", PickerFilter(GENRE_MODE_OPTIONS)),
      SearchFilter("status", "Status", SelectFilter(STATUS_OPTIONS, false)),
      SearchFilter("chapters", "Chapter Count", PickerFilter(CHAPTER_COUNT_OPTIONS)),
      SearchFilter("year", "Year", TextFilter()),
      SearchFilter("original_languages", "Original Language", SelectFilter(LANGUAGE_OPTIONS, false)),
      SearchFilter("languages", "Translated Language", SelectFilter(LANGUAGE_OPTIONS, false)),
    ];
  }

  async getSearchResults(request: SearchRequest, page: number): Promise<PagedItemList> {
    const session = await this.session();
    const queryText = request.query?.trim() ?? "";
    if (page === 1 && queryText) {
      const linked = await this.linkedItem(queryText, session);
      if (linked) return { items: [linked], isLastPage: true };
    }

    const filters = (request.filters ?? {}) as Record<string, unknown>;
    const defaults = this.defaults(session);
    const genres = filters.genres;
    const formats = filters.formats;
    const [yearMin, yearMax] = parseYearRange(
      typeof filters.year === "string" ? filters.year : ""
    );
    const chapterCount = typeof filters.chapters === "string" ? filters.chapters : "";
    const sort = SORT_OPTIONS.some((option) => option.id === request.sort?.key)
      ? request.sort!.key
      : DEFAULT_SORT;
    // A word with no order asked for lists every edition, so a reader can pick a team.
    // A ranked browse lists each work once. Merged libraries already collapse them.
    const everyEdition = queryText !== "" && sort === DEFAULT_SORT && !session.prefs.mergeEditions;

    return this.browse(
      session,
      browseSelect({
        page,
        sortby: sort,
        word: queryText,
        incTypes: chosenOrDefault(included(filters.types), defaults.incTypes),
        incContentRatings: chosenOrDefault(included(filters.ratings), defaults.incContentRatings),
        incTLangs: chosenOrDefault(included(filters.languages), defaults.incTLangs),
        incOLangs: included(filters.original_languages),
        incDemographics: included(filters.demographics),
        incGenres: [
          ...(included(genres).length ? included(genres) : session.prefs.genres),
          ...(included(formats).length ? included(formats) : session.prefs.formats),
        ],
        excGenres: [
          ...(excluded(genres).length ? excluded(genres) : session.prefs.excludedGenres),
          ...(excluded(formats).length ? excluded(formats) : session.prefs.excludedFormats),
        ],
        incGenresMode:
          filters.genre_mode === "or"
            ? "or"
            : filters.genre_mode === "and"
              ? "and"
              : included(genres).length ||
                  included(formats).length ||
                  (!session.prefs.genres.length && !session.prefs.formats.length)
                ? "and"
                : "or",
        excGenresMode: filters.exclude_mode === "and" ? "and" : "or",
        origStatus: included(filters.status),
        chapCount: chapterCount && chapterCount !== "any" ? chapterCount : "",
        releaseYearMin: yearMin,
        releaseYearMax: yearMax,
      }),
      everyEdition
    );
  }

  // =========================== Content Details ============================

  async getContent(contentId: string): Promise<Content> {
    const session = await this.session();
    return this.cache.cached(
      `content:${session.origin}:${session.language}:${contentId}`,
      CACHE_TTL.content,
      async () => {
        const data = await query<ComicNodeResponse>(
          this.client,
          COMIC_QUERY,
          { id: contentId },
          session.language
        );
        const comic = data.get_comicNode?.data;
        if (!comic) throw new Error(`xComic has no edition with id ${contentId}.`);

        const showTeam = session.prefs.showTeam && !session.prefs.mergeEditions;
        const content = toContent(comic, session.origin, showTeam);
        const redirected = comic.work?.data;
        if (redirected?.isMerged && redirected.mergedTo && redirected.mergedTo !== comic.titleId) {
          content.endpoints = await this.trackers(redirected.mergedTo, session.language);
        }
        return content;
      }
    );
  }

  async getChapters(contentId: string): Promise<Chapter[]> {
    const session = await this.session();
    const data = await query<ComicNodeResponse>(
      this.client,
      EDITIONS_QUERY,
      { id: contentId, merge: session.prefs.mergeEditions },
      session.language
    );
    const comic = data.get_comicNode?.data ?? { id: contentId, name: contentId };
    const editions = session.prefs.mergeEditions
      ? mergedEditions(comic, session.languages)
      : [comic];
    const lists = await Promise.all(
      editions.map((edition) => this.chapterList(edition.id, session))
    );
    return toChapters(
      editions.map((edition, index) => ({ edition, entries: lists[index] ?? [] })),
      session.origin
    );
  }

  async getChapterPages(_contentId: string, chapterId: string): Promise<ChapterPage[]> {
    const session = await this.session();
    const data = await query<ChapterPagesResponse>(
      this.client,
      CHAPTER_PAGES_QUERY,
      { id: chapterId },
      session.language
    );
    const pages = pageUrls(data.get_chapterNode?.data?.imageUrls, session.origin);
    if (pages.length === 0) {
      throw new ChapterUnavailableError(`xComic returned no pages for chapter ${chapterId}.`);
    }
    return pages.map((url) => ({ url }));
  }

  // =============================== Helpers ===============================

  private async session(): Promise<{
    prefs: Preferences;
    origin: string;
    ratings: string[];
    language: string;
    languages: string[];
  }> {
    const prefs = await loadPreferences();
    const origin = resolveMirror(prefs.mirror);
    if (origin !== this.origin) {
      this.origin = origin;
      this.client = this.makeClient(origin);
    }
    const ratings = (await this.safeMode())
      ? prefs.ratings.filter((rating) => rating === "safe")
      : prefs.ratings;
    return {
      prefs,
      origin,
      ratings: ratings.length > 0 ? ratings : ["safe"],
      language: acceptLanguage(this.languages),
      languages: this.languages,
    };
  }

  private async safeMode(): Promise<boolean> {
    if (typeof Application === "undefined") return false;
    try {
      return (await Application.getContentIntent()).isSafeModeEnabled;
    } catch {
      return false;
    }
  }

  private defaults(session: {
    prefs: Preferences;
    ratings: string[];
    languages: string[];
  }): Pick<BrowseSelect, "incTypes" | "incContentRatings" | "incTLangs" | "incGenres" | "excGenres" | "incGenresMode" | "excGenresMode"> {
    return {
      incTypes: session.prefs.types,
      incContentRatings: session.ratings,
      incTLangs: session.languages,
      incGenres: [...session.prefs.genres, ...session.prefs.formats],
      excGenres: [...session.prefs.excludedGenres, ...session.prefs.excludedFormats],
      incGenresMode: "or",
      excGenresMode: "or",
    };
  }

  private async browse(
    session: { origin: string; prefs: Preferences; language: string; languages: string[] },
    select: BrowseSelect,
    everyEdition: boolean
  ): Promise<PagedItemList> {
    const data = await query<BrowseResponse>(this.client, BROWSE_QUERY, { select }, session.language);
    const nodes = data.get_title_browse_items ?? [];
    const showTeam = session.prefs.showTeam && !session.prefs.mergeEditions;
    const comics = nodes.flatMap((node) =>
      editionsForTitle(node, select.incTLangs, everyEdition)
    );
    return toPagedItems(comics, { origin: session.origin, showTeam }, nodes.length < select.size);
  }

  private async latestUploads(
    session: { origin: string; prefs: Preferences; ratings: string[]; language: string; languages: string[] },
    page: number
  ): Promise<PagedItemList> {
    await this.ensureCursor("latest", page, (current) => this.latestPage(session, current));
    return this.latestPage(session, page);
  }

  private async latestPage(
    session: { origin: string; prefs: Preferences; ratings: string[]; language: string; languages: string[] },
    page: number
  ): Promise<PagedItemList> {
    return this.cache.cached(
      `cursorpage:latest:${session.origin}:${session.language}:${page}`,
      CACHE_TTL.feed,
      () => this.latestPageUncached(session, page)
    );
  }

  private async latestPageUncached(
    session: { origin: string; prefs: Preferences; ratings: string[]; language: string; languages: string[] },
    page: number
  ): Promise<PagedItemList> {
    const before = page > 1 ? this.cursors.get(this.cursorKey("latest", page)) : undefined;
    const data = await query<LatestUploadsResponse>(
      this.client,
      LATEST_UPLOADS_QUERY,
      {
        select: {
          first: 0,
          limit: LATEST_UPLOADS_SIZE,
          ...(before == null ? {} : { before }),
        },
      },
      session.language
    );
    const feed = data.get_title_latestUploads;
    const allow = this.feedFilter(session);
    const seen = new Set<string>();
    const comics = (feed?.items ?? [])
      .flatMap((entry) => entry.chapters ?? [])
      .map((chapter) => chapter.data)
      .filter((chapter) => (chapter.dbStatus ?? "normal") === "normal" && chapter.comicNode?.data)
      .sort((left, right) => publishedAt(right) - publishedAt(left))
      .flatMap((chapter) => {
        const comic = chapter.comicNode!.data;
        const key = session.prefs.mergeEditions ? comic.titleId || comic.id : comic.id;
        if (!allow(comic) || seen.has(key)) return [];
        seen.add(key);
        return [comic];
      });
    return this.cursorPage("latest", page, before, feed?.before, comics, session);
  }

  private async recentlyAdded(
    session: { origin: string; prefs: Preferences; ratings: string[]; language: string; languages: string[] },
    page: number
  ): Promise<PagedItemList> {
    await this.ensureCursor("recent", page, (current) => this.recentPage(session, current));
    return this.recentPage(session, page);
  }

  private async recentPage(
    session: { origin: string; prefs: Preferences; ratings: string[]; language: string; languages: string[] },
    page: number
  ): Promise<PagedItemList> {
    return this.cache.cached(
      `cursorpage:recent:${session.origin}:${session.language}:${page}`,
      CACHE_TTL.feed,
      () => this.recentPageUncached(session, page)
    );
  }

  private async recentPageUncached(
    session: { origin: string; prefs: Preferences; ratings: string[]; language: string; languages: string[] },
    page: number
  ): Promise<PagedItemList> {
    const before = page > 1 ? this.cursors.get(this.cursorKey("recent", page)) : undefined;
    const data = await query<RecentlyAddedResponse>(
      this.client,
      RECENTLY_ADDED_QUERY,
      {
        select: {
          size: RECENTLY_ADDED_SIZE,
          ...(before == null ? {} : { before }),
        },
      },
      session.language
    );
    const feed = data.get_comic_recentlyAdded;
    const allow = this.feedFilter(session);
    const seen = new Set<string>();
    const comics = (feed?.items ?? []).flatMap((node) => {
      const key = session.prefs.mergeEditions ? node.data.titleId || node.data.id : node.data.id;
      if (!allow(node.data) || seen.has(key)) return [];
      seen.add(key);
      return [node.data];
    });
    return this.cursorPage("recent", page, before, feed?.before, comics, session);
  }

  private cursorPage(
    feed: string,
    page: number,
    before: number | undefined,
    next: number | null | undefined,
    comics: ComicData[],
    session: { origin: string; prefs: Preferences }
  ): PagedItemList {
    const advanced = next != null && (before == null || next < before);
    if (advanced) this.cursors.set(this.cursorKey(feed, page + 1), next);
    return toPagedItems(
      comics,
      { origin: session.origin, showTeam: session.prefs.showTeam && !session.prefs.mergeEditions },
      !advanced
    );
  }

  /** Pages a cursor feed in order, since page 3's cursor only exists after page 2. */
  private async ensureCursor(
    feed: string,
    page: number,
    load: (page: number) => Promise<PagedItemList>
  ): Promise<void> {
    for (let current = 1; current < page; current++) {
      if (this.cursors.has(this.cursorKey(feed, current + 1))) continue;
      const result = await load(current);
      if (result.isLastPage) return;
    }
  }

  private cursorKey(feed: string, page: number): string {
    return `${feed}:${page}`;
  }

  private feedFilter(session: {
    prefs: Preferences;
    ratings: string[];
    languages: string[];
  }): (comic: ComicData) => boolean {
    const filters: ContentDefaults = {
      types: session.prefs.types,
      ratings: session.ratings,
      languages: session.languages,
      genres: session.prefs.genres,
      excludedGenres: session.prefs.excludedGenres,
      formats: session.prefs.formats,
      excludedFormats: session.prefs.excludedFormats,
    };
    return (comic) => allowsComic(comic, filters);
  }

  private async chapterList(
    contentId: string,
    session: { prefs: Preferences; language: string }
  ): Promise<ChapterData[]> {
    const dedupe = session.prefs.deduplicateChapters;
    const size = dedupe ? CHAPTER_PAGE_SIZE : CHAPTER_FULL_PAGE_SIZE;
    const first = await this.chapterPage(contentId, 1, dedupe, size, session.language);
    const entries = (first?.items ?? []).map((item) => item.data);
    const total = first?.paging?.total ?? entries.length;
    if (total > entries.length) {
      const pages = Math.max(1, Math.ceil(total / size));
      const rest = await Promise.all(
        Array.from({ length: pages - 1 }, (_, offset) =>
          this.chapterPage(contentId, offset + 2, dedupe, size, session.language)
        )
      );
      for (const page of rest) entries.push(...(page?.items ?? []).map((item) => item.data));
    }
    // The total can overcount (stale paging data), so only an empty list with a
    // known total is an error.
    if (entries.length === 0 && total > 0) {
      throw new ChapterUnavailableError(`xComic sent no chapters for ${contentId} (expected ${total}).`);
    }
    return entries;
  }

  private async chapterPage(
    contentId: string,
    page: number,
    dedupe: boolean,
    size: number,
    language: string
  ): Promise<ChapterListPage | null | undefined> {
    const data = await query<ChapterListResponse>(
      this.client,
      dedupe ? CHAPTERS_UNIQUE_QUERY : CHAPTERS_FULL_QUERY,
      { select: { comic_id: contentId, page, size, sortby: "chapter_desc" } },
      language
    );
    return dedupe ? data.get_comic_chapterList_uniqList : data.get_comic_chapterList_fullList;
  }

  private async linkedItem(
    queryText: string,
    session: { origin: string; prefs: Preferences; language: string; languages: string[] }
  ): Promise<ReturnType<typeof toItem> | null> {
    const link = parseDeepLink(queryText);
    if (!link) return null;
    try {
      const contentId =
        link.kind === "edition"
          ? link.id
          : link.kind === "title"
            ? await this.editionOf(link.id, session)
            : await this.editionOfChapter(link.id, session.language);
      if (!contentId) return null;
      const content = await this.getContent(contentId);
      return {
        id: contentId,
        title: content.title,
        coverImage: content.coverImage,
        webUrl: content.webUrl,
        rating: content.rating,
      };
    } catch {
      return null;
    }
  }

  private async editionOf(
    titleId: string,
    session: { prefs: Preferences; language: string; languages: string[] }
  ): Promise<string | null> {
    const data = await query<TitleNodeResponse>(
      this.client,
      TITLE_COMICS_QUERY,
      { id: titleId },
      session.language
    );
    const editions = (data.get_title_titleNode?.comicNodes ?? []).map((node) => node.data);
    return rankEditions(editions, session.languages)[0]?.id ?? null;
  }

  private async editionOfChapter(chapterId: string, language: string): Promise<string | null> {
    const data = await query<ChapterPagesResponse>(
      this.client,
      CHAPTER_SOURCE_QUERY,
      { id: chapterId },
      language
    );
    return data.get_chapterNode?.data?.comicNode?.data?.id ?? null;
  }

  private async trackers(titleId: string, language: string): Promise<Record<string, string> | undefined> {
    try {
      const data = await query<TitleNodeResponse>(
        this.client,
        TITLE_NODE_QUERY,
        { id: titleId },
        language
      );
      const sites = data.get_title_titleNode?.data?.trackingSites;
      if (!sites) return undefined;
      const content = toContent(
        { id: titleId, work: { data: { trackingSites: sites } } },
        this.origin,
        false
      );
      return content.endpoints;
    } catch {
      return undefined;
    }
  }
}
