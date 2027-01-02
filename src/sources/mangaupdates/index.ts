"use httpclient";

import {
  ContentDestination,
  PickerFilter,
  SearchFilter,
  SelectFilter,
  SourceError,
} from "@suwatte/toolchain";
import type {
  Content,
  ContentProgressData,
  Delegate,
  Destination,
  HomePage,
  ItemListRequest,
  LibrarySyncPullRequest,
  LibrarySyncPullResult,
  LibrarySyncPushRequest,
  LibrarySyncPushResult,
  PagedItemList,
  HttpClient,
  PopulatedForm,
  SearchRequest,
  SetupState,
  SortOptions,
  SourceConfiguration,
  SourceInfo,
  UIForm,
  UIFormActionResult,
} from "@suwatte/toolchain";

import { CACHE_TTL, SourceCache, stableKey } from "../../shared/cache";
import { MangaUpdatesApi } from "./api";
import {
  BUILTIN_LIST_TYPES,
  FEED_POPULAR,
  FORM_LOGOUT,
  FORM_STATUS,
  LIST_FEED_PREFIX,
  PAGE_SIZE,
  RATE_LIMIT,
  SORT_OPTIONS,
  TYPE_OPTIONS,
  USER_AGENT,
  API_URL,
} from "./constants";
import { info } from "./info";
import {
  LIBRARY_SYNC_CAPABILITIES,
  MangaUpdatesLibrarySync,
} from "./librarySync";
import { listSeriesToItem, seriesIdOf, toContent, toItem } from "./parsers";
import {
  buildSettingsForm,
  buildTrackEntryForm,
  isSettingsForm,
  isTrackForm,
  readCredentials,
  readTrackForm,
} from "./settings";
import type { Session } from "./storage";
import {
  clearSession,
  loadLastReadDate,
  loadSession,
  saveLastReadDate,
  saveSession,
} from "./storage";
import type {
  ListsSeriesModelUpdate,
  MuList,
  SearchBody,
  SeriesSearchResponse,
  SeriesSummary,
} from "./types";

const AUTH_MESSAGE =
  "Sign in to your MangaUpdates account in Source Settings to sync progress.";

