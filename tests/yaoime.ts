import emulate from "@suwatte/toolchain/emulator";
import { Chapter, ContentType } from "@suwatte/toolchain";
import YaoiMe from "../src/sources/yaoime";
import { aesGcmDecrypt, decryptPageList } from "../src/sources/yaoime/crypto";
import { parseChapterLabel, parseChapters as parseYaoiMeChapters, parseDeepLinkId as parseYaoiMeLink, parseSealKey } from "../src/sources/yaoime/parsers";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { wrapDelegateWithValidation } from "@suwatte/toolchain/validate";
import { runWhenDirect } from "./support";

function assertNoDuplicateChapters(chapters: Chapter[]): void {
  const ids = new Set(chapters.map((c) => c.id));
  const numbers = new Set(chapters.filter((c) => c.number > 0).map((c) => c.number));
  const titles = new Set(chapters.map((c) => c.title));
  if (
    ids.size !== chapters.length ||
    numbers.size !== chapters.filter((c) => c.number > 0).length ||
    titles.size !== chapters.length
  ) {
    throw new Error("Expected yaoi.me chapter list to have no duplicate ids, numbers, or titles");
  }
  for (const chapter of chapters) {
    const providers = chapter.providers ?? [];
    if (providers.length > 1) {
      throw new Error(`Expected at most one provider on chapter ${chapter.id}`);
    }
    const providerIds = new Set(providers.map((p) => p.id));
    const providerNames = new Set(providers.map((p) => p.name.toLowerCase()));
    if (providerIds.size !== providers.length || providerNames.size !== providers.length) {
      throw new Error(`Expected unique scanlation groups on chapter ${chapter.id}`);
    }
    for (const provider of providers) {
      const urls = new Set(provider.links.map((l) => l.url));
      if (urls.size !== provider.links.length) {
        throw new Error(`Expected unique read links for ${provider.name} on ${chapter.id}`);
      }
    }
  }
}

