import emulate from "@suwatte/toolchain/emulator";
import { readSourceVariants } from "@suwatte/toolchain/runtime";
import { wrapDelegateWithValidation } from "@suwatte/toolchain/validate";
import { AcquisitionFormat, ContentType } from "@suwatte/toolchain";
import Bunkobon from "../src/sources/bunkobon";
import { buildCatalogPath, parseDeepLink } from "../src/sources/bunkobon/search";
import { runWhenDirect } from "./support";

export async function testBunkobon(): Promise<void> {
  console.log("\n==================================================");
  console.log("Testing Bunkobon (EPUB Novel Runner)...");
  console.log("==================================================");

  const variants = readSourceVariants(Bunkobon as any);
  console.log(
    "Variants:",
    variants.map((v) => `${v.id} (${v.name})`)
  );
  if (
    variants.length !== 3 ||
    variants[0].id !== "all.ldez.bunkobon" ||
    variants[0].args?.language !== "all" ||
    !variants.some((v) => v.id === "en.ldez.bunkobon" && v.args?.language === "en") ||
    !variants.some((v) => v.id === "ja.ldez.bunkobon" && v.args?.language === "jp")
  ) {
    throw new Error(`Unexpected Bunkobon variants: ${JSON.stringify(variants)}`);
  }

  const allSource = wrapDelegateWithValidation(emulate(Bunkobon), "Bunkobon All");
  const enSource = wrapDelegateWithValidation(
    emulate(Bunkobon, { variantId: "en.ldez.bunkobon" }),
    "Bunkobon EN"
  );
  const jaSource = wrapDelegateWithValidation(
    emulate(Bunkobon, { variantId: "ja.ldez.bunkobon" }),
    "Bunkobon JA"
  );

  console.log("\n0. Checking configuration & URL/search helpers...");
  const config = allSource.getConfiguration();
  if (config.imageReferer !== "https://bunkobon.moe/") {
    throw new Error(`Unexpected imageReferer: ${String(config.imageReferer)}`);
  }
  if (!config.urlHosts?.includes("bunkobon.moe")) {
    throw new Error("Expected bunkobon.moe in urlHosts");
  }
  const seriesLink = parseDeepLink("https://bunkobon.moe/series/3768/en");
  if (seriesLink?.kind !== "series" || seriesLink.id !== 3768 || seriesLink.lang !== "en") {
    throw new Error(`Unexpected series deep link parse: ${JSON.stringify(seriesLink)}`);
  }
  const bookLink = parseDeepLink("https://bunkobon.moe/book/13125/en");
  if (bookLink?.kind !== "book" || bookLink.id !== 13125 || bookLink.lang !== "en") {
    throw new Error(`Unexpected book deep link parse: ${JSON.stringify(bookLink)}`);
  }
  const filterPath = buildCatalogPath(
    {
      query: "Re:ZERO",
      sort: { key: "trending", ascending: false },
      filters: {
        collection: "en",
        genres: { include: ["fantasy", "action"] },
        tags: { include: ["isekai"] },
      },
    } as any,
    2,
    "all",
    "all"
  );
  if (
    !filterPath.includes("cat=en") ||
    !filterPath.includes("sort=trending") ||
    !filterPath.includes("offset=40") ||
    !filterPath.includes("genre=fantasy&genre=action") ||
    !filterPath.includes("tag=isekai")
  ) {
    throw new Error(`Unexpected catalog search path: ${filterPath}`);
  }
  // Ensure language-scoped variants cannot escape their language via filters.
  const jaClampedPath = buildCatalogPath(
    { filters: { collection: "en" } } as any,
    1,
    "jp",
    "jp"
  );
  if (!jaClampedPath.includes("cat=jp")) {
    throw new Error(`Expected JA variant to stay scoped to cat=jp, got ${jaClampedPath}`);
  }

  console.log("\n0b. Checking volume chapter titles (series name stripped)...");
  const { toChapters } = await import("../src/sources/bunkobon/parsers");
  const syntheticChapters = toChapters(
    {
      id: 1,
      title: "Example Series",
      books: [
        { id: 1, title: "Example Series: Volume 1", sort_order: 1 },
        { id: 2, title: "Example Series, Vol. 2: The Hidden Subtitle", sort_order: 2 },
        { id: 3, title: "Example Series Vol. 3", sort_order: 3 },
        { id: 4, title: "Completely Different Volume Title", sort_order: 4 },
      ],
    } as any,
    "en"
  );
  const syntheticTitles = new Map(syntheticChapters.map((c) => [c.id, c.title]));
  if (
    syntheticTitles.get("1") !== "Volume 1" ||
    syntheticTitles.get("2") !== "Volume 2: The Hidden Subtitle" ||
    syntheticTitles.get("3") !== "Volume 3" ||
    syntheticTitles.get("4") !== "Volume 4: Completely Different Volume Title"
  ) {
    throw new Error(`Unexpected synthetic volume titles: ${JSON.stringify([...syntheticTitles])}`);
  }

  console.log("\n1. Testing getHomePage...");
  const home = await allSource.getHomePage();
  console.log("Feeds count:", home.feeds.length);
  if (home.feeds.length < 3) {
    throw new Error(`Expected at least 3 feeds, got ${home.feeds.length}`);
  }

  console.log("\n2. Testing getItemList across All, EN, and JA variants...");
  const recent = await allSource.getItemList({ key: "recent" }, 1);
  console.log("All recent items:", recent.items.length, "total:", recent.total);
  if (recent.items.length === 0) {
    throw new Error("Expected recent uploads to return items");
  }

  const enPopular = await enSource.getItemList({ key: "popular" }, 1);
  console.log("EN popular items:", enPopular.items.length, "total:", enPopular.total);
  if (enPopular.items.length === 0 || !enPopular.items.every((i) => i.id.startsWith("en:"))) {
    throw new Error("Expected EN variant popular feed to return only en: items");
  }

  const jaPopular = await jaSource.getItemList({ key: "popular" }, 1);
  console.log("JA popular items:", jaPopular.items.length, "total:", jaPopular.total);
  if (jaPopular.items.length === 0 || !jaPopular.items.every((i) => i.id.startsWith("jp:"))) {
    throw new Error("Expected JA variant popular feed to return only jp: items");
  }

  console.log("\n3. Testing getSearchResults ('Apothecary Diaries')...");
  const search = await enSource.getSearchResults(
    {
      query: "Apothecary Diaries",
      filters: { genres: { include: ["mystery"] } },
    },
    1
  );
  console.log("Search hits:", search.items.length, "total:", search.total);
  if (!search.items.some((item) => item.id === "en:3768")) {
    throw new Error("Expected en:3768 (The Apothecary Diaries) in search results");
  }

  console.log("\n3b. Testing handleURL (series & book links)...");
  const resolvedSeries = await allSource.handleURL("https://bunkobon.moe/series/3768/en");
  const resolvedBook = await allSource.handleURL("https://bunkobon.moe/book/13125/en");
  if (
    (resolvedSeries as any)?.content?.props !== "en:3768" ||
    (resolvedBook as any)?.content?.props !== "en:3768"
  ) {
    throw new Error(
      `Unexpected handleURL results: ${JSON.stringify({ resolvedSeries, resolvedBook })}`
    );
  }

  console.log("\n4. Testing getContent ('en:3768')...");
  const content = await enSource.getContent("en:3768");
  console.log("Content:", {
    title: content.title,
    contentType: content.contentType,
    status: content.status,
    genres: content.genres?.map((g) => g.title),
    credits: content.credits?.slice(0, 3),
    endpoints: content.endpoints,
  });
  if (content.contentType !== ContentType.NOVEL) {
    throw new Error(`Expected ContentType.NOVEL, got ${content.contentType}`);
  }
  if (!content.summary || !content.coverImage) {
    throw new Error("Expected summary and coverImage for en:3768");
  }

  console.log("\n5. Testing getChapters ('en:3768') & EPUB acquisition...");
  const chapters = await enSource.getChapters("en:3768");
  console.log("Chapters (volumes) count:", chapters.length);
  if (chapters.length === 0) {
    throw new Error("Expected volumes for en:3768");
  }
  const latest = chapters[0];
  const oldest = chapters[chapters.length - 1];
  console.log("Latest volume:", {
    id: latest.id,
    number: latest.number,
    volume: latest.volume,
    isSpecial: latest.isSpecial,
    title: latest.title,
    acquisition: latest.acquisitions?.[0],
  });
  if (
    latest.isSpecial !== true ||
    latest.volume !== undefined ||
    latest.title !== `Volume ${latest.number}` ||
    chapters.some((c) => c.title?.toLowerCase().includes(content.title.toLowerCase())) ||
    latest.acquisitions?.[0]?.title !== latest.title
  ) {
    throw new Error(
      `Expected volume chapters to use isSpecial: true with "<Volume n>[: subtitle]" only, got ${JSON.stringify(latest)}`
    );
  }
  const epub = oldest.acquisitions?.[0];
  if (!epub || epub.format !== AcquisitionFormat.EPUB || !epub.request?.url) {
    throw new Error(`Expected EPUB acquisition on chapter, got ${JSON.stringify(epub)}`);
  }

  const headRes = await fetch(epub.request.url, { method: "HEAD" });
  const contentType = headRes.headers.get("content-type") ?? "";
  if (!headRes.ok || !contentType.includes("application/epub+zip")) {
    throw new Error(
      `Expected HEAD ${epub.request.url} to return application/epub+zip, got ${headRes.status} (${contentType})`
    );
  }
  console.log("Verified EPUB HEAD:", headRes.status, contentType, headRes.headers.get("content-length"), "bytes");

  console.log("\n5b. Testing single-volume completed title ('en:10770')...");
  const singleVolumeContent = await enSource.getContent("en:10770");
  const singleVolumeChapters = await enSource.getChapters("en:10770");
  if ((singleVolumeContent as any).isStandalone === true) {
    throw new Error(
      "Single-volume completed titles must not be marked standalone (hides the chapter list)"
    );
  }
  if (singleVolumeChapters.length === 0) {
    throw new Error("Expected the single volume of en:10770 to appear in the chapter list");
  }
  console.log("Single-volume title:", singleVolumeContent.title, "chapters:", singleVolumeChapters.length);

  console.log("\n6. Testing variant-specific filters & sorts...");
  const [allFilters, enFilters, jaFilters, sorts] = await Promise.all([
    allSource.getSearchFilters(),
    enSource.getSearchFilters(),
    jaSource.getSearchFilters(),
    allSource.getSortOptions(),
  ]);
  console.log(
    "Filter ids -> All:",
    allFilters.map((f) => f.id),
    "| EN:",
    enFilters.map((f) => f.id),
    "| JA:",
    jaFilters.map((f) => f.id),
    "| Sorts:",
    sorts.options.length
  );
  if (!allFilters.some((f) => f.id === "collection") || !enFilters.some((f) => f.id === "collection")) {
    throw new Error("Expected All and EN variants to expose the collection/edition filter");
  }
  if (jaFilters.some((f) => f.id === "collection")) {
    throw new Error("Expected JA variant to omit the collection filter");
  }
  if (sorts.options.length < 5) {
    throw new Error("Expected 5 sort options");
  }

  console.log("\n7. Testing getSettingsPage & onFormSubmitted across variants...");
  const [allSettings, enSettings, jaSettings] = await Promise.all([
    allSource.getSettingsPage(),
    enSource.getSettingsPage(),
    jaSource.getSettingsPage(),
  ]);
  if (!allSettings || !enSettings || jaSettings !== null) {
    throw new Error("Expected settings form for All and EN, and null for JA");
  }
  await enSource.onFormSubmitted("settings", { pref_collection: "ut" });
  const utPopular = await enSource.getItemList({ key: "popular" }, 1);
  if (utPopular.items.length === 0 || !utPopular.items.every((i) => i.id.startsWith("ut:"))) {
    throw new Error("Expected EN popular feed to show Unofficial Translations after preference update");
  }
}

runWhenDirect(import.meta.url, testBunkobon);
