import emulate from "@suwatte/toolchain/emulator";
import { wrapDelegateWithValidation } from "@suwatte/toolchain/validate";
import { readSourceVariants } from "@suwatte/toolchain/runtime";
import XComic from "../src/sources/xcomic";
import { allowsComic } from "../src/sources/xcomic/parsers";
import {
  PREF_DEDUPE,
  PREF_EXCLUDE_FORMATS,
  PREF_EXCLUDE_GENRES,
  PREF_FORMATS,
  PREF_GENRES,
  PREF_MERGE,
  PREF_MIRROR,
  PREF_RATINGS,
  PREF_SHOW_TEAM,
  PREF_TYPES,
} from "../src/sources/xcomic/constants";
import { browseSelect, parseDeepLink, parseYearRange } from "../src/sources/xcomic/search";
import { runWhenDirect } from "./support";

const TITLE_URL = "https://xcomic.me/title/5lgaq";

export async function testXComic(): Promise<void> {
  console.log("\n==================================================");
  console.log("Testing xComic...");
  console.log("==================================================");
  const variants = readSourceVariants(XComic as any);
  if (
    variants.length < 3 ||
    variants[0].id !== "all.ldez.xcomic" ||
    variants[0].args?.language !== "all" ||
    !variants.some((variant) => variant.id === "fr.ldez.xcomic" && variant.args?.language === "fr")
  ) {
    throw new Error("Expected an all-languages xComic variant plus language-specific variants");
  }
  const source = wrapDelegateWithValidation(emulate(XComic), "xComic");

  const filters = await source.getSearchFilters();
  const sorts = await source.getSortOptions();
  console.log(
    "Filters:",
    filters.map((filter) => filter.id),
    "| sorts:",
    sorts.options.map((option) => option.id)
  );
  if (filters.length < 8) throw new Error("Expected xComic search filters");
  if (!sorts.disableOrdering) throw new Error("Expected xComic sorts to ignore ascending/descending");

  const settings = await source.getSettingsPage();
  const settingIds = settings.sections.flatMap((section) =>
    section.views.map((view) => (Object.values(view)[0] as { props?: { id?: string } })?.props?.id)
  );
  for (const id of [
    PREF_MIRROR,
    PREF_RATINGS,
    PREF_TYPES,
    PREF_GENRES,
    PREF_EXCLUDE_GENRES,
    PREF_FORMATS,
    PREF_EXCLUDE_FORMATS,
    PREF_MERGE,
    PREF_DEDUPE,
    PREF_SHOW_TEAM,
  ]) {
    if (!settingIds.includes(id)) throw new Error(`Missing xComic setting: ${id}`);
  }
  if (settingIds.includes("xcomic.languages")) {
    throw new Error("Expected xComic to include all translation languages without a settings selector");
  }

  // One edition keeps the chapter request to a single list. Merging pulls every team.
  await source.onFormSubmitted("test", {
    [PREF_MERGE]: false,
    [PREF_DEDUPE]: true,
    [PREF_SHOW_TEAM]: true,
    [PREF_GENRES]: { include: ["action"], exclude: [] },
    [PREF_EXCLUDE_GENRES]: { include: ["smut"], exclude: [] },
    [PREF_FORMATS]: { include: ["webtoon"], exclude: [] },
    [PREF_EXCLUDE_FORMATS]: { include: ["doujinshi"], exclude: [] },
    [PREF_RATINGS]: { include: ["safe"], exclude: [] },
  });
  const genreSettings = await source.getSettingsPage();
  const genreView = genreSettings.sections.flatMap((section) => section.views).find(
    (view) => (Object.values(view)[0] as { props?: { id?: string } })?.props?.id === PREF_GENRES
  );
  const savedGenres = (genreView && Object.values(genreView)[0] as {
    props?: { currentValue?: { include?: string[] } };
  } | undefined)?.props?.currentValue?.include;
  if (!savedGenres?.includes("action")) throw new Error("Expected xComic to save the genre setting");
  const excludedGenreView = genreSettings.sections.flatMap((section) => section.views).find(
    (view) => (Object.values(view)[0] as { props?: { id?: string } })?.props?.id === PREF_EXCLUDE_GENRES
  );
  const savedExcludedGenres = (excludedGenreView && Object.values(excludedGenreView)[0] as {
    props?: { currentValue?: { include?: string[] } };
  } | undefined)?.props?.currentValue?.include;
  if (!savedExcludedGenres?.includes("smut")) {
    throw new Error("Expected xComic to save excluded genres");
  }
  const formatView = genreSettings.sections.flatMap((section) => section.views).find(
    (view) => (Object.values(view)[0] as { props?: { id?: string } })?.props?.id === PREF_FORMATS
  );
  const savedFormats = (formatView && Object.values(formatView)[0] as {
    props?: { currentValue?: { include?: string[] } };
  } | undefined)?.props?.currentValue?.include;
  const excludedFormatView = genreSettings.sections.flatMap((section) => section.views).find(
    (view) => (Object.values(view)[0] as { props?: { id?: string } })?.props?.id === PREF_EXCLUDE_FORMATS
  );
  const savedExcludedFormats = (excludedFormatView && Object.values(excludedFormatView)[0] as {
    props?: { currentValue?: { include?: string[] } };
  } | undefined)?.props?.currentValue?.include;
  if (!savedFormats?.includes("webtoon") || !savedExcludedFormats?.includes("doujinshi")) {
    throw new Error("Expected xComic to save included and excluded formats");
  }
  const genreDefaults = {
    types: [],
    ratings: ["safe"],
    languages: [],
    genres: ["action"],
    excludedGenres: ["smut"],
    formats: ["webtoon"],
    excludedFormats: ["doujinshi"],
  };
  if (!allowsComic({ id: "genre-test", genres: ["action"], work: { data: { format_ids: ["webtoon"] } } }, genreDefaults)) {
    throw new Error("Expected xComic to allow a title matching the saved genre");
  }
  if (allowsComic({ id: "genre-test", genres: ["action", "smut"], work: { data: { format_ids: ["webtoon"] } } }, genreDefaults)) {
    throw new Error("Expected xComic to reject a title matching an excluded genre");
  }
  if (!allowsComic({ id: "format-test", genres: ["action"], work: { data: { format_ids: ["webtoon"] } } }, genreDefaults)) {
    throw new Error("Expected xComic to allow a title matching the saved format");
  }
  if (allowsComic({ id: "format-test", genres: ["action"], work: { data: { format_ids: ["webtoon", "doujinshi"] } } }, genreDefaults)) {
    throw new Error("Expected xComic to reject a title matching an excluded format");
  }
  await source.onFormSubmitted("reset-genres", {
    [PREF_GENRES]: { include: [], exclude: [] },
    [PREF_EXCLUDE_GENRES]: { include: [], exclude: [] },
    [PREF_FORMATS]: { include: [], exclude: [] },
    [PREF_EXCLUDE_FORMATS]: { include: [], exclude: [] },
  });

  console.log("\n1. Testing getHomePage & getItemList...");
  const home = await source.getHomePage();
  let popularFirst = "";
  for (const feed of home.feeds) {
    const list = await source.getItemList({ key: feed.id }, 1);
    console.log(` - ${feed.id}: ${list.items.length} items | first: ${list.items[0]?.title}`);
    if (list.items.length === 0) throw new Error(`Expected items in xComic feed '${feed.id}'`);
    if (feed.id === "score") popularFirst = list.items[0].id;
  }

  const popularPage = await source.getItemList({ key: "score" }, 2);
  console.log("Popular page 2 first:", popularPage.items[0]?.id);
  if (!popularPage.items.length || popularPage.items[0].id === popularFirst) {
    throw new Error("Expected xComic highest-rated page 2 to move on");
  }

  console.log("\n2. Testing getSearchResults...");
  const search = await source.getSearchResults({ query: "ultraman" }, 1);
  console.log("Keyword hits:", search.items.map((item) => item.title).slice(0, 3));
  if (search.items.length === 0) throw new Error("Expected xComic keyword results");

  const deepLink = await source.getSearchResults({ query: TITLE_URL }, 1);
  const editionId = deepLink.items[0]?.id;
  console.log("Deep link:", deepLink.items[0]?.title, editionId);
  if (deepLink.items.length !== 1 || !/ultraman/i.test(deepLink.items[0]?.title ?? "")) {
    throw new Error("Expected the Ultraman title link to resolve one edition");
  }

  const filtered = await source.getSearchResults(
    {
      filters: {
        types: { include: ["manga"], exclude: [] },
        status: { include: ["completed"], exclude: [] },
      },
    },
    1
  );
  console.log("Filtered hits:", filtered.items.length, "| first:", filtered.items[0]?.title);
  if (filtered.items.length === 0) throw new Error("Expected filtered xComic results");

  console.log("\n3. Testing getContent and getChapters...");
  const content = await source.getContent(editionId!);
  console.log("Content:", {
    title: content.title,
    status: content.status,
    summary: Boolean(content.summary),
    genres: content.genres?.length,
  });
  if (!/ultraman/i.test(content.title)) throw new Error("Expected Ultraman content");

  const chapters = await source.getChapters(editionId!);
  console.log(
    "Chapters:",
    chapters.length,
    "| newest:",
    chapters[0]?.number,
    chapters[0]?.title,
    "| oldest:",
    chapters.at(-1)?.number
  );
  if (chapters.length < 20) throw new Error("Expected the Ultraman edition to list its chapters");
  if (chapters[0].index !== 0) throw new Error("Expected the newest chapter at index 0");
  const numbered = chapters.filter((chapter) => chapter.number >= 0);
  if (numbered.length >= 2 && numbered[0].number < numbered[1].number) {
    throw new Error("Expected chapter numbers to run newest first");
  }

  console.log("\n4. Testing getChapterPages and a chapter link...");
  const pages = await source.getChapterPages(editionId!, chapters[0].id);
  console.log("Pages:", pages.length, "| first:", pages[0]?.url);
  if (pages.length === 0 || !pages.every((page) => page.url.includes("/_f/"))) {
    throw new Error("Expected xComic pages rewritten onto the site's /_f/ path");
  }

  const chapterLink = await source.getSearchResults({ query: chapters[0].webUrl ?? "" }, 1);
  if (chapterLink.items[0]?.id !== editionId) {
    throw new Error("Expected a chapter link to resolve the edition it belongs to");
  }

  const select = browseSelect({ page: 2, sortby: "field_update", word: "ultraman" });
  if (select.where !== "browse" || select.size !== 36 || select.chapCount !== "" || select.page !== 2) {
    throw new Error("Expected browse defaults around the fields that were set");
  }
  if (parseYearRange("2005-2009").join() !== "2005,2009" || parseYearRange("nope").join() !== ",") {
    throw new Error("Expected a year or a range, and nothing from other text");
  }
  if (parseDeepLink(TITLE_URL)?.kind !== "title" || parseDeepLink("ultraman") !== null) {
    throw new Error("Expected only a title, edition, or chapter URL to count as a link");
  }

  console.log("\nxComic tests passed.");
}

runWhenDirect(import.meta.url, testXComic);