export async function testYaoiMe(): Promise<void> {
  console.log("\n==================================================");
  console.log("Testing yaoi.me...");
  console.log("==================================================");

  console.log("\n1. Testing parsers...");
  if (
    parseYaoiMeLink("https://yaoi.me/series/3579/ten-count") !== "3579" ||
    parseYaoiMeLink("https://yaoi.me/chapter/183541/5169709") !== "chapter:183541/5169709"
  ) {
    throw new Error("Expected yaoi.me series and chapter links to resolve");
  }
  const ch48 = parseChapterLabel("Vol.6 Ch.48");
  const extra = parseChapterLabel("Kurose and Shirotani");
  if (ch48.number !== 48 || ch48.volume !== 6 || extra.number !== 0) {
    throw new Error("Expected yaoi.me chapter labels to parse volume and number");
  }
  const flight = JSON.stringify({
    groups: [
      {
        key: "n:1",
        label: "Vol.1 Ch.1",
        num: 1,
        createdAt: 1519516800000,
        variants: [{ id: 5169709, s: 183541, lang: "en" }],
      },
      {
        key: "n:2",
        label: "Vol.1 Ch.2",
        num: 2,
        createdAt: 1519603200000,
        variants: [
          { id: 11, s: 183541, lang: "en" },
          { id: 12, s: 3579, lang: "en" },
        ],
      },
    ],
    sources: { "183541": "kagane", "3579": "mangaball" },
  });
  const flightHtml = `<script>self.__next_f.push([1,${JSON.stringify(flight)}])</script>`;
  const parsedGroups = parseYaoiMeChapters(flightHtml);
  if (
    parsedGroups.length !== 2 ||
    parsedGroups[0].id !== "183541/5169709" ||
    parsedGroups[0].number !== 1 ||
    parsedGroups[0].title !== "Vol.1 Ch.1" ||
    !(parsedGroups[0].date instanceof Date) ||
    parsedGroups[1].id !== "183541/11" ||
    parsedGroups[1].number !== 2 ||
    parsedGroups[1].title !== "Vol.1 Ch.2" ||
    parsedGroups[1].providers?.length !== 1 ||
    parsedGroups[1].providers[0].name !== "Kagane"
  ) {
    throw new Error("Expected one yaoi.me chapter per group with dates, titles, and one provider");
  }
  const duplicateFlight = JSON.stringify({
    groups: [
      {
        key: "n:2",
        label: "Ch.2",
        num: 2,
        numReal: 1,
        createdAt: 1519603200000,
        variants: [{ id: 11, s: 183541, lang: "en" }],
      },
      {
        key: "i:3579:12",
        label: "Preview",
        num: 2,
        numReal: 1,
        extra: true,
        createdAt: 1519603200000,
        variants: [{ id: 12, s: 3579, lang: "en" }],
      },
      {
        key: "e::official:2.5",
        label: "Bonus",
        num: 1,
        numReal: 0,
        extra: true,
        after: 2,
        createdAt: 1519603200000,
        variants: [{ id: 13, s: 183541, lang: "en" }],
      },
      {
        key: "e::official:1.5",
        label: "Bonus",
        num: 2,
        numReal: 0,
        extra: true,
        after: 1,
        createdAt: 1519516800000,
        variants: [{ id: 14, s: 183541, lang: "en" }],
      },
    ],
    sources: { "183541": "kagane", "3579": "mangaball" },
  });
  const deduped = parseYaoiMeChapters(
    `<script>self.__next_f.push([1,${JSON.stringify(duplicateFlight)}])</script>`
  );
  if (
    deduped.length !== 3 ||
    deduped[0].title !== "Ch.2" ||
    deduped[0].providers?.length !== 1 ||
    deduped[0].providers[0].name !== "Kagane" ||
    deduped[1].title !== "Bonus (after Ch.2)" ||
    deduped[2].title !== "Bonus (after Ch.1)" ||
    new Set(deduped.map((c) => c.id)).size !== deduped.length ||
    new Set(deduped.filter((c) => c.number > 0).map((c) => c.number)).size !==
      deduped.filter((c) => c.number > 0).length
  ) {
    throw new Error("Expected yaoi.me to dedupe colliding chapters and label generic extras");
  }
  const providerFlight = JSON.stringify({
    groups: [
      {
        key: "n:1",
        label: "Ch.1",
        num: 1,
        numReal: 1,
        createdAt: 1519516800000,
        variants: [
          { id: 1, s: 46774, lang: "en", nPages: 20 },
          { id: 2, s: 46791, lang: "en", nPages: 99 },
          { id: 3, s: 3579, lang: "en", nPages: 20 },
          { id: 4, s: 3579, lang: "en", nPages: 30 },
        ],
      },
    ],
    sources: { "46774": "mangak", "46791": "mangak", "3579": "mangaball" },
  });
  const [providerChapter] = parseYaoiMeChapters(
    `<script>self.__next_f.push([1,${JSON.stringify(providerFlight)}])</script>`
  );
  if (
    providerChapter.providers?.length !== 1 ||
    providerChapter.providers[0].name !== "Mangak" ||
    providerChapter.providers[0].links.length !== 1 ||
    providerChapter.providers[0].links[0].url !== "https://yaoi.me/chapter/46774/1"
  ) {
    throw new Error("Expected a single provider matching the chapter's chosen upload");
  }
  assertNoDuplicateChapters([providerChapter]);
  const sealScript =
    '"use strict";e.s(["sealKey",0,()=>[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32]])';
  if (parseSealKey(sealScript) !== "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20") {
    throw new Error("Expected yaoi.me sealKey bytes from the reader script");
  }
  const maskedSealScript =
    '"use strict";let t=[1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],a=e=>Uint8Array.from(e,(e,a)=>e^t[a]);e.s(["O",0,()=>a([3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3])],123)';
  if (parseSealKey(maskedSealScript) !== "0202020202020202020202020202020202020202020202020202020202020202") {
    throw new Error("Expected yaoi.me sealKey bytes from a masked reader script");
  }

  console.log("\n1b. Testing AES-GCM page-list decryption...");
  emulate(YaoiMe);
  const seed = randomBytes(32);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const plain = Buffer.from(JSON.stringify({ p: ["hash-one", "hash-two"] }));
  const aesKey = createHash("sha256").update(Buffer.concat([seed, salt])).digest();
  const cipher = createCipheriv("aes-256-gcm", aesKey, iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const sealed = Buffer.concat([salt, iv, encrypted, cipher.getAuthTag()]).toString("base64url");
  const opened = aesGcmDecrypt(aesKey, iv, Buffer.concat([encrypted, cipher.getAuthTag()]));
  if (Buffer.from(opened).toString() !== plain.toString()) {
    throw new Error("Expected AES-GCM decryption to match node:crypto");
  }
  const fromList = decryptPageList(sealed, seed.toString("hex"));
  if (fromList.join() !== "hash-one,hash-two") {
    throw new Error(`Expected sealed page hashes, got ${fromList.join()}`);
  }

  console.log("\n2. Testing live catalogue access...");
  try {
    const yaoime = wrapDelegateWithValidation(emulate(YaoiMe), "yaoi.me");
    const yaoiHome = await yaoime.getHomePage();
    for (const feed of yaoiHome.feeds) {
      const list = await yaoime.getItemList({ key: feed.id }, 1);
      console.log(` - ${feed.id}: ${list.items.length} items`);
      if (list.items.length === 0) {
        throw new Error(`Expected items in yaoi.me feed '${feed.id}'`);
      }
    }

    console.log("\n3. Testing getSearchResults (keyword, filters & deep link)...");
    const yaoiSearch = await yaoime.getSearchResults({ query: "ten count" }, 1);
    console.log("Keyword hits:", yaoiSearch.items.map((i) => i.title).slice(0, 3));
    if (!yaoiSearch.items.some((i) => i.id === "3579")) {
      throw new Error("Expected '3579' (Ten Count) in yaoi.me keyword results");
    }
    const yaoiFiltered = await yaoime.getSearchResults(
      { filters: { types: { include: ["manga"] }, status: { include: ["completed"] } } },
      1
    );
    console.log("Filtered hits:", yaoiFiltered.items.length);
    if (yaoiFiltered.items.length === 0) {
      throw new Error("Expected filtered yaoi.me results");
    }
    const yaoiDeepLink = await yaoime.getSearchResults(
      { query: "https://yaoi.me/series/3579/ten-count" },
      1
    );
    if (yaoiDeepLink.items[0]?.id !== "3579") {
      throw new Error("Expected yaoi.me deep link to resolve to Ten Count");
    }

    console.log("\n4. Testing getContent ('3579' - Ten Count)...");
    const tenCount = await yaoime.getContent("3579");
    console.log("Content:", {
      title: tenCount.title,
      contentType: tenCount.contentType,
      status: tenCount.status,
      genres: tenCount.genres?.map((g) => g.title),
      credits: tenCount.credits,
    });
    if (tenCount.title !== "Ten Count" || tenCount.contentType !== ContentType.MANGA) {
      throw new Error("Expected Ten Count as a MANGA");
    }

    console.log("\n5. Testing getChapters & getChapterPages...");
    const tenCountChapters = await yaoime.getChapters("3579");
    const numbered = tenCountChapters.find((c) => c.number === 1);
    console.log(
      "Chapters:",
      tenCountChapters.length,
      "| latest:",
      tenCountChapters[0]?.title ?? tenCountChapters[0]?.number,
      "| chapter 1:",
      numbered?.id
    );
    if (
      tenCountChapters.length < 40 ||
      !numbered ||
      !tenCountChapters.every((c) => c.title && c.date instanceof Date)
    ) {
      throw new Error("Expected dated, titled Ten Count chapters including chapter 1");
    }
    assertNoDuplicateChapters(tenCountChapters);
    const honeyTrouble = await yaoime.getChapters("198838");
    assertNoDuplicateChapters(honeyTrouble);
    const webtoonXComix = await yaoime.getChapters("214667");
    console.log(
      "Webtoon X Comix chapters:",
      webtoonXComix.map((c) => ({ title: c.title, date: c.date?.toISOString(), providers: c.providers?.length }))
    );
    if (
      webtoonXComix.length !== 3 ||
      !webtoonXComix.every((c) => c.title && c.date instanceof Date)
    ) {
      throw new Error("Expected Webtoon X Comix to expose its 3 chapters with dates and titles");
    }
    assertNoDuplicateChapters(webtoonXComix);
    const yaoiPages = await yaoime.getChapterPages("3579", numbered.id);
    console.log("Pages:", yaoiPages.length, "| first:", yaoiPages[0]?.url);
    if (yaoiPages.length === 0 || !yaoiPages[0]?.url?.includes("/i/p/")) {
      throw new Error("Expected yaoi.me chapter pages");
    }
  } catch (error) {
    if (!(error instanceof CloudflareError)) throw error;
    console.log("Skipping live yaoi.me tests (Cloudflare challenge):", error.resolutionURL);
  }
}

runWhenDirect(import.meta.url, testYaoiMe);
