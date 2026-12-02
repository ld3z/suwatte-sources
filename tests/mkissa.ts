import emulate from "@suwatte/toolchain/emulator";
import { wrapDelegateWithValidation } from "@suwatte/toolchain/validate";
import Mkissa from "../src/sources/mkissa";
import { runWhenDirect } from "./support";

const MANGA_ID = "JfBJYbvquAB5JTtqk";

export async function testMkissa(): Promise<void> {
  console.log("\n==================================================");
  console.log("Testing MKissa...");
  console.log("==================================================");
  const mkissa = wrapDelegateWithValidation(emulate(Mkissa), "MKissa");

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
  console.log("Chapters:", chapters.length, "| latest:", chapters[0]?.id);
  if (chapters.length === 0) throw new Error("Expected MKissa chapters");

  console.log("\n4. Testing getChapterPages...");
  const pages = await mkissa.getChapterPages(MANGA_ID, chapters[0].id);
  console.log("Pages:", pages.length, "| first:", pages[0]?.url);
  if (pages.length === 0 || !pages[0]?.url?.startsWith("https://")) {
    throw new Error("Expected MKissa chapter pages on the image CDN");
  }
}

runWhenDirect(import.meta.url, testMkissa);
