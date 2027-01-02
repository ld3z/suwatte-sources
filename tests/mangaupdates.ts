import { SourceError, TrackStatus } from "@suwatte/toolchain";
import { validateDelegateMethodResult } from "@suwatte/toolchain/validate";
import type { HttpClient } from "@suwatte/toolchain";
import emulate, { setupTestGlobals } from "@suwatte/toolchain/emulator";

import MangaUpdates from "../src/sources/mangaupdates";
import { FORM_CHAPTER, FORM_LOGOUT, FORM_PASSWORD, FORM_SCORE, FORM_STATUS, FORM_USERNAME, FORM_VOLUME } from "../src/sources/mangaupdates/constants";
import { runWhenDirect } from "./support";

type FakeSeries = {
  series_id: number;
  title: string;
  url: string;
  type: string;
  description?: string;
  image?: { url: { original: string; thumb: string } };
  bayesian_rating?: number;
  genres?: { genre: string }[];
  associated?: { title: string }[];
};

type Membership = {
  list_id: number;
  status?: { chapter?: number; volume?: number };
  time_added?: { as_rfc3339: string; timestamp: number };
};

/** In-memory stand-in for the MangaUpdates v1 API covering the tracker flows. */
class FakeMangaUpdatesServer {
  token = "session-abc";
  userId = 4242;
  lists = [
    { list_id: 1, title: "Reading List", type: "read", custom: false },
    { list_id: 2, title: "Wish List", type: "wish", custom: false },
    { list_id: 3, title: "Completed Series", type: "complete", custom: false },
    { list_id: 4, title: "On Hold", type: "hold", custom: false },
    { list_id: 5, title: "Dropped Series", type: "unfinished", custom: false },
    { list_id: 99, title: "Favorites", type: null, custom: true },
  ];
  series = new Map<number, FakeSeries>([
    [
      100,
      {
        series_id: 100,
        title: "Berserk",
        url: "https://www.mangaupdates.com/series/njeqwry/berserk",
        type: "Manga",
        description: "Guts",
        image: { url: { original: "https://cdn.mangaupdates.com/image/a.jpg", thumb: "https://cdn.mangaupdates.com/image/t.jpg" } },
        bayesian_rating: 8.98,
        genres: [{ genre: "Action" }, { genre: "Adventure" }],
        associated: [{ title: "Berserk Deluxe" }],
      },
    ],
    [200, { series_id: 200, title: "Chainsaw Man", url: "https://www.mangaupdates.com/series/chainsaw-man", type: "Manga" }],
    [300, { series_id: 300, title: "Frieren", url: "https://www.mangaupdates.com/series/frieren", type: "Manga" }],
  ]);
  memberships = new Map<number, Membership>();
  ratings = new Map<number, number>();
  calls: string[] = [];

  private auth(request: any): void {
    if (request.headers?.Authorization !== `Bearer ${this.token}`) {
      throw httpError(401, { status: "exception", reason: "This action requires a user account" });
    }
  }

  private bodyOf(request: any): any {
    return typeof request.body === "string" ? JSON.parse(request.body) : request.body;
  }

