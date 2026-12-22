import emulate from "@suwatte/toolchain/emulator";
import { wrapDelegateWithValidation } from "@suwatte/toolchain/validate";
import { readSourceVariants } from "@suwatte/toolchain/runtime";
import HentaiHere from "../src/sources/hentaihere";
import {
  buildBrowseRoute,
  buildSearchRoute,
  formatTerm,
  normalizeQueryText,
  parseDeepLink,
  tokenizeQuery,
} from "../src/sources/hentaihere/search";
import {
  cardToItem,
  decodeEntities,
  parseDetailHtml,
  parseListingHtml,
  parseReaderData,
  parseRelativeDate,
  toChapterPages,
  toChapters,
  toContent,
} from "../src/sources/hentaihere/parsers";
import { Preferences } from "../src/sources/hentaihere/settings";
import { runWhenDirect } from "./support";

export async function testHentaiHere(): Promise<void> {
  console.log("\n==================================================");
  console.log("Testing HentaiHere...");
  console.log("==================================================");

  console.log("\n1. Testing offline helpers & parsers...");
  const variants = readSourceVariants(HentaiHere as any);
  if (
    variants.length !== 1 ||
    variants[0].id !== "en.ldez.hentaihere"
  ) {
    throw new Error("Expected a single HentaiHere variant");
  }

  const prefs: Preferences = {
    hiddenTags: ["yaoi", "guro"],
    customHiddenTags: ["yaoi", "guro"],
    hiddenTagPresets: [],
    showTags: [],
    customShowTags: [],
    showTagPresets: [],
    excludedTypes: [],
    titleDisplay: "full",
    imageFormat: "webp",
  };

  if (
    normalizeQueryText(`  a   “b”  `) !== `a "b"` ||
    formatTerm("Two Words", "tag") !== `tag:"two words"` ||
    formatTerm("yaoi", "tag", true) !== "-tag:yaoi" ||
    tokenizeQuery('artist:"two words" tag:blonde -tag:yaoi frieren').join("|") !==
      'artist:"two words"|tag:blonde|-tag:yaoi|frieren'
  ) {
    throw new Error("Expected HentaiHere query helpers to normalize tokens");
  }

  const browseLatest = buildBrowseRoute("lt", 2);
  const browseRanking = buildBrowseRoute("ranking", 1);
  const browseMostRead = buildBrowseRoute("mv", 3);
  const browseNewest = buildBrowseRoute("newest", 1);
  if (
    browseLatest.path !== "/browse/page-2" ||
    browseRanking.path !== "/ranking" ||
    browseMostRead.path !== "/browse/most-viewed/page-3" ||
    browseNewest.path !== "/browse/newest"
  ) {
    throw new Error("Expected HentaiHere browse routes to map sort keys");
  }

  const searchRoute = buildSearchRoute(
    {
      query: 'frieren artist:"two words"',
      filters: {
        tags: "big breasts,-yaoi",
        type: { include: ["doujinshi"], exclude: [] },
        status: { include: ["completed"], exclude: [] },
      },
    },
    "lt",
    1,
    prefs
  );
  const sortedRoute = buildSearchRoute(
    { query: "frieren" },
    "mp",
    1,
    prefs
  );
  if (
    searchRoute.path !== "/search" ||
    !String(searchRoute.params?.q).includes("frieren") ||
    !String(searchRoute.params?.q).includes('artist:"two words"') ||
    !String(searchRoute.params?.q).includes('tag:"big breasts"') ||
    !String(searchRoute.params?.q).includes("-tag:yaoi") ||
    !String(searchRoute.params?.q).includes("-tag:guro") ||
    searchRoute.params?.type !== "doujinshi" ||
    searchRoute.params?.status !== "completed" ||
    sortedRoute.params?.sort !== "most-pages"
  ) {
    throw new Error("Expected HentaiHere search routes to build site queries");
  }

  if (
    parseDeepLink("https://hentaihere.com/original/75875-better-together")
      ?.kind !== "gallery" ||
    parseDeepLink("https://hentaihere.com/original/75875-better-together")?.id !==
      "75875" ||
    parseDeepLink(
      "https://hentaihere.com/reader/75875-better-together/119476/page-1"
    )?.id !== "75875" ||
    parseDeepLink("#12")?.id !== "12" ||
    parseDeepLink("id:12")?.kind !== "gallery" ||
    parseDeepLink("random")?.kind !== "random" ||
    parseDeepLink("12", false) !== null ||
    parseDeepLink("https://hentaihere.com/search?q=x") !== null
  ) {
    throw new Error("Expected HentaiHere deep links to resolve gallery IDs");
  }

  const listingFixture = `
    <link rel="canonical" href="https://hentaihere.com/browse">
    <span data-pager-count><b>69,828</b> results</span>
    <input id="pager-page" max="1746" value="1">
    <nav aria-label="Pages"><a href="https://hentaihere.com/browse/page-2" rel="next">Next</a></nav>
    <article class="card" data-card data-book="75875" data-tags="15,34,952" data-status="updated">
      <a href="/original/75875-better-together" class="card-cover">
        <picture><img src="https://hermes.hentai.direct/hentai/cover/75875-vy8r2fk9.jpg" alt="Better Together"></picture>
        <div class="card-text"><h3>Better Together</h3></div>
      </a>
      <div class="card-pop">
        <p><a href="/original/75875-better-together">Better Together</a></p>
        <p>A <a href="/browse/original">original</a> by <a href="/artist/4633-tsubaki-jushiro">TSUBAKI Jushiro</a></p>
        <p><span title="Views">201</span><span title="Pages">23 pages</span></p>
        <p><span class="card-stars" style="--stars:90%"></span></p>
      </div>
    </article>
  `;
  const parsedList = parseListingHtml(listingFixture);
  const item = parsedList.items[0] ? cardToItem(parsedList.items[0], prefs) : undefined;
  if (
    parsedList.items.length !== 1 ||
    parsedList.items[0].id !== "75875" ||
    parsedList.total !== 69828 ||
    !parsedList.hasNextPage ||
    item?.title !== "Better Together" ||
    item?.subtitle !== "Original · TSUBAKI Jushiro · 23 pages" ||
    item?.statistics?.views !== 201 ||
    item?.statistics?.rating !== 4.5
  ) {
    throw new Error("Expected HentaiHere listing parser to decode cards");
  }

  const rankingFixture = `
    <ol data-podium>
      <li data-ranked="1" data-place="1">
        <a href="https://hentaihere.com/original/76059-big-boobed-wife"><picture><img src="https://hermes.hentai.direct/hentai/cover/76059-4zxg6x5o.jpg" alt=""></picture></a>
        <div><h2><a href="https://hentaihere.com/original/76059-big-boobed-wife">Big Boobed Wife!</a></h2>
        <p>by <a href="https://hentaihere.com/artist/11178-gagarin-kichi">GAGARIN Kichi</a></p>
        <p data-chip-row><a href="https://hentaihere.com/category/34-adult" class="chip chip-accent">Adult</a></p></div>
      </li>
    </ol>
    <nav aria-label="Pages"><span data-no-js>Page 1 of 50</span></nav>
  `;
  const parsedRanking = parseListingHtml(rankingFixture);
  if (
    parsedRanking.items.length !== 1 ||
    parsedRanking.items[0].id !== "76059" ||
    parsedRanking.items[0].title !== "Big Boobed Wife!" ||
    !parsedRanking.items[0].tagIds.includes("34") ||
    parsedRanking.hasNextPage
  ) {
    throw new Error("Expected HentaiHere podium ranking card to parse");
  }

  const detailFixture = `
    <link rel="canonical" href="https://hentaihere.com/original/75875-better-together">
    <h1 id="book-title" title="Better Together">Better Together</h1>
    <p>Issho Ga Ii Ne</p>
    <div data-book-cover><img src="https://hermes.hentai.direct/hentai/cover/75875-vy8r2fk9.jpg"></div>
    <p data-book-rating><b>4.5</b><span>1 rating</span></p>
    <p data-book-numbers>
      <a href="https://hentaihere.com/ranking"><span>Rank today</span> <b>#50</b></a>
      <span><span>Views</span> <b>201</b></span>
      <span><span>Updated</span> <b>3 hours ago</b></span>
    </p>
    <ul aria-label="Tags">
      <li><a href="/category/34-adult" class="chip chip-accent" title="Category">Adult</a></li>
      <li><a href="/content/952-blow-job" class="chip" title="Content">Blow job</a></li>
      <li><a href="/artist/4633-tsubaki-jushiro" class="chip">TSUBAKI Jushiro</a></li>
    </ul>
    <dl aria-label="Details">
      <div><dt>Artist</dt><dd><a href="/artist/4633-tsubaki-jushiro">TSUBAKI Jushiro</a></dd></div>
      <div><dt>Type</dt><dd><a href="/browse/original">Original</a></dd></div>
      <div><dt>Status</dt><dd><a href="/browse/ongoing">Ongoing</a></dd></div>
      <div><dt>Released</dt><dd>2026</dd></div>
    </dl>
    <a href="/reader/75875-better-together/119476/page-1" data-continue-book="75875">Start reading</a>
    <form data-preview><select data-preview-select>
      <option value="119476" data-read="/reader/75875-better-together/119476/page-1" data-added="3 hours ago" selected>Chapter 1 - Better Together (latest)</option>
    </select></form>
  `;
  const detail = parseDetailHtml(detailFixture, "75875");
  const content = toContent(detail, prefs);
  const chapters = toChapters(detail);
  if (
    detail.id !== "75875" ||
    detail.title !== "Better Together" ||
    detail.alternateTitles[0] !== "Issho Ga Ii Ne" ||
    detail.type !== "original" ||
    detail.status !== "Ongoing" ||
    detail.rating !== 4.5 ||
    detail.views !== 201 ||
    detail.rank !== "#50" ||
    detail.artists[0]?.name !== "TSUBAKI Jushiro" ||
    detail.tags.length !== 3 ||
    chapters.length !== 1 ||
    chapters[0].id !== "119476" ||
    chapters[0].number !== 1 ||
    !chapters[0].date
  ) {
    throw new Error("Expected HentaiHere gallery detail parser to work");
  }
  if (
    content.title !== "Better Together" ||
    content.additionalTitles?.[0] !== "Issho Ga Ii Ne" ||
    content.credits?.[0]?.name !== "TSUBAKI Jushiro" ||
    !content.genres?.some((g) => g.title === "Blow job") ||
    !content.properties?.some((s) => s.id === "categories") ||
    content.additionalDetails?.["Status"] !== "Ongoing" ||
    content.chapters?.length !== 1
  ) {
    throw new Error("Expected HentaiHere content mapping to work");
  }

  const readerFixture = `
    <script type="application/json" data-reader-data>{"images":["https://hermes.hentai.direct/hentai/75875/c119476-wbaoyg/0001.webp","https://hermes.hentai.direct/hentai/75875/c119476-wbaoyg/0002.webp"],"title":"Better Together"}</script>
  `;
  const readerData = parseReaderData(readerFixture);
  const pages = readerData ? toChapterPages(readerData) : [];
  if (
    decodeEntities("she&#039;s") !== "she's" ||
    !parseRelativeDate("3 hours ago") ||
    pages.length !== 2 ||
    !pages[0].url?.endsWith("0001.webp")
  ) {
    throw new Error("Expected HentaiHere reader data parser to work");
  }

  console.log("\n2. Testing live catalogue access...");
  try {
    const hentaihere = wrapDelegateWithValidation(
      emulate(HentaiHere),
      "HentaiHere"
    );

    const home = await hentaihere.getHomePage();
    if (
      !home.feeds.some((f) => f.id === "lt") ||
      !home.feeds.some((f) => f.id === "ranking") ||
      !home.feeds.some((f) => f.id === "mv")
    ) {
      throw new Error("Expected HentaiHere home feeds");
    }

    const latest = await hentaihere.getItemList({ key: "lt" }, 1);
    console.log("HentaiHere latest items:", latest.items.length);
    if (latest.items.length === 0) {
      throw new Error("Expected galleries in HentaiHere latest feed");
    }

    const ranking = await hentaihere.getItemList({ key: "ranking" }, 1);
    if (ranking.items.length === 0) {
      throw new Error("Expected galleries in HentaiHere trending feed");
    }

    const mostRead = await hentaihere.getItemList({ key: "mv" }, 1);
    if (mostRead.items.length === 0) {
      throw new Error("Expected galleries in HentaiHere most-read feed");
    }

    const search = await hentaihere.getSearchResults(
      { query: "frieren" },
      1
    );
    if (search.items.length === 0) {
      throw new Error("Expected HentaiHere search results");
    }

    // The latest feed mixes video entries (episodes) with image galleries; the
    // reader test needs one that actually has image chapters.
    const candidates = [
      ...latest.items.slice(0, 5),
      ...mostRead.items.slice(0, 5),
    ];
    let targetId = candidates[0].id;
    let readerChapters = await hentaihere.getChapters(targetId);
    for (const candidate of candidates) {
      const chapters = await hentaihere.getChapters(candidate.id);
      if (chapters.some((chapter) => !chapter.id.startsWith("video:"))) {
        targetId = candidate.id;
        readerChapters = chapters;
        break;
      }
    }
    const direct = await hentaihere.getSearchResults(
      { query: `#${targetId}` },
      1
    );
    if (direct.items.length !== 1 || direct.items[0].id !== targetId) {
      throw new Error("Expected bare gallery ID lookup on HentaiHere");
    }

    const liveContent = await hentaihere.getContent(targetId);
    const imageChapter = readerChapters.find(
      (chapter) => !chapter.id.startsWith("video:")
    );
    if (!liveContent.title || readerChapters.length === 0) {
      throw new Error("Expected HentaiHere content and chapters");
    }
    if (!imageChapter) {
      console.log(
        "Skipping HentaiHere reader checks: every sampled entry is a video."
      );
      return;
    }
    const livePages = await hentaihere.getChapterPages(targetId, imageChapter.id);
    if (livePages.length === 0 || !livePages[0].url) {
      throw new Error("Expected HentaiHere chapter pages");
    }

    const cdn = await fetch(livePages[0].url, {
      method: "HEAD",
      headers: { Referer: "https://hentaihere.com/" },
    });
    if (!cdn.ok || !cdn.headers.get("content-type")?.startsWith("image/")) {
      throw new Error("Expected HentaiHere CDN image to be reachable");
    }
    console.log(
      "HentaiHere gallery:",
      liveContent.title,
      "| pages:",
      livePages.length,
      "| trending:",
      ranking.items.length
    );
  } catch (error) {
    if (!(error instanceof CloudflareError)) throw error;
    console.log(
      "Skipping live HentaiHere tests (Cloudflare challenge):",
      error.resolutionURL
    );
  }
}

runWhenDirect(import.meta.url, testHentaiHere);
