import emulate from "@suwatte/toolchain/emulator";
import { ContentStatus, ContentType } from "@suwatte/toolchain";
import NovelPing from "../src/sources/novelping";
import { wrapDelegateWithValidation } from "@suwatte/toolchain/validate";
import { runWhenDirect } from "./support";

export async function testNovelPing(): Promise<void> {
  console.log("\n==================================================");
  console.log("Testing NovelPing...");
  console.log("==================================================");
  const novelPing = wrapDelegateWithValidation(emulate(NovelPing), "NovelPing");
  const shadowSlaveId = "shadow-slave";
  const lotmId = "lord-of-the-mysteries";

  try {
    console.log("\n1. Testing getHomePage & getItemList...");
    const home = await novelPing.getHomePage();
    for (const feed of home.feeds) {
      const list = await novelPing.getItemList({ key: feed.id }, 1);
      console.log(` - ${feed.id}: ${list.items.length} items (last page: ${list.isLastPage})`);
      if (list.items.length === 0) {
        throw new Error(`Expected items in NovelPing feed '${feed.id}'`);
      }
    }
    const page2 = await novelPing.getItemList({ key: "popular" }, 2);
    console.log(` - popular page 2: ${page2.items.length} items (last page: ${page2.isLastPage})`);
    if (page2.items.length === 0) {
      throw new Error("Expected items on page 2 of NovelPing popular feed");
    }

    console.log("\n2. Testing getSortOptions, getSearchFilters & getSearchResults...");
    const sorts = await novelPing.getSortOptions();
    const filters = await novelPing.getSearchFilters();
    console.log("Sorts:", sorts.options.map((s) => s.id));
    console.log("Filters:", filters.map((f) => f.id));

    const search = await novelPing.getSearchResults({ query: "shadow slave" }, 1);
    console.log("Keyword hits:", search.items.map((i) => i.title).slice(0, 3));
    if (search.items[0]?.id !== shadowSlaveId) {
      throw new Error(`Expected Shadow Slave as top keyword hit, got '${search.items[0]?.title}'`);
    }

    const filtered = await novelPing.getSearchResults(
      {
        filters: {
          genres: { include: ["ACTION", "FANTASY"], exclude: ["ROMANCE"] },
          status: "completed",
        },
        sort: { key: "ALL_TIME", ascending: false },
      },
      1
    );
    console.log("Filtered hits:", filtered.items.length, "| top:", filtered.items[0]?.title);
    if (filtered.items.length === 0) {
      throw new Error("Expected filtered NovelPing results");
    }

    const sortOnly = await novelPing.getSearchResults(
      { sort: { key: "RATING", ascending: false } },
      1
    );
    console.log("Sort-only hits:", sortOnly.items.length, "| top:", sortOnly.items[0]?.title);
    if (sortOnly.items.length === 0) {
      throw new Error("Expected sort-only NovelPing results");
    }

    const deepLink = await novelPing.getSearchResults(
      { query: "https://novelping.com/book/shadow-slave/chapter-1-nightmare-begins" },
      1
    );
    if (deepLink.items[0]?.id !== shadowSlaveId) {
      throw new Error("Expected NovelPing chapter deep link to resolve to Shadow Slave");
    }

    console.log("\n3. Testing getContent (Shadow Slave & Lord of the Mysteries)...");
    const content = await novelPing.getContent(shadowSlaveId);
    console.log("Shadow Slave:", {
      title: content.title,
      status: content.status,
      coverImage: content.coverImage,
      genres: content.genres?.map((g) => g.title),
      credits: content.credits,
      tags: content.properties?.[0]?.tags.length,
      related: content.collections?.[0]?.items.length,
    });
    if (
      content.contentType !== ContentType.NOVEL ||
      !content.coverImage.startsWith("https://") ||
      content.status !== ContentStatus.ONGOING
    ) {
      throw new Error("Expected ongoing NOVEL with absolute cover URL for Shadow Slave");
    }

    const lotm = await novelPing.getContent(lotmId);
    console.log("LOTM:", {
      title: lotm.title,
      status: lotm.status,
      additionalTitles: lotm.additionalTitles,
      details: lotm.additionalDetails,
    });
    if (lotm.status !== ContentStatus.COMPLETED || !lotm.additionalTitles?.length) {
      throw new Error("Expected completed status and alternative titles for Lord of the Mysteries");
    }

    console.log("\n4. Testing getChapters (Shadow Slave)...");
    const chapters = await novelPing.getChapters(shadowSlaveId);
    const oldest = chapters.at(-1);
    console.log(
      "Chapters:",
      chapters.length,
      "| latest:",
      chapters[0]?.title,
      "| oldest:",
      oldest?.id,
      oldest?.number
    );
    if (chapters.length < 3200 || oldest?.number !== 1 || chapters[0]?.index !== 0) {
      throw new Error("Expected over 3200 Shadow Slave chapters, newest-first with chapter 1 last");
    }

    console.log("\n5. Testing getChapterText (Shadow Slave chapter 1)...");
    const text = await novelPing.getChapterText(shadowSlaveId, oldest.id);
    console.log("First 120 chars:", text.body.slice(0, 120));
    if (!text.body.startsWith("<p>A frail-looking")) {
      throw new Error("Expected clean paragraph HTML for NovelPing chapter text");
    }
  } catch (error) {
    if (!(error instanceof CloudflareError)) throw error;
    console.log("Skipping live NovelPing tests (Cloudflare challenge):", error.resolutionURL);
  }
}

runWhenDirect(import.meta.url, testNovelPing);
