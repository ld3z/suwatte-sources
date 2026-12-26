import emulate from "@suwatte/toolchain/emulator";
import { readSourceVariants } from "@suwatte/toolchain/runtime";
import { wrapDelegateWithValidation } from "@suwatte/toolchain/validate";
import { ContentRating, ContentStatus, ContentType, ReadingMode } from "@suwatte/toolchain";

import Webnex from "../src/sources/webnex";
import { FEEDS } from "../src/sources/webnex/constants";
import {
  cardToItem,
  decodeReaderPages,
  extractReaderCookies,
  loadStreamedHtml,
  parseBrowseHtml,
  parseChapterList,
  parseRelativeDate,
  parseRscChapterList,
  parseSeriesHtml,
  toChapterPages,
  toChapters,
  toContent,
} from "../src/sources/webnex/parsers";
import {
  buildFeedUrl,
  buildSearchUrl,
  extractChapterSlug,
  extractSeriesId,
  parseDeepLink,
} from "../src/sources/webnex/search";
import { Preferences } from "../src/sources/webnex/settings";
import { runWhenDirect } from "./support";

export async function testWebnex(): Promise<void> {
  console.log("\n==================================================");
  console.log("Testing Webnex...");
  console.log("==================================================");

  console.log("\n1. Testing variant metadata, deep links, and URL builders...");
  const variants = readSourceVariants(Webnex as any);
  if (variants.length !== 1 || variants[0].id !== "en.ldez.webnex") {
    throw new Error("Expected a single Webnex variant with id en.ldez.webnex");
  }

  if (
    extractSeriesId("/manga/the-children-of-shiunji-family-le3cv64f8i") !== "le3cv64f8i" ||
    extractSeriesId("https://webnex.cc/manga/7grhs7byoa") !== "7grhs7byoa" ||
    extractSeriesId("/read/le3cv64f8i-uzsefbqa") !== "le3cv64f8i" ||
    extractChapterSlug("/read/le3cv64f8i-uzsefbqa?group=Official") !== "le3cv64f8i-uzsefbqa" ||
    parseDeepLink("https://webnex.cc/manga/bleach-7grhs7byoa")?.kind !== "series" ||
    parseDeepLink("https://webnex.cc/read/7grhs7byoa-6crlnxnn")?.kind !== "chapter" ||
    parseDeepLink("id:7grhs7byoa")?.kind !== "series" ||
    parseDeepLink("regression") !== null
  ) {
    throw new Error("Expected Webnex deep link and ID extraction helpers to match");
  }

  const prefs: Preferences = {
    maxRating: "erotica",
    hiddenKinds: ["manhua"],
    hiddenGenres: ["Horror"],
    hiddenFeeds: [],
    chapterMode: "all",
  };

  const feedUrl = buildFeedUrl(FEEDS[0], 2, prefs, false);
  if (feedUrl !== "/browse?sort=updated&rating=erotica&page=2") {
    throw new Error(`Unexpected feed URL: ${feedUrl}`);
  }
  const safeFeedUrl = buildFeedUrl(FEEDS[0], 1, prefs, true);
  if (safeFeedUrl !== "/browse?sort=updated&rating=safe") {
    throw new Error(`Expected safe mode to clamp feed rating: ${safeFeedUrl}`);
  }

  const searchUrl = buildSearchUrl(
    {
      query: "bleach",
      sort: { key: "popular" },
      filters: {
        kind: { include: ["manga", "manhwa"], exclude: [] },
        genres: { include: ["Action", "Comedy"], exclude: ["Horror"] },
        formats: { include: ["Full Color"], exclude: [] },
        tags: "Swordplay, -Harem",
        match: "any",
        chapters: "50",
        yearFrom: "2000",
        yearTo: "2020",
        author: "Tite Kubo",
      },
    },
    3,
    prefs,
    false
  );
  if (
    !searchUrl.includes("q=bleach") ||
    !searchUrl.includes("kind=manga&kind=manhwa") ||
    !searchUrl.includes("genre=Action&genre=Comedy") ||
    !searchUrl.includes("xgenre=Horror") ||
    !searchUrl.includes("tag=Full%20Color&tag=Swordplay") ||
    !searchUrl.includes("xtag=Harem") ||
    !searchUrl.includes("match=any") ||
    !searchUrl.includes("chapters=50") ||
    !searchUrl.includes("from=2000&to=2020") ||
    !searchUrl.includes("author=Tite%20Kubo") ||
    !searchUrl.includes("page=3")
  ) {
    throw new Error(`Unexpected search URL: ${searchUrl}`);
  }

  console.log("\n2. Testing streamed HTML, browse, series, chapter, and reader parsers...");
  const browseFixture = `
    <div class="sk-card"></div>
    <p class="results-count">59,500 series</p>
    <nav class="page-stepper"><span class="page-stepper-text">1 / 1,653</span></nav>
    <article class="card">
      <a class="card-link" href="/manga/bleach-7grhs7byoa">
        <span class="card-cover"><img src="https://images.webnex.cc/catalog/v1/covers/bleach.webp" class="cover-img"></span>
        <template id="P:1"></template>
      </a>
      <p class="card-meta"><span>Manga</span><span>Ch.686.5</span><time datetime="2026-07-15T07:06:39.000Z">5mo ago</time></p>
    </article>
    <nav class="pagination"><a class="pagination-step" href="/browse?page=2">Next</a></nav>
    <div hidden id="S:1"><h3 class="card-title">Bleach</h3></div>
    <script>$RS("S:1","P:1")</script>
  `;
  const parsedBrowse = parseBrowseHtml(browseFixture);
  const firstItem = parsedBrowse.items[0] ? cardToItem(parsedBrowse.items[0]) : undefined;
  if (
    parsedBrowse.items.length !== 1 ||
    parsedBrowse.total !== 59500 ||
    !parsedBrowse.hasNextPage ||
    firstItem?.id !== "7grhs7byoa" ||
    firstItem?.title !== "Bleach" ||
    firstItem?.subtitle !== "Manga · Ch. 686.5"
  ) {
    throw new Error("Expected Webnex browse parser to resolve streamed cards");
  }

  // Webnex often lists the same series more than once (one entry per source).
  // Titles that differ only by case/punctuation must collapse to one card, and
  // so must cards that reuse the same series id.
  const duplicateBrowseFixture = `
    <p class="results-count">5 series</p>
    <article class="card">
      <a class="card-link" href="/manga/my-s-class-hunters-2021-geunseo-aaaaaaaaaa"></a>
      <h3 class="card-title">My S-Class Hunters (2021 · Geunseo)</h3>
    </article>
    <article class="card">
      <a class="card-link" href="/manga/my-s-class-hunters-2021-geunseo-bbbbbbbbbb"></a>
      <h3 class="card-title">My S-Class Hunters (2021 · Geunseo)</h3>
    </article>
    <article class="card">
      <a class="card-link" href="/manga/my-s-class-hunters-2021-geunseo-cccccccccc"></a>
      <h3 class="card-title">MY S-CLASS HUNTERS 2021 GEUNSEO</h3>
    </article>
    <article class="card">
      <a class="card-link" href="/manga/another-series-aaaaaaaaaa"></a>
      <h3 class="card-title">Another Series</h3>
    </article>
    <article class="card">
      <a class="card-link" href="/manga/another-series-dddddddddd"></a>
      <h3 class="card-title">Another Series</h3>
    </article>
  `;
  const dedupedBrowse = parseBrowseHtml(duplicateBrowseFixture);
  if (
    dedupedBrowse.items.length !== 2 ||
    dedupedBrowse.items[0].id !== "aaaaaaaaaa" ||
    dedupedBrowse.items[1].id !== "dddddddddd"
  ) {
    throw new Error("Expected Webnex browse parser to collapse duplicate series titles");
  }

  const seriesFixture = `
    <link rel="canonical" href="/manga/bleach-7grhs7byoa">
    <article class="series">
      <header class="series-top">
        <div class="cover-stack">
          <span class="cover-stack-peek is-1" style="background-image:url(&quot;https://images.webnex.cc/alt1.webp&quot;)"></span>
          <button class="series-top-cover"><img src="https://images.webnex.cc/main.webp"></button>
        </div>
        <a class="cover-score"><strong>9.5</strong></a>
        <span class="cover-chapters"><strong>721</strong> chapters</span>
        <p class="series-stats"><span title="2,542 views"><strong>2.5K</strong> views</span></p>
        <h1 class="series-title">Bleach</h1>
        <p class="series-credits">
          <span>By <a href="/browse?author=Tite%20Kubo">Tite Kubo</a></span>
          <span>Art by <a href="/browse?artist=Tite%20Kubo">Tite Kubo</a></span>
        </p>
        <div class="series-alt">
          <span class="series-alt-name">ブリーチ</span>
          <span class="series-alt-name">Bleach</span>
        </div>
        <ul class="series-badges">
          <li class="series-badge"><span class="dot"></span>Completed</li>
          <li><a class="series-badge" href="/browse?kind=manga">Manga</a></li>
          <li><a class="series-badge" href="/browse?from=2001&amp;to=2001">2001</a></li>
          <li class="series-badge">Japanese</li>
          <li><a class="series-badge" href="/browse?demographic=shounen">Shounen</a></li>
          <li class="series-badge">Suggestive</li>
        </ul>
        <div class="series-desc"><p>Ichigo Kurosaki gains Soul Reaper powers.</p></div>
        <dl class="detail-list">
          <div class="detail-row"><dt class="detail-label">Genres</dt><dd><a class="chip" href="/browse?genre=Action">Action</a></dd></div>
          <div class="detail-row"><dt class="detail-label">Themes</dt><dd><a class="chip" href="/browse?tag=Supernatural">Supernatural</a></dd></div>
          <div class="detail-row"><dt class="detail-label">Format</dt><dd><a class="chip" href="/browse?tag=Award%20Winning">Award Winning</a></dd></div>
          <div class="detail-row"><dt class="detail-label">Track it on</dt><template id="P:2"></template></div>
        </dl>
      </header>
      <section class="chapters">
        <ol class="ch-list">
          <li class="ch-row">
            <a class="ch-link" href="/read/7grhs7byoa-6crlnxnn">
              <span class="ch-num"><span aria-hidden="true">Ch. </span><span class="visually-hidden">Chapter </span>686</span>
              <span class="ch-title">Death &amp; Strawberry</span>
            </a>
            <div class="ch-meta">
              <div class="ch-sources">
                <button class="ch-source-trigger"><span class="ch-source-name">VIZ Media</span></button>
                <div class="ch-sources-menu">
                  <ul>
                    <li><span class="ch-sources-item is-current"><span class="ch-sources-name">VIZ Media</span></span></li>
                    <li><a class="ch-sources-item" href="/read/7grhs7byoa-v7zvsdvm"><span class="ch-sources-name">MANGA Plus</span><span class="ch-sources-time">2mo ago</span></a></li>
                    <li><a class="ch-sources-item" href="/read/7grhs7byoa-grnx4yaj"><span class="ch-sources-name">Unknown</span><span class="ch-sources-time">1mo ago</span></a></li>
                  </ul>
                </div>
              </div>
              <time class="ch-time" datetime="2026-11-08T09:12:20.000Z">1mo ago</time>
            </div>
          </li>
        </ol>
        <nav class="pagination"><a href="/manga/bleach-7grhs7byoa?page=15#chapters">15</a></nav>
      </section>
    </article>
    <div hidden id="S:2"><dd><a href="https://anilist.co/manga/30012">AniList</a><a href="https://myanimelist.net/manga/12">MAL</a></dd></div>
    <script>$RS("S:2","P:2")</script>
    <script>self.__next_f.push([1,"{\\"genres\\":[\\"Action\\"],\\"tags\\":[\\"Swordplay\\",\\"Shinigami\\"]}"])</script>
  `;

  const parsedSeries = parseSeriesHtml(seriesFixture, "7grhs7byoa");
  const content = toContent(parsedSeries.detail);
  const allChapters = toChapters(parsedSeries.chapters, "all");
  const bestChapters = toChapters(parsedSeries.chapters, "best");

  if (
    parsedSeries.totalChapterPages !== 15 ||
    content.title !== "Bleach" ||
    content.status !== ContentStatus.COMPLETED ||
    content.contentType !== ContentType.MANGA ||
    content.readingMode !== ReadingMode.PAGED_MANGA ||
    content.rating !== ContentRating.SUGGESTIVE ||
    content.additionalTitles?.[0] !== "ブリーチ" ||
    content.artworks?.[0] !== "https://images.webnex.cc/alt1.webp" ||
    content.statistics?.rating !== 9.5 ||
    content.statistics?.views !== 2542 ||
    content.endpoints?.anilist !== "30012" ||
    content.endpoints?.mal !== "12" ||
    !content.properties?.some((s) => s.id === "tags" && s.tags.some((t) => t.title === "Shinigami"))
  ) {
    throw new Error("Expected Webnex series parser and content mapper to decode metadata");
  }

  // Webnex tags one-chapter works as "Oneshot". They must not be flagged as
  // standalone, otherwise the app hides the chapter list for titles like
  // https://webnex.cc/manga/ajisai-no-chiru-koro-ni-44d1ygyxiy.
  const oneshotContent = toContent({
    ...parsedSeries.detail,
    formats: ["Oneshot"],
    chapterCount: 1,
  });
  if (oneshotContent.isStandalone !== undefined) {
    throw new Error("Expected Webnex one-shot titles to keep the chapter list visible");
  }

  if (
    allChapters.length !== 3 ||
    allChapters[0].id !== "7grhs7byoa-6crlnxnn" ||
    allChapters[0].number !== 686 ||
    allChapters[0].providers?.[0]?.name !== "VIZ Media" ||
    allChapters[1].providers?.[0]?.name !== "MANGA Plus" ||
    allChapters[2].providers !== undefined ||
    bestChapters.length !== 1
  ) {
    throw new Error("Expected Webnex chapter parser to support all/best group modes");
  }

  const rscChaptersFixture = [
    `47:["$","ol",null,{"className":"ch-list","children":[["$","li","number:470",{"className":"ch-row","children":[["$","$L49",null,{"className":"ch-link","href":"/read/so9n2bkp9k-8xsarrkg","children":[["$","span",null,{"className":"ch-num","children":[["$","span",null,{"aria-hidden":"true","children":"Ch. "}],["$","span",null,{"className":"visually-hidden","children":"Chapter "}],"470"]}],["$","span",null,{"className":"ch-title","children":"Bobbidi's Revenge!!"}]]}],["$","div",null,{"className":"ch-meta","children":[["$","$L58",null,{"current":{"href":"/read/so9n2bkp9k-8xsarrkg","name":"MANGA Plus","time":"1mo ago"},"choices":[{"href":"/read/so9n2bkp9k-174cuval","name":"Unknown","time":"2mo ago"}]}],["$","time",null,{"className":"ch-time","dateTime":"2026-10-31T02:39:24.000Z","children":"1mo ago"}]]}]]}],"$L5e"]}]`,
    `5e:["$","li","number:469",{"className":"ch-row","children":[["$","$L49",null,{"className":"ch-link","href":"/read/so9n2bkp9k-pj3y9b3w","children":[["$","span",null,{"className":"ch-num","children":[["$","span",null,{"aria-hidden":"true","children":"Ch. "}],"469"]}]]}],["$","div",null,{"className":"ch-meta","children":[["$","span",null,{"className":"ch-source ch-credit","children":[["$","span",null,{"className":"ch-credit-group","children":"VIZ Media"}]]}],["$","time",null,{"className":"ch-time","dateTime":"2026-10-30T02:39:24.000Z","children":"1mo ago"}]]}]]}]`,
    `8d:["$","nav",null,{"className":"pagination","children":[["$","a",null,{"href":"/manga/so9n2bkp9k?page=12","children":"12"}]]}]`,
  ].join("\n");
  const rscParsed = parseRscChapterList(rscChaptersFixture);
  if (
    rscParsed.totalChapterPages !== 12 ||
    rscParsed.chapters.length !== 2 ||
    rscParsed.chapters[0].number !== 470 ||
    rscParsed.chapters[0].title !== "Bobbidi's Revenge!!" ||
    rscParsed.chapters[0].uploads.length !== 2 ||
    rscParsed.chapters[0].uploads[0].group !== "MANGA Plus" ||
    rscParsed.chapters[0].uploads[1].slug !== "so9n2bkp9k-174cuval" ||
    rscParsed.chapters[0].uploads[1].group !== undefined ||
    rscParsed.chapters[1].number !== 469 ||
    rscParsed.chapters[1].uploads[0].group !== "VIZ Media"
  ) {
    throw new Error("Expected Webnex RSC chapter parser to decode inline and deferred rows");
  }

  // Single-chapter works carry "Oneshot" or a bare "Chapter" in the number slot;
  // both must be numbered 1 so the app lists them like any other chapter.
  for (const label of ["Oneshot", "Chapter"]) {
    const oneshotHtml = `
      <ol class="ch-list">
        <li class="ch-row">
          <a class="ch-link" href="/read/44d1ygyxiy-lmx9ba0g">
            <span class="ch-num">${label}</span>
          </a>
        </li>
      </ol>
    `;
    const oneshotParsed = parseChapterList(loadStreamedHtml(oneshotHtml));
    if (
      oneshotParsed.chapters.length !== 1 ||
      oneshotParsed.chapters[0].number !== 1
    ) {
      throw new Error(`Expected SSR one-shot chapter labeled "${label}" to be numbered 1`);
    }

    const oneshotRsc = `47:["$","ol",null,{"className":"ch-list","children":[["$","li",null,{"className":"ch-row","children":[["$","a",null,{"className":"ch-link","href":"/read/44d1ygyxiy-lmx9ba0g","children":[["$","span",null,{"className":"ch-num","children":"${label}"}]]}]]}]]}]`;
    const oneshotRscParsed = parseRscChapterList(oneshotRsc);
    if (
      oneshotRscParsed.chapters.length !== 1 ||
      oneshotRscParsed.chapters[0].number !== 1
    ) {
      throw new Error(`Expected RSC one-shot chapter labeled "${label}" to be numbered 1`);
    }
  }

  // Captured `/read/<slug>/open` script: verifies every transform op without eval.
  const openScript = `(function(){var fdik=document.createElement("p"),rlyo=document.createElement("a"),shw,eyt="",uta="215_2d7_220_220_24g_203_23c_22d_219_288_2c7_2c8_1h8_29h_27h_28g_240_22f_2d5_25g_24c_22c_207_245_26f_238_26h_2bh_263_201_284_22e_253_229_212_282_24b_2b3_2c3_2d0_21b_2c1_242_28g_216_209_29c_28f_296_2c9_235_28c_286_2cd_209_250_2d3_25h_2c3_24f_241_2ba_245_269_2cf_24h_2ac_273_1hc_2c0_21h_212_239_26g_22h_24f_221_2c8_22a_206_284_29e_23f_2cb_1hf_233_298_2b7_243_2c4_2b3_2c0_24b_273_25e_296_225_23c_2ba_2b4_2ac_2c6_20b_234_2a0_25a_2af_229_231_1h6_296_2ab_22g_202_2c1_257_2aa_210_2bc_291_223_1he_2ag_292_205_2b8_20d_2ag_291_1hb_24d_288_206_24g_2bd_296_290".split("_").map(function(v){return parseInt(v,18)-635});rlyo.href="/ghzj/gjmyj/../pta";fdik.innerHTML="&#116;&#111;&#x65;<u>&#120;&#111;&#105;&#100;&#x70;&#113;&#108;&#120;</u>";for(shw=0;shw<uta.length;shw++)uta[shw]^=fdik.textContent.charCodeAt(shw%11)^rlyo.pathname.charCodeAt(shw%9);for(shw=0;shw<uta.length;shw++)uta[shw]=uta[shw]+103&255;for(shw=0;shw<uta.length;shw++)uta[shw]^=37;for(shw=uta.length;shw--;)uta[shw]=(uta[shw]>>1|uta[shw]<<7)&255;for(shw=0;shw<uta.length;shw++)uta[shw]^=shw*185&255;uta.reverse();for(shw=uta.length;shw--;)uta[shw]=(uta[shw]>>2|uta[shw]<<6)&255;for(shw=0;shw<uta.length;shw++)eyt+=String.fromCharCode(uta[shw]);document.cookie=eyt})();(function(){var vrch=document.createElement("i"),lo=document.createElement("a"),irx,vpg="",uvp="1d6_1dc_139_125_154_145_1d1_15f_1d3_1a6_17h_19g_18j_13e_1d8_125_1dg_186_159_1c9_1bb_1b7_156_13d_165_149_13f_12i_1bh_1bd_144_165_184_1a6_15j_1d4_178_149_18i_12c_19b_155_1b4_18b_139_179_1a5_16e_1dc_16a_15d_1c4_1ag_1ee_131_1c0_199_144_1a4_12h_19e_189_18f_137_1e5_16i_19b_128_1eg_1a5_129_18a_133_16i_13h_1bi_122_17c_1e0_125_1ad_13g_18b_123_123_14h_1a1_1c1_16d_181_1b0_1a1_137_142_1ci_1de_16i_1dc_15d_12h_1ee_150_19i_139_19a_16i_1ah".split("_").map(function(v){return parseInt(v,20)-442});lo.href="/uhqu/uynww/../xno";vrch.innerHTML="&#x6d;&#x62;&#x78;<u>&#110;&#114;&#x78;&#x77;&#x6c;&#x75;</u>";for(irx=0;irx<uvp.length;irx++)uvp[irx]^=vrch.textContent.charCodeAt(irx%9)^lo.pathname.charCodeAt(irx%9);uvp.reverse();uvp.reverse();for(irx=0;irx<uvp.length;irx++)uvp[irx]=uvp[irx]+6&255;for(irx=uvp.length;irx--;)uvp[irx]=(uvp[irx]>>6|uvp[irx]<<2)&255;for(irx=0;irx<uvp.length;irx++)uvp[irx]=uvp[irx]+240&255;for(irx=uvp.length-1;irx>0;irx--)uvp[irx]^=uvp[irx-1];uvp[0]^=70;for(irx=0;irx<uvp.length;irx++)uvp[irx]^=irx*144&255;for(irx=0;irx<uvp.length;irx++)uvp[irx]^=163;for(irx=0;irx<uvp.length;irx++)vpg+=String.fromCharCode(uvp[irx]);document.cookie=vpg})();`;
  const readerCookies = extractReaderCookies(openScript);
  if (
    readerCookies.length !== 2 ||
    readerCookies[0].name !== "wnx_reader_v3" ||
    !readerCookies[0].value.includes(".") ||
    readerCookies[1].name !== "wnx_web" ||
    !readerCookies[1].value.includes(".")
  ) {
    throw new Error(
      `Expected Webnex reader cookie decoder to extract wnx_reader_v3 and wnx_web, got ${JSON.stringify(readerCookies)}`
    );
  }

  // Round-trip test for v3 `{ s, d }` page-list decoder (FNV-1a + Mulberry32).
  const samplePages = [
    "https://images.webnex.cc/catalog/v1/chapter-pages/01.webp",
    "/api/image/official/token123/001.webp",
  ];
  const sampleReadPath = "/read/abcde12345-xyz67890";
  const sampleSeed = "seed123";
  const encodeV3 = (urls: string[], seed: string, readPath: string): string => {
    const key = `${seed}|${readPath}`;
    let h = 0x811c9dc5;
    for (let i = 0; i < key.length; i++) {
      h = Math.imul(h ^ key.charCodeAt(i), 0x1000193) >>> 0;
    }
    const raw = Buffer.from(JSON.stringify(urls), "utf8");
    for (let i = 0; i < raw.length; i++) {
      h = (h + 0x6d2b79f5) >>> 0;
      let e = Math.imul(h ^ (h >>> 15), 1 | h);
      e = (e + Math.imul(e ^ (e >>> 7), 61 | e)) ^ e;
      raw[i] ^= ((e ^ (e >>> 14)) >>> 0) & 255;
    }
    return raw.toString("base64");
  };
  const decodedV3 = decodeReaderPages(
    { v: 3, s: sampleSeed, d: encodeV3(samplePages, sampleSeed, sampleReadPath) },
    sampleReadPath
  );
  const decodedPlain = decodeReaderPages({ pages: samplePages }, sampleReadPath);
  const pages = toChapterPages(decodedV3.pages);
  if (
    decodedV3.pages.length !== 2 ||
    decodedPlain.pages.length !== 2 ||
    !parseRelativeDate("3h ago") ||
    loadStreamedHtml(browseFixture)(".sk-card").length !== 0 ||
    pages.length !== 2 ||
    pages[1].url !== "https://webnex.cc/api/image/official/token123/001.webp"
  ) {
    throw new Error("Expected Webnex reader cookie and page decoders to work");
  }

  console.log("\n3. Testing live Webnex catalogue, chapters, and reader...");
  try {
    const webnex = wrapDelegateWithValidation(emulate(Webnex), "Webnex");

    const home = await webnex.getHomePage();
    if (!home.feeds.some((f) => f.id === "latest") || !home.feeds.some((f) => f.id === "popular")) {
      throw new Error("Expected Webnex home feeds");
    }

    const latest = await webnex.getItemList({ key: "latest" }, 1);
    if (latest.items.length === 0 || latest.isLastPage) {
      throw new Error("Expected paginated items in Webnex latest feed");
    }
    console.log("Latest feed page 1:", latest.items.length, "items, total:", latest.total);

    const filters = await webnex.getSearchFilters();
    const sorts = await webnex.getSortOptions();
    if (filters.length < 10 || sorts.options.length < 5) {
      throw new Error("Expected Webnex search filters and sort options");
    }

    const search = await webnex.getSearchResults(
      {
        query: "bleach",
        filters: { kind: { include: ["manga"], exclude: [] } },
      },
      1
    );
    if (search.items.length === 0) {
      throw new Error("Expected Webnex search results for 'bleach'");
    }

    const deepLinkResult = await webnex.getSearchResults(
      { query: "https://webnex.cc/manga/the-children-of-shiunji-family-le3cv64f8i" },
      1
    );
    if (deepLinkResult.items.length !== 1 || deepLinkResult.items[0].id !== "le3cv64f8i") {
      throw new Error("Expected Webnex deep link lookup to resolve series");
    }

    const destination = await webnex.handleURL(
      "https://webnex.cc/read/le3cv64f8i-uzsefbqa"
    );
    if (!destination || !("chapter" in destination)) {
      throw new Error("Expected handleURL to resolve reader links to ChapterDestination");
    }

    // Test a live series with moderate chapter count (1-2 pages)
    const targetId = "le3cv64f8i";
    const liveContent = await webnex.getContent(targetId);
    const liveChapters = await webnex.getChapters(targetId);
    if (!liveContent.title || liveChapters.length === 0) {
      throw new Error("Expected live Webnex content and chapters");
    }

    const livePages = await webnex.getChapterPages(targetId, liveChapters[0].id);
    if (livePages.length === 0 || !livePages[0].url) {
      throw new Error("Expected live Webnex chapter pages");
    }

    const imgCheck = await fetch(livePages[0].url, {
      method: "GET",
      headers: { Referer: "https://webnex.cc/" },
    });
    const imgBytes = await imgCheck.arrayBuffer();
    if (
      !imgCheck.ok ||
      !imgCheck.headers.get("content-type")?.startsWith("image/") ||
      imgBytes.byteLength === 0
    ) {
      throw new Error(
        `Expected Webnex page image to be reachable (status=${imgCheck.status})`
      );
    }

    // Also test an official proxied chapter (/api/image/official/...)
    const officialPages = await webnex.getChapterPages("7grhs7byoa", "7grhs7byoa-6crlnxnn");
    if (officialPages.length === 0 || !officialPages[0].url) {
      throw new Error("Expected official proxied Webnex chapter pages");
    }
    const officialImg = await fetch(officialPages[0].url, {
      method: "GET",
      headers: { Referer: "https://webnex.cc/" },
    });
    const officialBytes = await officialImg.arrayBuffer();
    if (
      !officialImg.ok ||
      !officialImg.headers.get("content-type")?.startsWith("image/") ||
      officialBytes.byteLength === 0
    ) {
      throw new Error(
        `Expected official Webnex image to be reachable (status=${officialImg.status})`
      );
    }

    const settings = await webnex.getSettingsPage();
    if (!settings || settings.sections.length < 2) {
      throw new Error("Expected Webnex settings form");
    }

    console.log(
      "Live Webnex series:",
      liveContent.title,
      "| chapters:",
      liveChapters.length,
      "| pages:",
      livePages.length,
      "| official pages:",
      officialPages.length
    );
  } catch (error) {
    if (!(error instanceof CloudflareError)) throw error;
    console.log(
      "Skipping live Webnex tests (Cloudflare challenge):",
      error.resolutionURL
    );
  }
}

runWhenDirect(import.meta.url, testWebnex);
