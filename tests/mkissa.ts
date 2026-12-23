import emulate from "@suwatte/toolchain/emulator";
import { wrapDelegateWithValidation } from "@suwatte/toolchain/validate";
import Mkissa from "../src/sources/mkissa";
import {
  PREF_ALLOW_ADULT,
  PREF_ALLOW_UNKNOWN,
  PREF_COUNTRY,
  PREF_DENY_ECCHI,
  PREF_EXCLUDE_GENRES,
  PREF_GENRES,
} from "../src/sources/mkissa/constants";
import { runWhenDirect } from "./support";

const MANGA_ID = "JfBJYbvquAB5JTtqk";

export async function testMkissa(): Promise<void> {
  console.log("\n==================================================");
  console.log("Testing MKissa...");
  console.log("==================================================");
  const mkissa = wrapDelegateWithValidation(emulate(Mkissa), "MKissa");

  const defaultPrefs = {
    [PREF_GENRES]: { include: [], exclude: [] },
    [PREF_EXCLUDE_GENRES]: { include: [], exclude: [] },
    [PREF_COUNTRY]: "",
    [PREF_ALLOW_ADULT]: false,
    [PREF_ALLOW_UNKNOWN]: false,
    [PREF_DENY_ECCHI]: false,
  };
  await mkissa.onFormSubmitted("reset", defaultPrefs);
  const settings = await mkissa.getSettingsPage();
  const settingIds = settings.sections.flatMap((section) =>
    section.views.map((view) => (Object.values(view)[0] as { props?: { id?: string } })?.props?.id)
  );
  console.log("Settings controls:", settingIds);
  for (const id of Object.keys(defaultPrefs)) {
    if (!settingIds.includes(id)) throw new Error(`Missing MKissa setting: ${id}`);
  }
  const searchFilterIds = (await mkissa.getSearchFilters()).map((filter) => filter.id);
  if (["allowAdult", "allowUnknown", "denyEcchi"].some((id) => searchFilterIds.includes(id))) {
    throw new Error("Expected MKissa visibility toggles to live only in source settings");
  }

  await mkissa.onFormSubmitted("test", {
    [PREF_GENRES]: { include: ["Action"], exclude: [] },
    [PREF_EXCLUDE_GENRES]: { include: ["Cars"], exclude: [] },
    [PREF_COUNTRY]: "KR",
    [PREF_DENY_ECCHI]: true,
  });
  const savedSettings = await mkissa.getSettingsPage();
  const countryView = savedSettings.sections.flatMap((section) => section.views).find(
    (view) => (Object.values(view)[0] as { props?: { id?: string } })?.props?.id === PREF_COUNTRY
  );
  const countryProps = countryView && Object.values(countryView)[0];
  if ((countryProps as { props?: { currentValue?: string } } | undefined)?.props?.currentValue !== "KR") {
    throw new Error("Expected MKissa settings to save the country preference");
  }
  const genreView = savedSettings.sections.flatMap((section) => section.views).find(
    (view) => (Object.values(view)[0] as { props?: { id?: string } })?.props?.id === PREF_GENRES
  );
  const genreProps = genreView && Object.values(genreView)[0];
  const savedGenres = (genreProps as { props?: { currentValue?: { include?: string[] } } } | undefined)?.props?.currentValue?.include;
  if (!savedGenres?.includes("Action")) {
    throw new Error("Expected MKissa settings to save the genre preference");
  }
  const excludeView = savedSettings.sections.flatMap((section) => section.views).find(
    (view) => (Object.values(view)[0] as { props?: { id?: string } })?.props?.id === PREF_EXCLUDE_GENRES
  );
  const savedExcludedGenres = (excludeView && Object.values(excludeView)[0] as {
    props?: { currentValue?: { include?: string[] } };
  } | undefined)?.props?.currentValue?.include;
  if (!savedExcludedGenres?.includes("Cars")) {
    throw new Error("Expected MKissa settings to save excluded genres");
  }

  console.log("Checking excluded genres in the Popular feed...");
  const filteredPopular = await mkissa.getItemList({ key: "popular" }, 1);
  if (!filteredPopular.items.length) throw new Error("Expected MKissa Popular results with genre exclusion enabled");
  for (const item of filteredPopular.items.slice(0, 3)) {
    const content = await mkissa.getContent(item.id);
    if (content.genres?.some((genre) => genre.title.toLocaleLowerCase() === "cars")) {
      throw new Error(`MKissa Popular feed returned excluded Cars: ${item.title}`);
    }
  }
  await mkissa.onFormSubmitted("reset", defaultPrefs);

  console.log("\n1. Testing getHomePage & getItemList...");
  const home = await mkissa.getHomePage();
  for (const feed of home.feeds) {
    const list = await mkissa.getItemList({ key: feed.id }, 1);
    console.log(` - ${feed.id}: ${list.items.length} items`);
    if (list.items.length === 0) throw new Error(`Expected items in MKissa feed '${feed.id}'`);
  }

  console.log("\n2. Testing getSearchResults (keyword, filters, sort, deep link)...");
  const search = await mkissa.getSearchResults({ query: "naruto" }, 1);
  console.log("Keyword hits:", search.items.map((item) => item.title).slice(0, 3));
  if (search.items.length === 0) throw new Error("Expected MKissa keyword results");

  const filtered = await mkissa.getSearchResults(
    {
      query: "romance",
      filters: { genres: { include: ["Action"] }, country: "JP" },
      sort: { key: "Top" },
    },
    1
  );
  console.log("Filtered hits:", filtered.items.length);
  if (filtered.items.length === 0) throw new Error("Expected filtered MKissa results");

  const korean = await mkissa.getSearchResults(
    { query: "", filters: { country: "KR" } },
    1
  );
  console.log("Korean hits:", korean.items.length);
  if (korean.items.length === 0) throw new Error("Expected MKissa origin-filtered results");
  for (const item of korean.items.slice(0, 3)) {
    const origin = (await mkissa.getContent(item.id)).additionalDetails?.["Country"];
    if (origin && origin !== "KR") {
      throw new Error(`MKissa origin filter returned ${origin}: ${item.title}`);
    }
  }

  const deepLink = await mkissa.getSearchResults(
    { query: `https://mkissa.to/manga/${MANGA_ID}` },
    1
  );
  if (deepLink.items[0]?.id !== MANGA_ID) {
    throw new Error("Expected MKissa deep link to resolve the manga");
  }

  console.log("\n3. Testing getContent and getChapters...");
  const content = await mkissa.getContent(MANGA_ID);
  console.log("Content:", {
    title: content.title,
    status: content.status,
    summary: Boolean(content.summary),
    genres: content.genres?.length,
  });
  if (!content.title || !content.summary) throw new Error("Expected MKissa content metadata");

  const chapters = await mkissa.getChapters(MANGA_ID);
  const dated = chapters.filter((chapter) => chapter.date instanceof Date);
  console.log(
    "Chapters:",
    chapters.length,
    "| latest:",
    chapters[0]?.id,
    "| dated:",
    dated.length,
    "| latest date:",
    chapters[0]?.date?.toISOString()
  );
  if (chapters.length === 0) throw new Error("Expected MKissa chapters");
  if (dated.length === 0) throw new Error("Expected MKissa chapter dates");

  console.log("\n4. Testing getChapterPages...");
  const pages = await mkissa.getChapterPages(MANGA_ID, chapters[0].id);
  console.log("Pages:", pages.length, "| first:", pages[0]?.url);
  if (pages.length === 0 || !pages[0]?.url?.startsWith("https://")) {
    throw new Error("Expected MKissa chapter pages on the image CDN");
  }
}

runWhenDirect(import.meta.url, testMkissa);
