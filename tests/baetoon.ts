import emulate from "@suwatte/toolchain/emulator";
import { ContentRating, ContentStatus, ContentType } from "@suwatte/toolchain";
import BaeToon from "../src/sources/baetoon";
import {
  chapterNumber,
  parseDeepLinkId,
  toChapterPages,
  toChapters,
  toContent,
  toItems,
} from "../src/sources/baetoon/parsers";
import { runWhenDirect } from "./support";

const ID = "68516247702284f83417ae87";
const COVER = `https://bulbasaur.poke-black-and-white.net/covers/${ID}/cover_1.webp`;

const summary = {
  id: ID,
  slug: "serena",
  title: "Serena",
  seriesHref: `/title-detail/serena-${ID}`,
  coverNormal: COVER,
  tags: ["Romance", "Drama"],
  author: "Chung-Na",
  latestChapter: "Chapter 156",
  views: 63077,
  rating: 4.8,
};

const series = {
  id: ID,
  slug: "serena",
  title: "Serena",
  alternativeNames: ["세레나", "Selena"],
  coverNormal: COVER,
  author: "Chung-Na",
  artist: "Chung-Na",
  tags: ["Historical", "Romance"],
  keywords: ["Arranged Marriage", "Smart Male Lead"],
  type: "Manhwa",
  status: "Ongoing",
  released: "2022",
  subscriptions: 166,
  views: 63077,
  rating: 4.8,
  description: "A short summary.",
  chapters: [
    {
      id: "6b259daa7c25d4a90697920e",
      number: "156",
      title: "Chapter 156",
      href: "/chapter-detail/6b259daa7c25d4a90697920e",
      datetime: "2026-12-18T20:55:06.743Z",
      pagesCount: 43,
      sourceName: "manhwaden",
      lang: "EN",
      sources: [
        {
          id: "6b259daa7c25d4a90697920e",
          title: "C. 156",
          href: "/chapter-detail/6b259daa7c25d4a90697920e",
          sourceName: "manhwaden",
          lang: "EN",
        },
        {
          id: "6b1e148745d8c499cede5c49",
          title: "C. 156",
          href: "/chapter-detail/6b1e148745d8c499cede5c49",
          sourceName: "comix",
          lang: "EN",
        },
      ],
    },
    {
      id: "6b1e2a58011644307ce0d1e4",
      number: "155.1",
      title: "Chapter 155.1",
      href: "/chapter-detail/6b1e2a58011644307ce0d1e4",
      sourceName: "manganato",
      lang: "EN",
    },
  ],
};

function stub(source: any, responses: Record<string, unknown>): void {
  source.client = {
    get: async (path: string) => {
      const match = Object.entries(responses).find(([prefix]) => path.startsWith(prefix));
      if (!match) throw new Error(`Unexpected request: ${path}`);
      const value = match[1];
      return { json: async () => (Array.isArray(value) ? { data: value } : value) };
    },
  };
}