  async request(input: any): Promise<any> {
    const method = String(input.method ?? "GET").toUpperCase();
    const path = String(input.url);
    this.calls.push(`${method} ${path}`);

    const response = (status: number, body: unknown) => ({
      status,
      ok: status >= 200 && status < 300,
      headers: { get: () => null },
      request: input,
      text: async () => (body === undefined ? "" : JSON.stringify(body)),
      json: async () => body,
    });

    if (method === "PUT" && path === "/account/login") {
      const body = this.bodyOf(input);
      return response(200, { status: "success", context: { session_token: this.token } });
    }

    if (path === "/account/profile") {
      this.auth(input);
      return response(200, { user_id: this.userId, username: "reader" });
    }

    if (method === "GET" && path === "/lists") {
      this.auth(input);
      return response(200, this.lists);
    }

    const listSearch = path.match(/^\/lists\/(\d+)\/search$/);
    if (method === "POST" && listSearch) {
      this.auth(input);
      const listId = Number(listSearch[1]);
      const body = this.bodyOf(input) ?? {};
      const hits = [...this.memberships.entries()]
        .filter(([, membership]) => membership.list_id === listId)
        .map(([id, membership]) => ({
          record: { series: { id, title: this.series.get(id)?.title ?? `Series ${id}` }, ...membership },
          metadata: { series: this.series.get(id) },
        }));
      const perpage = body.perpage ?? hits.length;
      const page = body.page ?? 1;
      const slice = hits.slice((page - 1) * perpage, page * perpage);
      return response(200, { total_hits: hits.length, page, per_page: perpage, results: slice });
    }

    const listSeries = path.match(/^\/lists\/series\/(\d+)$/);
    if (method === "GET" && listSeries) {
      this.auth(input);
      const id = Number(listSeries[1]);
      const membership = this.memberships.get(id);
      if (!membership) throw httpError(404, { status: "exception", reason: "Not found" });
      return response(200, { series: { id }, ...membership });
    }

    if (method === "POST" && path === "/lists/series") {
      this.auth(input);
      for (const entry of this.bodyOf(input) as any[]) {
        this.memberships.set(entry.series.id, {
          list_id: entry.list_id,
          status: { chapter: entry.status?.chapter ?? 0, volume: entry.status?.volume ?? 0 },
          time_added: { timestamp: 1700000000, as_rfc3339: "2023-11-14T22:13:20Z" },
        });
      }
      return response(200, { status: "success" });
    }

    if (method === "POST" && path === "/lists/series/update") {
      this.auth(input);
      const updates = [];
      for (const entry of this.bodyOf(input) as any[]) {
        const current = this.memberships.get(entry.series.id);
        if (!current) throw httpError(404, { status: "exception", reason: "Not found" });
        current.list_id = entry.list_id;
        current.status = {
          chapter: entry.status?.chapter ?? current.status?.chapter ?? 0,
          volume: entry.status?.volume ?? current.status?.volume ?? 0,
        };
        updates.push({ series: { id: entry.series.id } });
      }
      return response(200, { status: "success", context: { updates } });
    }

    if (method === "POST" && path === "/lists/series/delete") {
      this.auth(input);
      for (const id of this.bodyOf(input) as number[]) this.memberships.delete(id);
      return response(200, { status: "success" });
    }

    if (method === "POST" && path === "/series/search") {
      const body = this.bodyOf(input) ?? {};
      const q = String(body.search ?? "").toLowerCase();
      const results = [...this.series.values()]
        .filter((s) => s.title.toLowerCase().includes(q))
        .map((record) => ({ record }));
      return response(200, { total_hits: results.length, page: body.page ?? 1, per_page: body.perpage ?? results.length, results });
    }

    const seriesGet = path.match(/^\/series\/(\d+)$/);
    if (method === "GET" && seriesGet) {
      const series = this.series.get(Number(seriesGet[1]));
      if (!series) throw httpError(404, { status: "exception", reason: "Not found" });
      return response(200, series);
    }

    const ratingPath = path.match(/^\/series\/(\d+)\/rating$/);
    if (ratingPath) {
      this.auth(input);
      const id = Number(ratingPath[1]);
      if (method === "GET") {
        const rating = this.ratings.get(id);
        if (rating === undefined) throw httpError(404, { status: "exception", reason: "Not found" });
        return response(200, { rating });
      }
      if (method === "PUT") {
        this.ratings.set(id, this.bodyOf(input).rating);
        return response(200, { status: "success" });
      }
      if (method === "DELETE") {
        this.ratings.delete(id);
        return response(200, { status: "success" });
      }
    }

    throw httpError(404, { status: "exception", reason: `Unexpected request ${method} ${path}` });
  }
}

function httpError(status: number, body: unknown): Error {
  return Object.assign(new Error(`HTTP ${status}`), {
    response: { status, headers: { get: () => null } },
    ...body,
  });
}

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

