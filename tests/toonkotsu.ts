import axios from "axios";
import emulate from "@suwatte/toolchain/emulator";
import { ContentRating, ContentType } from "@suwatte/toolchain";
import Toonkotsu from "../src/sources/toonkotsu";
import { nextPageUrl, redirectCookies } from "../src/sources/toonkotsu/image";
import {
  coverUrl,
  parseDeepLinkId as parseToonkotsuLink,
  parseRatingId,
  toChapterPages,
  toChapters as toToonkotsuChapters,
  toContent as toToonkotsuContent,
  toItems,
} from "../src/sources/toonkotsu/parsers";
import { catalogueParams, toQueryParams } from "../src/sources/toonkotsu/search";
import { runWhenDirect } from "./support";

export async function testToonkotsu(): Promise<void> {
  console.log("\n==================================================");
  console.log("Testing Toonkotsu...");
  console.log("==================================================");

  console.log("\n1. Testing new-style title links and covers...");
  if (
    parseToonkotsuLink("https://toonkotsu.com/manga/wq9cz10r0") !== "wq9cz10r0" ||
    parseToonkotsuLink("https://toonkotsu.com/manga/wq9cz10r0-dandadan") !== "wq9cz10r0" ||
    parseToonkotsuLink("https://toonkotsu.com/title/wq9cz10r0") !== null ||
    parseToonkotsuLink("https://toonkotsu.com/manga/12345") !== null
  ) {
    throw new Error("Expected new Toonkotsu manga links to resolve to their id");
  }
  const fixtureCover = { id: "wq9cz10r0", cover: "abc123.jpg" };
  if (
    coverUrl(fixtureCover, 256) !== "https://toonkotsu.com/api/cover/wq9cz10r0/abc123.jpg?s=256" ||
    coverUrl({ id: "wq9cz10r0" }, 512) !== "https://toonkotsu.com/logo-base.png"
  ) {
    throw new Error("Expected resized cover URLs from the new API");
  }

  console.log("\n2. Testing parsers with new-shape fixture data...");
  const series = {
    id: "wq9cz10r0",
    title: "Tom &amp; Jerry",
    altTitle: "Tom e Jerry",
    native: "トムとジェリー",
    cover: "abc123.jpg",
    status: "completed",
    year: 2024,
    rating: 8.7,
    follows: 1234,
    authors: ["Someone"],
    artists: ["Someone Else"],
    originalLanguage: "ko",
    demographic: "seinen",
    chapters: 12,
    publisher: "Example",
    tagNames: ["Action", "Ecchi", "Time Travel"],
    suggestive: true,
  };
  const tags = [
    { id: "action", name: "Action", group: "genre" },
    { id: "ecchi", name: "Ecchi", group: "genre" },
    { id: "time-travel", name: "Time Travel", group: "theme" },
  ];
  if (parseRatingId(series) !== "suggestive") throw new Error("Expected a suggestive rating");

  const items = toItems([series]);
  if (
    items.length !== 1 ||
    items[0].title !== "Tom & Jerry" ||
    items[0].coverImage !== "https://toonkotsu.com/api/cover/wq9cz10r0/abc123.jpg?s=256" ||
    items[0].webUrl !== "https://toonkotsu.com/manga/wq9cz10r0"
  ) {
    throw new Error("Expected parsed Toonkotsu catalogue items");
  }
  const parsedContent = toToonkotsuContent(series, tags, "A short summary.");
  if (
    parsedContent.title !== "Tom & Jerry" ||
    parsedContent.rating !== ContentRating.SUGGESTIVE ||
    parsedContent.contentType !== ContentType.MANHWA ||
    parsedContent.summary !== "A short summary." ||
    parsedContent.coverImage !== "https://toonkotsu.com/api/cover/wq9cz10r0/abc123.jpg?s=512" ||
    parsedContent.webUrl !== "https://toonkotsu.com/manga/wq9cz10r0" ||
    parsedContent.genres?.map((tag) => tag.id).join() !== "Action,Ecchi" ||
    parsedContent.properties?.map((section) => section.id).join() !== "theme"
  ) {
    throw new Error("Expected parsed Toonkotsu content details");
  }

  const chapters = toToonkotsuChapters({
    chapters: [
      { id: "wq9cz10r0~x~abc3~ch0011", number: "11", pages: 20 },
      {
        id: "wq9cz10r0~x~abc1~ch0012",
        number: "12",
        title: "The Return",
        volume: 1,
        pages: 19,
        date: "2026-12-07T00:00:00Z",
        groups: ["Group A", "Group B"],
        also: ["wq9cz10r0~x~abc2~ch0012"],
      },
    ],
  });
  if (
    chapters.length !== 2 ||
    chapters[0].id !== "wq9cz10r0~x~abc1~ch0012" ||
    chapters[0].number !== 12 ||
    chapters[0].providers?.map((provider) => provider.name).join() !== "Group A,Group B" ||
    chapters[0].webUrl !== "https://toonkotsu.com/read/wq9cz10r0~x~abc1~ch0012" ||
    chapters[0].volume !== 1
  ) {
    throw new Error("Expected new-shape chapters with numbered image paths");
  }

  console.log("\n3. Testing plain reader page URLs...");
  const pages = toChapterPages("wq9cz10r0~x~abc1~ch0012", 3);
  if (
    pages.length !== 3 ||
    pages[0].url !==
      "https://img.toonkotsu.com/api/page/wq9cz10r0~x~abc1~ch0012/data/0?r=1" ||
    pages[2].url !==
      "https://img.toonkotsu.com/api/page/wq9cz10r0~x~abc1~ch0012/data/2?r=1" ||
    pages[0].context !== undefined
  ) {
    throw new Error("Expected unencrypted per-page image URLs");
  }

  console.log("\n4. Testing reader retry helpers...");
  const pageUrl = "https://toonkotsu.com/api/page/ch1/data/0?r=1";
  if (
    nextPageUrl(pageUrl) !== "https://toonkotsu.com/api/page/ch1/data/0?r=2" ||
    nextPageUrl("https://toonkotsu.com/api/page/ch1/data/0") !==
      "https://toonkotsu.com/api/page/ch1/data/0?r=2" ||
    redirectCookies("tk_rs=abc123; Path=/api/page; HttpOnly")[0]?.name !== "tk_rs"
  ) {
    throw new Error("Expected page retries to advance r and forward the session cookie");
  }

  console.log("\n5. Testing new catalogue parameters...");
  const query = toQueryParams(
    catalogueParams(
      { contentRatings: ["safe", "suggestive"], types: ["ja"], hiddenTags: ["violence"], hiddenFeeds: [] },
      ["safe", "suggestive"],
      ["gore"]
    )
  );
  if (
    query.rating !== "safe,suggestive" ||
    query.origin !== "ja" ||
    query.without !== "violence,gore" ||
    Object.values(query).some((value) => value === false || value === "")
  ) {
    throw new Error("Expected the new rating/origin/without browse parameters");
  }

  console.log("\n6. Testing reader redirect and server-error recovery...");
  const recovery = emulate(Toonkotsu) as any;
  const retries: string[] = [];
  recovery.pageFetch = {
    get: async (url: string, config: any) => {
      retries.push(`${url} ${JSON.stringify(config.cookies)}`);
      return {
        status: 200,
        ok: true,
        headers: { get: () => "image/svg+xml" },
        bytes: async () => new Uint8Array(),
        rebuild: () => ({ ok: true }),
      };
    },
  };
  const redirected = {
    request: { url: "https://img.toonkotsu.com/api/page/ch1/data/0?r=1" },
    status: 302,
    headers: {
      get: (name: string) =>
        name === "location"
          ? "https://i.cloudsstrservices.top/p/image"
          : name === "set-cookie"
            ? "tk_rs=abc123; Path=/api/page; HttpOnly"
            : null,
    },
  };
  await recovery.handlePageResponse(redirected);
  if (!retries[0]?.startsWith("https://img.toonkotsu.com/api/page/ch1/data/0?r=2")) {
    throw new Error("Expected page retries to run on the image host with its cookie");
  }

  let apiAttempts = 0;
  recovery.api = {
    get: async () => {
      apiAttempts++;
      if (apiAttempts < 3) throw { response: { status: 502 } };
      return { json: async () => ({ items: [] }) };
    },
  };
  await recovery.getJson("/api/titles", { ids: "wak1j3r6g" });
  if (apiAttempts !== 3) throw new Error("Expected 502 responses to be retried");

  console.log("\n7. Testing ranking feed pagination...");
  const ranked = Array.from({ length: 60 }, (_, i) => ({
    id: `w${String(i).padStart(8, "0")}`,
    title: `Ranked ${i}`,
  }));
  const paged = emulate(Toonkotsu) as any;
  const requests: string[] = [];
  paged.api = {
    get: async (path: string, config: any) => {
      requests.push(`${path} ${JSON.stringify(config.params)}`);
      if (path === "/api/home/popular") {
        return {
          json: async () => ({ items: ranked, total: ranked.length, page: 0, pages: 1 }),
        };
      }
      if (path === "/api/top") {
        const apiPage = Number(config.params.page);
        const topItems = Array.from({ length: 100 }, (_, i) => ({
          id: `w${String(i).padStart(8, "0")}`,
          title: `Top ${i}`,
        }));
        return {
          json: async () => ({
            items: topItems.slice(apiPage * 50, apiPage * 50 + 50),
            page: apiPage,
            pages: 2,
          }),
        };
      }
      if (path === "/api/browse") {
        const apiPage = Number(config.params.page);
        const browseItems = Array.from({ length: 36 }, (_, i) => {
          const index = apiPage * 36 + i;
          return {
            // The first browse card repeats a ranked title; it must be skipped.
            id: index === 0 ? "w00000000" : `w9${String(index).padStart(7, "0")}`,
            title: `Browse ${index}`,
          };
        });
        return {
          json: async () => ({ items: browseItems, total: 72, page: apiPage, pages: 2 }),
        };
      }
      return { json: async () => ({ items: [] }) };
    },
  };
  const today = await paged.getItemList({ key: "popular-today" }, 1);
  if (
    today.items.length !== 36 ||
    today.isLastPage !== false ||
    today.items[0]?.title !== "Ranked 0"
  ) {
    throw new Error("Expected the first Popular Today page to be a 36-item page");
  }
  const todayMore = await paged.getItemList({ key: "popular-today" }, 2);
  if (
    todayMore.items.length !== 36 ||
    todayMore.isLastPage !== false ||
    !todayMore.items.some((item) => item.title.startsWith("Browse "))
  ) {
    throw new Error("Expected Popular Today to keep loading from the browse catalog");
  }
  if (!requests.some((request) => request.includes('"period":"day"'))) {
    throw new Error("Expected Popular Today to request the day period");
  }
  const top = await paged.getItemList({ key: "top-rated" }, 1);
  const topMore = await paged.getItemList({ key: "top-rated" }, 3);
  const topLast = await paged.getItemList({ key: "top-rated" }, 5);
  if (
    top.items.length !== 36 ||
    top.isLastPage !== false ||
    topMore.items.length !== 36 ||
    topMore.isLastPage !== false ||
    !topMore.items.some((item) => item.title.startsWith("Browse ")) ||
    topLast.items.length !== 27 ||
    topLast.isLastPage !== true
  ) {
    throw new Error("Expected Top Rated to continue into the browse catalog without ending early");
  }
  const shownIds = [...top.items, ...topMore.items, ...topLast.items].map((item) => item.id);
  if (new Set(shownIds).size !== shownIds.length) {
    throw new Error("Expected ranked and browse titles not to repeat across pages");
  }
  if (!requests.some((request) => request.includes('"sort":"follows"'))) {
    throw new Error("Expected popular feeds to continue with a follows-sorted browse catalog");
  }

  console.log("\n8. Testing Cloudflare handling is not duplicated...");
  // HttpClient already turns a challenged response into a CloudflareError using
  // the client's cloudflareResolutionURL. A manual response interceptor that
  // throws on the cf-mitigated header alone would surface the verification
  // prompt again on top of the framework's check, including for successful
  // responses and every image-page retry.
  const cf = emulate(Toonkotsu) as any;
  const challenged = {
    request: { url: "https://toonkotsu.com/api/tags" },
    headers: { get: (name: string) => (name.toLowerCase() === "cf-mitigated" ? "challenge" : null) },
  };
  for (const client of [cf.client, cf.pageFetch, cf.api]) {
    for (const interceptor of (client as any).responseInterceptors ?? []) {
      try {
        await interceptor(challenged);
      } catch (error) {
        if (error instanceof CloudflareError) {
          throw new Error("Expected Cloudflare detection to come only from HttpClient");
        }
      }
    }
  }

  console.log("\n9. Testing challenged images do not reload the verification webview...");
  const originalAdapter = (axios as any).defaults.adapter;
  let seenUA = "";
  (axios as any).defaults.adapter = async (config: any) => {
    seenUA = config.headers["User-Agent"] ?? config.headers["user-agent"] ?? "";
    return {
      data: Buffer.from("Just a moment... cloudflare"),
      status: 403,
      statusText: "Forbidden",
      headers: { "cf-mitigated": "challenge" },
      config,
      request: { res: { responseUrl: config.url } },
    };
  };
  const keepAlive = setInterval(() => {}, 1000);
  try {
    const cfSource = emulate(Toonkotsu) as any;
    let imageError: unknown;
    try {
      await cfSource.client.get("https://img.toonkotsu.com/api/page/x/data/0?r=1");
    } catch (error) {
      imageError = error;
    }
    if (imageError) {
      throw new Error("Expected a challenged image request not to raise CloudflareError");
    }

    let apiError: unknown;
    try {
      await cfSource.api.get("/api/tags");
    } catch (error) {
      apiError = error;
    }
    if (!(apiError instanceof CloudflareError)) {
      throw new Error("Expected the API client to raise a single CloudflareError");
    }
    if (!seenUA.includes("iPhone")) {
      throw new Error("Expected the webview User-Agent so one Cloudflare solve covers all requests");
    }
  } finally {
    (axios as any).defaults.adapter = originalAdapter;
    clearInterval(keepAlive);
  }

  console.log("\n10. Testing a challenged content load makes only one API request...");
  const single = emulate(Toonkotsu) as any;
  let apiCalls = 0;
  single.api = {
    get: async () => {
      apiCalls++;
      throw new CloudflareError("https://toonkotsu.com/");
    },
  };
  try {
    await single.getContent("wq9cz10r0");
    throw new Error("Expected the challenged content load to fail");
  } catch (error) {
    if (!(error instanceof CloudflareError)) throw error;
  }
  if (apiCalls !== 1) {
    throw new Error(`Expected one challenged API request, got ${apiCalls}`);
  }

  console.log("\n11. Testing live catalogue access...");
  const toonkotsu = emulate(Toonkotsu);
  try {
    const home = await toonkotsu.getHomePage();
    const latest = await toonkotsu.getItemList({ key: home.feeds[0].id }, 1);
    console.log(`First feed (${home.feeds[0].title}):`, latest.items.length, "items");

    const content = await toonkotsu.getContent("wq9cz10r0");
    const liveChapters = await toonkotsu.getChapters("wq9cz10r0");
    const livePages = await toonkotsu.getChapterPages("wq9cz10r0", liveChapters[0].id);
    console.log("Live content:", {
      title: content.title,
      chapters: liveChapters.length,
      pages: livePages.length,
      firstPage: livePages[0]?.url,
    });
    if (!liveChapters.length || !livePages.length) throw new Error("Expected live chapters and pages");
  } catch (error) {
    if (error instanceof CloudflareError) {
      console.log("Skipping live Toonkotsu tests (Cloudflare challenge):", error.resolutionURL);
      return;
    }
    throw error;
  }
}

runWhenDirect(import.meta.url, testToonkotsu);