export async function testBaetoon(): Promise<void> {
  console.log("\n==================================================");
  console.log("Testing BaeToon...");
  console.log("==================================================");

  console.log("\n1. Testing deep links and number parsing...");
  if (
    parseDeepLinkId(`https://baetoon.com/title-detail/serena-${ID}`) !== ID ||
    parseDeepLinkId(ID) !== ID ||
    parseDeepLinkId("https://baetoon.com/genre/action") !== null ||
    parseDeepLinkId("serena") !== null
  ) {
    throw new Error("Expected BaeToon title links to resolve to their id");
  }
  if (chapterNumber("639.1") !== 639.1 || chapterNumber("Chapter 12") !== 12 || chapterNumber("") !== -1) {
    throw new Error("Expected chapter numbers to parse decimals and text");
  }

  console.log("\n2. Testing item parsing...");
  const items = toItems([summary, summary]);
  if (
    items.length !== 1 ||
    items[0].id !== ID ||
    items[0].title !== "Serena" ||
    items[0].coverImage !== COVER ||
    items[0].webUrl !== `https://baetoon.com/title-detail/serena-${ID}` ||
    items[0].rating !== ContentRating.EVERYONE
  ) {
    throw new Error("Expected de-duplicated BaeToon catalogue items");
  }

  console.log("\n3. Testing content details...");
  const parsedContent = toContent(series as any);
  if (
    parsedContent.title !== "Serena" ||
    parsedContent.rating !== ContentRating.EVERYONE ||
    parsedContent.status !== ContentStatus.ONGOING ||
    parsedContent.contentType !== ContentType.MANHWA ||
    parsedContent.summary !== "A short summary." ||
    parsedContent.genres?.map((tag) => tag.id).join() !== "historical,romance" ||
    parsedContent.properties?.[0]?.tags.length !== 2 ||
    parsedContent.credits?.length !== 1
  ) {
    throw new Error("Expected parsed BaeToon content details");
  }

  console.log("\n4. Testing chapters and reader pages...");
  const chapters = toChapters(series as any);
  if (
    chapters.length !== 3 ||
    chapters[0].number !== 156 ||
    chapters[1].number !== 156 ||
    chapters[2].number !== 155.1 ||
    chapters[0].id !== "6b259daa7c25d4a90697920e" ||
    chapters[1].id !== "6b1e148745d8c499cede5c49" ||
    chapters[0].providers?.map((provider) => provider.name).join() !== "manhwaden" ||
    chapters[1].providers?.map((provider) => provider.name).join() !== "comix"
  ) {
    throw new Error("Expected one chapter per scanlation source, sorted newest first");
  }
  if (
    toChapterPages([
      "https://bulbasaur.poke-black-and-white.net/storage/1.webp",
      "",
    ]).length !== 1
  ) {
    throw new Error("Expected reader pages to skip empty URLs");
  }

  console.log("\n5. Testing home feeds and search...");
  const source = emulate(BaeToon) as any;
  stub(source, {
    "/home": {
      data: {
        hotToday: [summary],
        sidebarHot: { weekly: [summary] },
      },
    },
    "/titles/search": {
      data: [summary],
      pagination: { total: 25, page: 2, totalPages: 3, limit: 24 },
    },
    "/titles/": { data: series },
    "/chapters/": { data: { id: "abc", pages: ["https://example.org/1.webp"] } },
    "/index/genres": { data: [{ name: "Action", slug: "Action", count: 10 }] },
  });

  const home = await source.getHomePage();
  if (home.feeds.length < 6 || !home.feeds.some((feed) => feed.id === "latest")) {
    throw new Error("Expected BaeToon home feeds");
  }
  const hotToday = await source.getItemList({ key: "hot-today" }, 1);
  if (hotToday.items.length !== 1 || !hotToday.isLastPage) {
    throw new Error("Expected the fixed hot-today feed to be paged locally");
  }
  const latest = await source.getItemList({ key: "latest" }, 2);
  if (latest.items.length !== 1 || latest.total !== 25 || latest.isLastPage) {
    throw new Error("Expected the latest feed to use paginated search results");
  }
  const results = await source.getSearchResults({ query: `https://baetoon.com/title-detail/serena-${ID}` }, 1);
  if (results.isLastPage !== true || results.items.length !== 1) {
    throw new Error("Expected a title deep link to resolve to its content");
  }
  const filters = await source.getSearchFilters();
  if (filters.length !== 3 || filters[0].id !== "genres") {
    throw new Error("Expected genre, author and keyword filters");
  }

  console.log("\n6. Testing delegate detail calls...");
  const delegateContent = await source.getContent(ID);
  const delegateChapters = await source.getChapters(ID);
  const pages = await source.getChapterPages(ID, delegateChapters[0].id);
  if (
    delegateContent.title !== "Serena" ||
    delegateChapters.length !== 3 ||
    pages.length !== 1 ||
    pages[0].url !== "https://example.org/1.webp"
  ) {
    throw new Error("Expected BaeToon delegate detail calls to parse the API");
  }

  console.log("\n7. Testing live catalogue access...");
  const live = emulate(BaeToon);
  try {
    const home = await live.getHomePage();
    const feed = await live.getItemList({ key: home.feeds[0].id }, 1);
    console.log(`First feed (${home.feeds[0].title}):`, feed.items.length, "items");
  } catch (error) {
    if (error instanceof CloudflareError) {
      console.log("Skipping live BaeToon tests (Cloudflare challenge):", error.resolutionURL);
      return;
    }
    throw error;
  }
}

runWhenDirect(import.meta.url, testBaetoon);