export async function testMangaUpdates(): Promise<void> {
  console.log("\n==================================================");
  console.log("Testing MangaUpdates tracker...");
  console.log("==================================================");

  setupTestGlobals();
  const server = new FakeMangaUpdatesServer();
  const client = {
    request: (input: any) => server.request(input),
    get: (url: string, config?: any) => server.request({ ...config, url, method: "GET" }),
    post: (url: string, body?: any, config?: any) => server.request({ ...config, url, body, method: "POST" }),
    put: (url: string, body?: any, config?: any) => server.request({ ...config, url, body, method: "PUT" }),
    patch: (url: string, body?: any, config?: any) => server.request({ ...config, url, body, method: "PATCH" }),
    delete: (url: string, config?: any) => server.request({ ...config, url, method: "DELETE" }),
  } as unknown as HttpClient;
  const source = new MangaUpdates(client);

  validateDelegateMethodResult("getConfiguration", source.getConfiguration(), "test");
  const config = source.getConfiguration();
  check(config.endpoint?.includes("mangaupdates"), "Expected mangaupdates endpoint");
  check(config.librarySync?.pullScopes.includes("library"), "Expected library sync pull");
  check(!config.librarySync?.writes.includes("create"), "Create must not be advertised without private creation");

  console.log("1. Sign-in flow & setup state...");
  check((await source.getSetupState()).ready === false, "Expected setup incomplete before login");
  const settings = await source.getSettingsPage();
  validateDelegateMethodResult("getSettingsPage", settings, "test");
  const settingsViews = settings.sections[0].views as any[];
  check(settingsViews.some((v) => v.textfield?.props?.id === FORM_USERNAME), "Expected username field");
  check(settingsViews.some((v) => v.textfield?.props?.id === FORM_PASSWORD), "Expected password field");
  await source.onFormSubmitted("settings", {
    [FORM_USERNAME]: "reader",
    [FORM_PASSWORD]: "secret",
  });
  check((await source.getSetupState()).ready === true, "Expected setup ready after login");
  check(server.calls.includes("PUT /account/login"), "Expected login request");
  const signedInSettings = await source.getSettingsPage();
  validateDelegateMethodResult("getSettingsPage", signedInSettings, "test");
  check((signedInSettings.sections[0].views as any[]).some((v) => v.button?.props?.id === FORM_LOGOUT), "Expected log-out button when signed in");

  console.log("2. Library sync pull (account, library, ids)...");
  const account = await source.pullLibrarySync({ scope: "account" });
  validateDelegateMethodResult("pullLibrarySync", account, "test");
  check(account.scope === "account" && account.libraryIdentity === "mu:4242", "Expected stable account identity");

  server.memberships.set(100, {
    list_id: 1,
    status: { chapter: 12, volume: 2 },
    time_added: { timestamp: 1700000000, as_rfc3339: "2023-11-14T22:13:20Z" },
  });
  server.memberships.set(200, { list_id: 2, status: { chapter: 0, volume: 0 } });
  server.memberships.set(300, { list_id: 99, status: { chapter: 5 } });

  const library = await source.pullLibrarySync({ scope: "library" });
  validateDelegateMethodResult("pullLibrarySync", library, "test");
  check(library.scope === "library" && library.complete, "Expected complete library");
  check(library.entries.length === 3, `Expected 3 library entries, got ${library.entries.length}`);
  const berserk = library.entries.find((e) => e.item.id === "100");
  check(berserk?.status?.value === TrackStatus.READING, "Expected Berserk on Reading List");
  check(berserk?.chapter === 12, "Expected chapter 12");
  check(typeof berserk?.status?.evidence === "string", "Expected status evidence");

  const ids = await source.pullLibrarySync({ scope: "ids", ids: ["100", "999"] });
  validateDelegateMethodResult("pullLibrarySync", ids, "test");
  check(ids.scope === "ids" && ids.results.length === 2, "Expected 2 lookup results");
  check(ids.results[0].state === "present", "Expected 100 present");
  check(ids.results[1].state === "unresolved", "Expected 999 unresolved");

  const absent = await source.pullLibrarySync({ scope: "ids", ids: ["300"] });
  check(absent.scope === "ids" && absent.results[0].state === "present", "Custom list entry should be present");
  server.memberships.delete(200);
  const nowAbsent = await source.pullLibrarySync({ scope: "ids", ids: ["200"] });
  check(nowAbsent.scope === "ids" && nowAbsent.results[0].state === "absent", "Expected absent catalog title");

  console.log("3. Progress read & progress events...");
  const progress = await source.getContentProgress("100");
  validateDelegateMethodResult("getContentProgress", progress, "test");
  check(progress?.progress === 12 && progress?.status === TrackStatus.READING, "Expected progress from list");
  check(await source.getContentProgress("200") === null, "Expected null for untracked series");

  await source.onChaptersMarked("100", [10, 15], true);
  check(server.memberships.get(100)?.status?.chapter === 15, "Expected chapter advanced to 15");
  await source.onChaptersMarked("100", [3], true);
  check(server.memberships.get(100)?.status?.chapter === 15, "Progress must not move backwards");
  await source.onChaptersMarked("100", [4], false);
  check(server.memberships.get(100)?.status?.chapter === 15, "Unread must not alter MangaUpdates");
  await source.onChaptersMarked("200", [7], true);
  check(server.memberships.get(200)?.list_id === 1, "Expected new reading list entry for chapter event");
  check((await source.getContentProgress("100"))?.lastReadDate instanceof Date, "Expected local last read date");

  console.log("4. Tracker form...");
  const form = await source.getTrackEntryPage("100");
  validateDelegateMethodResult("getTrackEntryPage", form, "test");
  const views = form.sections[0].views as any[];
  check(views.some((v) => v.picker?.props?.id === FORM_STATUS && v.picker.props.currentValue === "read"), "Expected status picker");
  check(views.some((v) => v.stepper?.props?.id === FORM_CHAPTER && v.stepper.props.currentValue === 15), "Expected chapter stepper");
  server.ratings.set(100, 9);
  const ratedForm = await source.getTrackEntryPage("100");
  check((ratedForm.sections[0].views as any[]).some((v) => v.stepper?.props?.id === FORM_SCORE && v.stepper.props.currentValue === 9), "Expected rating stepper");

  const isWrite = (call: string) =>
    /^(POST|PUT|DELETE) \/(lists\/series|series\/\d+\/rating)/.test(call);
  const writesBefore = server.calls.filter(isWrite).length;
  await source.onFormSubmitted("100", {
    [FORM_STATUS]: "complete",
    [FORM_CHAPTER]: 40,
    [FORM_VOLUME]: 10,
    [FORM_SCORE]: 10,
  });
  check(server.memberships.get(100)?.list_id === 3, "Expected move to Completed Series");
  check(server.memberships.get(100)?.status?.chapter === 40, "Expected chapter 40");
  check(server.ratings.get(100) === 10, "Expected rating 10");
  const writes = server.calls.filter(isWrite).length - writesBefore;
  check(writes === 2, `Expected 2 writes (list + rating), got ${writes}`);

  await source.onFormSubmitted("100", {
    [FORM_STATUS]: "none",
    [FORM_CHAPTER]: 0,
    [FORM_VOLUME]: 0,
    [FORM_SCORE]: 0,
  });
  check(!server.memberships.has(100), "Expected list entry removed");
  check(!server.ratings.has(100), "Expected rating removed");

  console.log("5. Library sync push (status, progress, evidence, create)...");
  server.memberships.set(100, { list_id: 1, status: { chapter: 20, volume: 2 } });
  const before = await source.pullLibrarySync({ scope: "library" });
  check(before.scope === "library", "Expected library scope");
  const observed = before.entries.find((e) => e.item.id === "100")!;

  const pushed = await source.pushLibrarySync({
    expectedLibraryIdentity: "mu:4242",
    changes: [
      {
        kind: "create",
        canonicalID: "999",
        status: TrackStatus.READING,
        initialChapter: 1,
      },
      {
        kind: "update",
        canonicalID: "100",
        status: { value: TrackStatus.COMPLETED, ifObserved: observed.status!.evidence! },
        progress: { atLeast: 25, observedChapter: 20 },
      },
      {
        kind: "update",
        canonicalID: "200",
        status: { value: TrackStatus.PLANNING, ifObserved: "mu-list:999" },
      },
      { kind: "update", canonicalID: "888" },
    ],
  });
  validateDelegateMethodResult("pushLibrarySync", pushed, "test");
  check(pushed.outcomes.length === 4, "Expected one outcome per change");
  check(pushed.outcomes[0].result === "unsupported", "Expected create unsupported");
  const firstUpdate = pushed.outcomes[1];
  check(firstUpdate.kind === "update" && firstUpdate.result === "fields", "Expected fields outcome");
  check(firstUpdate.status?.result === "applied" && firstUpdate.status.value?.value === TrackStatus.COMPLETED, "Expected status applied");
  check(firstUpdate.progress?.result === "applied" && firstUpdate.progress.value === 25, "Expected progress applied");
  check(server.memberships.get(100)?.list_id === 3 && server.memberships.get(100)?.status?.chapter === 25, "Expected both fields persisted");
  const conflict = pushed.outcomes[2];
  check(conflict.kind === "update" && conflict.result === "fields" && conflict.status?.result === "conflict", "Expected status conflict");
  check(pushed.outcomes[3].result === "missing", "Expected missing entry result");

  console.log("6. Catalog search, content & deep links...");
  validateDelegateMethodResult("getSortOptions", await source.getSortOptions(), "test");
  validateDelegateMethodResult("getSearchFilters", await source.getSearchFilters(), "test");
  const search = await source.getSearchResults({ query: "berserk" }, 1);
  validateDelegateMethodResult("getSearchResults", search, "test");
  check(search.items[0]?.id === "100", "Expected Berserk as top hit");
  const content = await source.getContent("100");
  validateDelegateMethodResult("getContent", content, "test");
  check(content.endpoints?.mangaupdates === "100" && content.coverImage.includes("cdn.mangaupdates.com"), "Expected content with cover and endpoint");
  const destination = await source.handleURL("https://www.mangaupdates.com/series/njeqwry/berserk");
  check(destination && "content" in destination && destination.content?.props === "100", "Expected content destination from slug URL");

  console.log("7. Logout & auth errors...");
  const logoutAction = await source.onFormAction("settings", FORM_LOGOUT, {});
  validateDelegateMethodResult("onFormAction", logoutAction, "test");
  check(logoutAction?.reload === true, "Expected settings reload after logout");
  check((await source.getSetupState()).ready === false, "Expected setup incomplete after logout");
  let authRequired = false;
  try {
    await source.pullLibrarySync({ scope: "account" });
  } catch (error) {
    authRequired = error instanceof SourceError && error.kind === "authRequired";
  }
  check(authRequired, "Expected authRequired SourceError when signed out");

  console.log("8. Live public catalog (search, content, feeds, deep link)...");
  const live = emulate(MangaUpdates, { resetStores: true });
  const liveSearch = await live.getSearchResults({ query: "berserk" }, 1);
  validateDelegateMethodResult("getSearchResults", liveSearch, "test");
  check(liveSearch.items.length > 0 && liveSearch.items[0].id.length > 0, "Expected live search hits");
  const liveContent = await live.getContent(liveSearch.items[0].id);
  validateDelegateMethodResult("getContent", liveContent, "test");
  check(liveContent.endpoints?.mangaupdates === liveSearch.items[0].id, "Expected canonical endpoint on content");
  const liveHome = await live.getHomePage();
  validateDelegateMethodResult("getHomePage", liveHome, "test");
  const liveFeed = await live.getItemList({ key: liveHome.feeds[0].id }, 1);
  validateDelegateMethodResult("getItemList", liveFeed, "test");
  check(liveFeed.items.length > 0, "Expected live popular feed items");
  const liveDestination = await live.handleURL("https://www.mangaupdates.com/series/njeqwry/berserk");
  check(liveDestination !== null, "Expected live deep-link resolution");

  console.log("All MangaUpdates tracker tests passed.");
}

runWhenDirect(import.meta.url, testMangaUpdates);
