import emulate from "@suwatte/toolchain/emulator";
import Atsumaru from "../src/sources/atsumaru";
import { VERIFY_USER_AGENT } from "../src/shared/cloudflare";
import { appHeaders, IMAGE_USER_AGENT } from "../src/sources/atsumaru/fingerprint";
import { pageShapeContext, prefersStrip } from "../src/sources/atsumaru/parsers";
import { buildSearchPath as buildAtsumaruSearchPath } from "../src/sources/atsumaru/search";
import { Preferences as AtsumaruPreferences } from "../src/sources/atsumaru/settings";
import { isApiRequest } from "../src/sources/atsumaru/utils";
import { runWhenDirect } from "./support";

export async function testAtsumaru(): Promise<void> {
  console.log("==================================================");
  console.log("Testing Atsumaru (Comics / Main Runner)...");
  console.log("==================================================");
  const comicSource = emulate(Atsumaru);

  console.log("\n0. Checking browser-style request headers & URL classification...");
  const headers = appHeaders();
  const ua = headers["User-Agent"];
  if (ua !== VERIFY_USER_AGENT || IMAGE_USER_AGENT !== VERIFY_USER_AGENT) {
    throw new Error("Expected the verification webview user agent for API and image requests");
  }
  if (headers["Sec-CH-UA"] || headers["Sec-Fetch-Site"] || headers["Content-Type"]) {
    throw new Error("API requests should only set the browser user agent");
  }
  if (comicSource.client.config.cloudflareResolutionURL !== "https://atsu.moe/") {
    throw new Error("Expected the site home URL as the Cloudflare resolution URL");
  }
  if (
    !isApiRequest("https://atsu.moe/api/manga/info?mangaId=n86El") ||
    !isApiRequest("/api/home2/popular?offset=0") ||
    !isApiRequest("https://atsu.moe/collections/manga/documents/search?q=*") ||
    !isApiRequest("/collections/manga/documents/search?q=*") ||
    isApiRequest("https://cdn.atsu.moe/static/pages/abc/01.avif") ||
    isApiRequest("https://atsu.moe/static/posters/abc.avif")
  ) {
    throw new Error("Unexpected isApiRequest URL classification");
  }

  const config = comicSource.getConfiguration();
  if (!config.useClientForImageRequests) {
    throw new Error("Atsumaru images must be fetched through the source client");
  }
  if (config.imageReferer !== "https://atsu.moe/") {
    throw new Error("Expected the Atsumaru referer for image requests");
  }

  console.log("\n0b. Checking strip-mode & page-shape helpers...");
  if (prefersStrip(null) !== undefined) {
    throw new Error("Expected null MangaInfo to yield undefined reading mode preference");
  }
  if (
    prefersStrip({
      id: "m1",
      type: "Manga",
      forceStrip: false,
      stripOverrides: { scanA: true, scanB: false },
      chapters: [
        { id: "c1", number: 1, scanId: "scanB" },
        { id: "c2", number: 2, scanId: "scanA" },
        { id: "c3", number: Number.NaN, scanId: "scanB" },
      ],
    }) !== true
  ) {
    throw new Error("Expected newest chapter scanlator stripOverride to win");
  }
  if (prefersStrip({ id: "m2", type: "Manga", forceStrip: true }) !== true) {
    throw new Error("Expected forceStrip to override Manga content type");
  }
  if (prefersStrip({ id: "m3", type: "Manga", forceStrip: false }) !== false) {
    throw new Error("Expected Manga without forceStrip/override to stay paged");
  }
  if (prefersStrip({ id: "m4", type: "Manwha" }) !== true) {
    throw new Error("Expected non-Manga types to prefer strip mode");
  }
  const spreadShape = pageShapeContext({
    image: "/static/pages/x/1.webp",
    width: 800,
    height: 1600,
    side: "left",
    spreadStart: true,
  });
  if (spreadShape.shape !== "2.0;800;1600;left;s") {
    throw new Error(`Unexpected spread page shape: ${String(spreadShape.shape)}`);
  }
  const fallbackShape = pageShapeContext({ image: "/static/pages/x/2.webp" });
  if (fallbackShape.shape !== "1.0;0;0") {
    throw new Error(`Unexpected fallback page shape: ${String(fallbackShape.shape)}`);
  }

  console.log("\n1. Testing getHomePage...");
  const home = await comicSource.getHomePage();
  console.log("Feeds count:", home.feeds.length);

  console.log("\n2. Testing getItemList (popular_daily)...");
  const popular = await comicSource.getItemList({ key: "popular_daily" }, 1);
  console.log("Popular items count:", popular.items.length);
  const firstItem = popular.items[0];
  console.log("First item:", {
    id: firstItem.id,
    title: firstItem.title,
    coverImage: firstItem.coverImage,
    webUrl: firstItem.webUrl,
  });

  console.log("\n3. Testing getSearchResults ('swordmaster')...");
  const search = await comicSource.getSearchResults({ query: "swordmaster" }, 1);
  console.log("Search hits count:", search.items.length, "total:", search.total);

  console.log("\n3b. Testing tag exclusion & legacy Manwha normalization in search...");
  const atsumaruPrefs: AtsumaruPreferences = {
    showAdult: false,
    excludedGenres: ["9"],
    excludedTags: ["12", "34"],
    contentTypes: ["Manga", "Manwha", "Manhua", "OEL"],
    maxContentRating: "Erotica",
    minChapters: 0,
    officialOnly: false,
    hiddenKeywords: [],
  };
  const tagSearchPath = decodeURIComponent(buildAtsumaruSearchPath(
    {
      query: "The Former Pastor’s Otherworldly Life",
      filters: {
        genres: { include: ["1"], exclude: ["7"] },
        tags: { include: ["12"], exclude: ["56"] },
      },
    } as any,
    1,
    atsumaruPrefs
  ));
  console.log("filter_by:", tagSearchPath);
  if (!tagSearchPath.includes("tagIds:!=[`56`,`34`]")) {
    throw new Error("Expected Atsumaru search to merge preference and filter tag exclusions");
  }
  if (!tagSearchPath.includes("tagIds:=[`12`]")) {
    throw new Error("Expected Atsumaru search to include the tags filter selection");
  }
  if (!tagSearchPath.includes("genreIds:!=[`7`,`9`]") || !tagSearchPath.includes("genreIds:=`1`")) {
    throw new Error("Expected Atsumaru search to merge preference and filter genre exclusions");
  }
  if (tagSearchPath.includes("Manwha") || !tagSearchPath.includes("type:=[`Manga`,`Manhwa`,`Manhua`,`OEL`]")) {
    throw new Error("Expected legacy Manwha content type to normalize to Manhwa in search filter_by");
  }
  if (!tagSearchPath.includes("query_by=title,englishTitle,otherNames,authors,acronyms")) {
    throw new Error("Expected text search to include acronyms in query_by");
  }
  if (!tagSearchPath.includes("infix=off,off,fallback,off,off")) {
    throw new Error("Expected text search to enable otherNames infix fallback");
  }
  if (tagSearchPath.includes("views:>0")) {
    throw new Error("Expected text search not to filter by views:>0");
  }

  const adultSearchPath = decodeURIComponent(buildAtsumaruSearchPath(
    { query: "test" } as any,
    1,
    { ...atsumaruPrefs, showAdult: true, maxContentRating: "Erotica" }
  ));
  if (!adultSearchPath.includes("isAdult:=true") || adultSearchPath.includes("mbContentRating")) {
    throw new Error("Expected Adult Mode search not to exclude Pornographic via mbContentRating");
  }

  console.log("\n3c. Testing live search for Manhwa ('The Former Pastor’s Otherworldly Life') with saved legacy prefs...");
  await comicSource.onFormSubmitted("test", {
    pref_content_types: { include: ["Manga", "Manwha", "Manhua", "OEL"] },
  });
  const pastorSearch = await comicSource.getSearchResults(
    { query: "The Former Pastor’s Otherworldly Life" },
    1
  );
  if (!pastorSearch.items.some((item) => item.id === "BO-v")) {
    throw new Error("Expected 'The Former Pastor’s Otherworldly Life' (BO-v) in search results");
  }
  const acronymSearch = await comicSource.getSearchResults({ query: "TFPOL" }, 1);
  if (!acronymSearch.items.some((item) => item.id === "BO-v")) {
    throw new Error("Expected acronym search 'TFPOL' to return BO-v");
  }

  const targetComicId = firstItem.id;
  console.log(`\n4. Testing getContent ('${targetComicId}')...`);
  const comicContent = await comicSource.getContent(targetComicId);
  console.log("Content details:", {
    title: comicContent.title,
    contentType: comicContent.contentType,
    readingMode: comicContent.readingMode,
  });
  console.log(`\n5. Testing getChapters ('${targetComicId}')...`);
  const comicChapters = await comicSource.getChapters(targetComicId);
  console.log("Chapters count:", comicChapters.length);
  if (comicChapters.length > 0) {
    const ch = comicChapters[0];
    console.log("First chapter:", {
      id: ch.id,
      number: ch.number,
      title: ch.title,
    });

    console.log(`\n6. Testing getChapterPages ('${targetComicId}', '${ch.id}')...`);
    const pages = await comicSource.getChapterPages(targetComicId, ch.id);
    console.log("Pages count:", pages.length);
    const firstPage = pages[0];
    if (!firstPage?.url || !firstPage.context) {
      throw new Error("Expected a page URL and layout context");
    }
    const shape = firstPage.context.shape;
    const parts = typeof shape === "string" ? shape.split(";") : [];
    if (parts.length < 3 || parts.slice(0, 3).some((part) => !/^\d+(\.\d+)?$/.test(part))) {
      throw new Error(`Expected an app-style page shape descriptor, got ${String(shape)}`);
    }
    console.log("First page layout context:", firstPage.context);

    console.log("\n6b. Testing image fetch via source client...");
    const imageResponse = await comicSource.client.get(firstPage.url, {
      headers: { Referer: config.imageReferer! },
    });
    if (imageResponse.request.headers.get("User-Agent") !== IMAGE_USER_AGENT) {
      throw new Error("Expected image requests through the client to use IMAGE_USER_AGENT");
    }
    const imageBytes = await imageResponse.bytes();
    if (!imageResponse.ok || imageBytes.byteLength === 0) {
      throw new Error(`Expected image bytes from ${firstPage.url}`);
    }
    console.log("Fetched first page bytes:", imageBytes.byteLength);
  }

  console.log("\n7. Testing getSearchFilters...");
  const comicFilters = await comicSource.getSearchFilters();
  console.log("Comic filters count:", comicFilters.length);

  console.log("\n8. Testing getSettingsPage & onFormSubmitted...");
  const comicSettings = await comicSource.getSettingsPage();
  console.log("Comic settings sections count:", comicSettings?.sections.length);
}

runWhenDirect(import.meta.url, testAtsumaru);