function idFromUrl(url: string): number | null {
  const link = String(url ?? "");
  let id = link.match(/[?&]id=(\d{1,15})/)?.[1];
  if (!id) {
    const match = link.match(/mangaupdates\.com\/series\/[^/?#]+\/([^/?#]+)/i);
    if (match) {
      try {
        return seriesIdOf(decodeURIComponent(match[1]));
      } catch {
        return null;
      }
    }
    return null;
  }
  return seriesIdOf(id);
}

export default class MangaUpdates implements Delegate {
  static info: SourceInfo = info;

  readonly client: HttpClient;

  private sessionCache: Session | null | undefined;
  private identityCache?: { token: string; identity: string };
  private cache = new SourceCache();
  private api: MangaUpdatesApi;
  private sync: MangaUpdatesLibrarySync;

  constructor(
    client: HttpClient = new HttpClient({
      baseUrl: API_URL,
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
      rateLimit: RATE_LIMIT,
    })
  ) {
    this.client = client;
    this.api = new MangaUpdatesApi(
      this.client,
      () => this.getToken(),
      () => this.invalidateToken()
    );
    this.sync = new MangaUpdatesLibrarySync(this.api, () => this.identity());
  }

  getConfiguration(): SourceConfiguration {
    return {
      endpoint: ["mangaupdates", "mangaupdates.com"],
      urlHosts: ["mangaupdates.com"],
      librarySync: LIBRARY_SYNC_CAPABILITIES,
    };
  }

  async getSetupState(): Promise<SetupState> {
    return (await this.getToken())
      ? { ready: true }
      : { ready: false, message: AUTH_MESSAGE };
  }

  // =============================== Home & Lists ==============================

  async getHomePage(): Promise<HomePage> {
    const feeds: HomePage["feeds"] = [
      {
        id: FEED_POPULAR,
        title: "Most Read Series",
        content: { list: { key: FEED_POPULAR } },
      },
    ];

    if (await this.getToken()) {
      const lists = await this.api.lists().catch(() => [] as MuList[]);
      for (const type of BUILTIN_LIST_TYPES) {
        const list = lists.find((l) => l.type === type);
        if (list) {
          feeds.push({
            id: `${LIST_FEED_PREFIX}${list.list_id}`,
            title: list.title,
            content: { list: { key: `${LIST_FEED_PREFIX}${list.list_id}` } },
          });
        }
      }
    }

    return { feeds };
  }

  async getItemList(request: ItemListRequest, page: number): Promise<PagedItemList> {
    if (request.key === FEED_POPULAR || !request.key?.startsWith(LIST_FEED_PREFIX)) {
      return this.searchPage({ page, perpage: PAGE_SIZE, orderby: "list_reading" }, page);
    }

    const listId = Number(request.key.slice(LIST_FEED_PREFIX.length));
    if (!Number.isSafeInteger(listId) || listId <= 0) {
      throw new Error("Unknown MangaUpdates list.");
    }
    return this.cache.cached(`list:${listId}:${page}`, CACHE_TTL.feed, async () => {
      const response = await this.api.searchList(listId, page, PAGE_SIZE);
      const items = (response.results ?? []).map((row) =>
        listSeriesToItem(row.record, row.metadata?.series)
      );
      const total = response.total_hits ?? 0;
      return {
        items,
        total,
        isLastPage: items.length === 0 || page * PAGE_SIZE >= total,
      };
    });
  }

  // ================================ Search ==================================

  async getSortOptions(): Promise<SortOptions> {
    return { options: [...SORT_OPTIONS] };
  }

  async getSearchFilters(): Promise<SearchFilter[]> {
    return [
      SearchFilter("type", "Series Type", PickerFilter([{ id: "any", title: "Any" }, ...TYPE_OPTIONS])),
      SearchFilter(
        "flags",
        "Filters",
        SelectFilter(
          [
            { id: "completed", title: "Completed" },
            { id: "scanlated", title: "Scanlated" },
          ],
          true
        )
      ),
    ];
  }

  async getSearchResults(
    request: SearchRequest,
    page: number
  ): Promise<PagedItemList> {
    const query = request.query?.trim() ?? "";
    const pastedId = idFromUrl(query);
    if (pastedId !== null) {
      const series = await this.fetchSeries(pastedId);
      return { items: [toItem(series)], total: 1, isLastPage: true };
    }

    const filters = (request.filters ?? {}) as Record<string, any>;
    const type = typeof filters.type === "string" && filters.type && filters.type !== "any"
      ? [filters.type]
      : undefined;
    const flags: string[] = [];
    const include = filters.flags?.include ?? [];
    if (Array.isArray(include)) {
      for (const flag of include) {
        if (flag === "completed" || flag === "scanlated") flags.push(flag);
      }
    }

    const sortKey = request.sort?.key;
    const body: SearchBody = {
      search: query || undefined,
      page,
      perpage: PAGE_SIZE,
      orderby: SORT_OPTIONS.some((option) => option.id === sortKey)
        ? sortKey
        : undefined,
      type,
      filters: flags.length ? flags : undefined,
    };
    return this.cache.cached(
      `search:${stableKey(body)}`,
      CACHE_TTL.search,
      () => this.searchPage(body, page)
    );
  }

  private async searchPage(body: SearchBody, page: number): Promise<PagedItemList> {
    const response = await this.api.searchSeries(body);
    const items = (response.results ?? []).map((row) => toItem(row.record));
    const total = response.total_hits ?? 0;
    return {
      items,
      total,
      isLastPage: items.length === 0 || page * PAGE_SIZE >= total,
    };
  }

  async handleURL(url: string): Promise<Destination | null> {
    const id = idFromUrl(url);
    if (id !== null) return ContentDestination(String(id));

    const slug = String(url ?? "").match(/mangaupdates\.com\/series\/[^/?#]+\/([^/?#]+)/i)?.[1];
    if (!slug) return null;
    try {
      const response = await this.api.searchSeries({
        search: decodeURIComponent(slug).replace(/-/g, " "),
        page: 1,
        perpage: 5,
      });
      const hit = response.results?.[0]?.record;
      return hit ? ContentDestination(String(hit.series_id)) : null;
    } catch {
      return null;
    }
  }

  // =========================== Content Details ==============================

  async getContent(contentId: string): Promise<Content> {
    const id = seriesIdOf(contentId);
    if (id === null) throw new Error(`Invalid MangaUpdates series id: ${contentId}`);
    const series = await this.fetchSeries(id);
    let trackStatus;
    try {
      trackStatus = (await this.getContentProgress(contentId))?.status;
    } catch {
      // Details stay readable when the reader is not signed in.
    }
    return toContent(series, trackStatus);
  }

  private async fetchSeries(id: number): Promise<SeriesSummary> {
    return this.cache.cached(`series:${id}`, CACHE_TTL.content, () =>
      this.api.getSeries(id)
    );
  }

  // =========================== Authentication ===============================

  async getSettingsPage(): Promise<UIForm> {
    const session = await this.loadSession();
    return buildSettingsForm(session?.username, Boolean(session));
  }

  async onFormSubmitted(id: string, data: PopulatedForm): Promise<void> {
    const values = (data ?? {}) as Record<string, unknown>;
    if (isSettingsForm(values)) {
      const credentials = readCredentials(values);
      if (!credentials) {
        await this.clearAuthentication();
        return;
      }
      const token = await this.api.login(credentials.username, credentials.password);
      await saveSession({ token, username: credentials.username });
      this.sessionCache = { token, username: credentials.username };
      this.identityCache = undefined;
      this.cache.clear();
      return;
    }

    if (isTrackForm(values)) {
      await this.saveTrackForm(id, values);
    }
  }

  async onFormAction(
    _formId: string,
    actionId: string,
    _data: PopulatedForm
  ): Promise<UIFormActionResult | void> {
    if (actionId === FORM_LOGOUT) {
      await this.clearAuthentication();
      return { reload: true, message: "Signed out of MangaUpdates." };
    }
  }

  async clearAuthentication(): Promise<void> {
    await clearSession();
    this.sessionCache = null;
    this.identityCache = undefined;
    this.cache.clear();
  }

  async refreshSession(): Promise<boolean> {
    if (!(await this.getToken())) return false;
    try {
      await this.identity();
      return true;
    } catch (error) {
      if (error instanceof SourceError && error.kind === "authRequired") {
        await this.clearAuthentication();
      }
      return false;
    }
  }

  private async loadSession(): Promise<Session | null> {
    if (this.sessionCache === undefined) {
      this.sessionCache = await loadSession();
    }
    return this.sessionCache;
  }

  private async getToken(): Promise<string | null> {
    return (await this.loadSession())?.token ?? null;
  }

  private async invalidateToken(): Promise<void> {
    this.sessionCache = null;
    this.identityCache = undefined;
    this.cache.clearPrefix("list:");
    await clearSession();
  }

  private async identity(): Promise<string> {
    const token = await this.getToken();
    if (!token) throw new SourceError("authRequired", AUTH_MESSAGE);
    if (this.identityCache?.token === token) return this.identityCache.identity;

    const profile = await this.api.profile();
    const userId = profile.user_id ?? profile.id;
    if (userId === undefined || userId === null) {
      throw new Error("MangaUpdates did not return an account id.");
    }
    const identity = `mu:${userId}`;
    this.identityCache = { token, identity };
    return identity;
  }

  // ============================ Progress Sync ===============================

  async getTrackEntryPage(id: string): Promise<UIForm> {
    const seriesId = seriesIdOf(id);
    if (seriesId === null) throw new Error(`Invalid MangaUpdates series id: ${id}`);
    return buildTrackEntryForm(this.api, seriesId);
  }

  async getContentProgress(id: string): Promise<ContentProgressData | null> {
    const seriesId = seriesIdOf(id);
    if (seriesId === null) return null;
    const found = await this.sync.entryOf(seriesId);
    if (!found) return null;

    const chapter = found.entry.chapter;
    const lastReadDate = await loadLastReadDate(String(seriesId));
    return {
      ...(chapter !== undefined ? { progress: chapter } : {}),
      ...(found.entry.status?.value !== undefined
        ? { status: found.entry.status.value }
        : {}),
      ...(lastReadDate ? { lastReadDate } : {}),
    };
  }

  async onChaptersMarked(
    id: string,
    chapters: number[],
    isRead: boolean
  ): Promise<void> {
    // MangaUpdates stores a single highest chapter and cannot unmark chapters.
    if (!isRead) return;
    const seriesId = seriesIdOf(id);
    if (seriesId === null) return;
    const numbers = chapters.filter((n) => Number.isFinite(n) && n >= 0);
    if (numbers.length === 0) return;
    const highest = Math.max(...numbers);

    const current = await this.api.getListSeries(seriesId);
    if (!current) {
      const lists = await this.api.lists();
      const reading = lists.find((l) => l.type === "read") ?? lists[0];
      if (!reading) throw new Error("No MangaUpdates list is available.");
      await this.api.addListSeries([
        {
          list_id: reading.list_id,
          series: { id: seriesId },
          status: { chapter: highest, volume: 0 },
        },
      ]);
      await saveLastReadDate(String(seriesId), new Date());
      return;
    }

    if (highest <= (current.status?.chapter ?? 0)) return;
    const payload: ListsSeriesModelUpdate = {
      list_id: current.list_id,
      series: { id: seriesId },
      status: {
        chapter: highest,
        ...(current.status?.volume !== undefined
          ? { volume: current.status.volume }
          : {}),
      },
    };
    await this.api.updateListSeries([payload]);
    await saveLastReadDate(String(seriesId), new Date());
  }

  private async saveTrackForm(id: string, data: Record<string, unknown>): Promise<void> {
    const seriesId = seriesIdOf(id);
    if (seriesId === null) throw new Error(`Invalid MangaUpdates series id: ${id}`);
    const values = readTrackForm(data);
    const [current, lists, rating] = await Promise.all([
      this.api.getListSeries(seriesId),
      this.api.lists(),
      this.api.getUserRating(seriesId).catch(() => null),
    ]);

    if (!values.status) {
      if (current) await this.api.deleteListSeries([seriesId]);
    } else {
      const target = lists.find(
        (l) => l.type === values.status || String(l.list_id) === values.status
      );
      if (!target) throw new Error("Unknown MangaUpdates list.");
      const currentChapter = current?.status?.chapter ?? 0;
      const currentVolume = current?.status?.volume ?? 0;
      const same =
        current?.list_id === target.list_id &&
        currentChapter === values.chapter &&
        currentVolume === values.volume;

      if (!same) {
        const payload: ListsSeriesModelUpdate = {
          list_id: target.list_id,
          series: { id: seriesId },
          status: { chapter: values.chapter, volume: values.volume },
        };
        if (current) await this.api.updateListSeries([payload]);
        else await this.api.addListSeries([payload]);
      }
    }

    if (values.score !== null && values.score !== (rating?.rating ?? 0)) {
      if (values.score === 0) await this.api.deleteUserRating(seriesId);
      else await this.api.setUserRating(seriesId, values.score);
    }
  }

  // ============================= Library Sync ===============================

  async pullLibrarySync(
    request: LibrarySyncPullRequest
  ): Promise<LibrarySyncPullResult> {
    return this.sync.pull(request);
  }

  async pushLibrarySync(
    request: LibrarySyncPushRequest
  ): Promise<LibrarySyncPushResult> {
    return this.sync.push(request);
  }
}
