import emulate from "@suwatte/toolchain/emulator";
import { ContentStatus } from "@suwatte/toolchain";
import { wrapDelegateWithValidation } from "@suwatte/toolchain/validate";
import MangaHub from "../src/sources/mangahub";
import {
  PREF_GENRES,
  PREF_HIDE_NSFW,
  PREF_HIDE_YAOI,
  PREF_SORT,
  PREF_STATUS,
} from "../src/sources/mangahub/constants";
import { runWhenDirect } from "./support";

export async function testMangaHub(): Promise<void> {
  console.log("\n==================================================");
  console.log("Testing MangaHub...");
  console.log("==================================================");
  const mangahub = wrapDelegateWithValidation(emulate(MangaHub), "MangaHub");

  const defaultPrefs = {
    [PREF_GENRES]: { include: [], exclude: [] },
    [PREF_STATUS]: "",
    [PREF_SORT]: "POPULAR",
    [PREF_HIDE_NSFW]: true,
    [PREF_HIDE_YAOI]: true,
  };
  await mangahub.onFormSubmitted("reset", defaultPrefs);
  const settings = await mangahub.getSettingsPage();
  const settingIds = settings.sections.flatMap((section) =>
    section.views.map((view) => (Object.values(view)[0] as { props?: { id?: string } })?.props?.id)
  );
  console.log("Settings controls:", settingIds);
  for (const id of Object.keys(defaultPrefs)) {
    if (!settingIds.includes(id)) throw new Error(`Missing MangaHub setting: ${id}`);
  }

  await mangahub.onFormSubmitted("test", {
    [PREF_GENRES]: { include: ["romance"], exclude: [] },
    [PREF_STATUS]: "completed",
  });
  const savedSettings = await mangahub.getSettingsPage();
  const statusView = savedSettings.sections[0].views.find(
    (view) => (Object.values(view)[0] as { props?: { id?: string } })?.props?.id === PREF_STATUS
  );
  const statusProps = statusView && Object.values(statusView)[0];
  if ((statusProps as { props?: { currentValue?: string } } | undefined)?.props?.currentValue !== "COMPLETED") {
    throw new Error("Expected MangaHub settings to save the status preference");
  }
  const genreView = savedSettings.sections[0].views.find(
    (view) => (Object.values(view)[0] as { props?: { id?: string } })?.props?.id === PREF_GENRES
  );
  const genreProps = genreView && Object.values(genreView)[0];
  const savedGenres = (genreProps as { props?: { currentValue?: { include?: string[] } } } | undefined)?.props?.currentValue?.include;
  if (!savedGenres?.includes("romance")) {
    throw new Error("Expected MangaHub settings to save the genre preference");
  }
  await mangahub.onFormSubmitted("reset", defaultPrefs);

  console.log("\n1. Testing getHomePage & getItemList...");
  const home = await mangahub.getHomePage();
  for (const feed of home.feeds) {
    const list = await mangahub.getItemList({ key: feed.id }, 1);
    console.log(` - ${feed.id}: ${list.items.length} items`);
    if (list.items.length === 0) {
      throw new Error(`Expected items in MangaHub feed '${feed.id}'`);
    }
  }

  console.log("\n2. Testing getSearchResults (keyword, filters, sort, deep link)...");
  const search = await mangahub.getSearchResults({ query: "one piece" }, 1);
  console.log("Keyword hits:", search.items.map((item) => item.title).slice(0, 3));
  if (!search.items.some((item) => item.id === "one-piece_142")) {
    throw new Error("Expected 'one-piece_142' in MangaHub keyword results");
  }
  if (!search.total || search.total <= search.items.length) {
    throw new Error("Expected a total larger than one page of MangaHub results");
  }

  const filtered = await mangahub.getSearchResults(
    { query: "love", filters: { status: "completed", genres: { include: ["romance"] } } },
    1
  );
  console.log("Filtered hits:", filtered.items.length, "total:", filtered.total);
  if (filtered.items.length === 0) throw new Error("Expected filtered MangaHub results");

  const sorted = await mangahub.getSearchResults(
    { query: "one piece", sort: { key: "LATEST" } },
    1
  );
  if (sorted.items.length === 0) throw new Error("Expected sorted MangaHub results");

  const deepLink = await mangahub.getSearchResults(
    { query: "https://mangahub.io/chapter/one-piece_142/chapter-1200" },
    1
  );
  if (deepLink.items[0]?.id !== "one-piece_142") {
    throw new Error("Expected MangaHub chapter deep link to resolve to One Piece");
  }

  console.log("\n3. Testing getContent and getChapters...");
  const content = await mangahub.getContent("one-piece_142");
  console.log("Content:", {
    title: content.title,
    status: content.status,
    chapters: content.chapters?.length,
    genres: content.genres?.length,
  });
  if (content.title !== "One Piece" || content.status !== ContentStatus.ONGOING) {
    throw new Error("Expected One Piece to be an ongoing MangaHub title");
  }
  if (!content.genres?.length || !content.summary) {
    throw new Error("Expected MangaHub content metadata");
  }

  const chapters = await mangahub.getChapters("one-piece_142");
  console.log("Chapters:", chapters.length, "| latest:", chapters[0]?.id, "| oldest:", chapters.at(-1)?.id);
  if (chapters.length < 1000 || chapters[0]?.number !== 1200) {
    throw new Error("Expected MangaHub chapters newest-first with latest #1200");
  }
  if (chapters.at(-1)?.id !== "1") {
    throw new Error("Expected MangaHub chapter list to end at chapter 1");
  }

  console.log("\n4. Testing getChapterPages...");
  const pages = await mangahub.getChapterPages("one-piece_142", "1");
  console.log("Pages:", pages.length, "| first:", pages[0]?.url);
  if (pages.length < 10 || !pages[0]?.url?.startsWith("https://imgx.mghcdn.com/one-piece/1/")) {
    throw new Error("Expected MangaHub chapter pages on the image CDN");
  }
}

runWhenDirect(import.meta.url, testMangaHub);
