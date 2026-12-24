import {
  AcquisitionFormat,
  Chapter,
  Content,
  ContentRating,
  ContentScore,
  ContentStatus,
  ContentType,
  Credit,
  Item,
  PagedItemList,
  Tag,
  TagSection,
  WebLink,
} from "@suwatte/toolchain";

import { PAGE_LIMIT } from "./constants";
import {
  BunkobonBookSummary,
  BunkobonCatalogItem,
  BunkobonCatalogResponse,
  BunkobonCollection,
  BunkobonLang,
  BunkobonRecentResponse,
  BunkobonSeriesResponse,
} from "./types";
import {
  bookCoverUrl,
  bookWebUrl,
  collectionLabel,
  encodeContentId,
  epubDownloadUrl,
  formatFacetLabel,
  isBunkobonLang,
  langToIso,
  nonEmpty,
  parseCompactDate,
  sanitizeEpubFileName,
  seriesCoverUrl,
  seriesWebUrl,
} from "./utils";

const MATURE_GENRES = new Set(["hentai", "adult", "smut"]);
const SUGGESTIVE_GENRES = new Set(["ecchi"]);

// ================================ Listings ================================

export function toCatalogItem(entry: BunkobonCatalogItem): Item {
  const lang: BunkobonLang = isBunkobonLang(entry.lang) ? entry.lang : "en";
  return {
    id: encodeContentId(lang, entry.ranobedbId),
    title: entry.title,
    subtitle: collectionLabel(lang),
    coverImage: seriesCoverUrl(entry.ranobedbId),
    webUrl: seriesWebUrl(entry.ranobedbId, lang),
    rating: parseRatingFromNames(entry.genres ?? []),
  };
}

export function parseCatalogResponse(
  data: BunkobonCatalogResponse,
  page: number
): PagedItemList {
  const rawItems = Array.isArray(data.items) ? data.items : [];
  const limit = data.limit > 0 ? data.limit : PAGE_LIMIT;
  const total = typeof data.total === "number" ? data.total : rawItems.length;
  const offset = typeof data.offset === "number" ? data.offset : (page - 1) * limit;

  return {
    items: rawItems.map(toCatalogItem),
    total,
    isLastPage: offset + rawItems.length >= total || rawItems.length < limit,
  };
}

/**
 * Turns `/api/recent` upload entries into a deduplicated, paginated series list
 * sorted by most recent upload timestamp first.
 */
export function parseRecentResponse(
  data: BunkobonRecentResponse,
  collection: BunkobonCollection,
  page: number
): PagedItemList {
  const uploads = Object.values(data.uploads ?? {})
    .filter((u) => typeof u.series_id === "number" && isBunkobonLang(u.lang))
    .filter((u) => collection === "all" || u.lang === collection)
    .sort((a, b) => parseIsoTime(b.uploaded_at) - parseIsoTime(a.uploaded_at));

  const seen = new Set<string>();
  const allItems: Item[] = [];

  for (const upload of uploads) {
    const id = encodeContentId(upload.lang, upload.series_id);
    if (seen.has(id)) continue;
    seen.add(id);

    const seriesTitle = deriveSeriesTitleFromUpload(upload.title, upload.filename);
    const volumeLabel = upload.volume ? `Vol. ${upload.volume.replace(/^0+(?=\d)/, "")}` : undefined;
    const subtitle = [collectionLabel(upload.lang), volumeLabel]
      .filter(Boolean)
      .join(" · ");

    allItems.push({
      id,
      title: seriesTitle || `Series #${upload.series_id}`,
      subtitle: subtitle || undefined,
      coverImage: seriesCoverUrl(upload.series_id),
      webUrl: seriesWebUrl(upload.series_id, upload.lang),
      rating: ContentRating.EVERYONE,
    });
  }

  const start = Math.max(0, (page - 1) * PAGE_LIMIT);
  const pageItems = allItems.slice(start, start + PAGE_LIMIT);

  return {
    items: pageItems,
    total: allItems.length,
    isLastPage: start + PAGE_LIMIT >= allItems.length,
  };
}

function parseIsoTime(value?: string): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return isNaN(parsed) ? 0 : parsed;
}

/** Strips trailing volume markers from an upload title when `/api/recent` only carries volume titles. */
function deriveSeriesTitleFromUpload(title?: string, filename?: string): string {
  const raw = (title || filename?.replace(/\.epub$/i, "").replace(/\s*\[[^\]]+\]\s*$/, "") || "").trim();
  if (!raw) return "";
  return raw
    .replace(/\s*[-:–—,]?\s*(?:Vol(?:ume)?\.?\s*\d+(?:\.\d+)?)\s*$/i, "")
    .trim() || raw;
}

// ================================ Content =================================

export function toContent(
  series: BunkobonSeriesResponse,
  lang: BunkobonLang
): Content {
  const title = series.title || series.title_orig || `Series #${series.id}`;
  const webUrl = seriesWebUrl(series.id, lang);
  const status = parseStatus(series.publication_status);
  const books = Array.isArray(series.books) ? series.books : [];

  const genreTags: Tag[] = [];
  const otherTags: Tag[] = [];
  for (const tag of series.tags ?? []) {
    if (!tag.name) continue;
    const mapped: Tag = {
      id: tag.name.toLowerCase(),
      title: formatFacetLabel(tag.name),
    };
    if (tag.ttype === "genre") {
      genreTags.push(mapped);
    } else {
      otherTags.push(mapped);
    }
  }

  const properties: TagSection[] = [];
  if (otherTags.length > 0) {
    properties.push({ id: "tags", title: "Tags", tags: otherTags });
  }

  const publisherTags = parsePublishers(series, lang);
  if (publisherTags.length > 0) {
    properties.push({ id: "publishers", title: "Publishers", tags: publisherTags });
  }

  const ratingScore =
    typeof series.rating?.score === "number" && series.rating.score > 0
      ? Number(series.rating.score.toFixed(2))
      : undefined;

  const scores: ContentScore[] = ratingScore
    ? [
        {
          title: "RanobeDB",
          value: ratingScore,
          maximum: 10,
          url: `https://ranobedb.org/series/${series.id}`,
        },
      ]
    : [];

  const details: Record<string, string> = {
    Edition: collectionLabel(lang),
  };
  if (series.availableLanguages && series.availableLanguages.length > 1) {
    details["Available Editions"] = series.availableLanguages
      .map(collectionLabel)
      .join(", ");
  }
  const startDate = parseCompactDate(series.c_start_date ?? series.start_date);
  if (startDate) {
    details["First Published"] = String(startDate.getUTCFullYear());
  }

  const endpoints: Record<string, string> = {};
  if (series.anilist_id) endpoints["anilist"] = String(series.anilist_id);
  if (series.mal_id) endpoints["mal"] = String(series.mal_id);

  return {
    title,
    coverImage: seriesCoverUrl(series.id),
    webUrl,
    rating: parseRatingFromNames(genreTags.map((g) => g.id)),
    status,
    contentType: ContentType.NOVEL,
    // Do not mark single-volume works as standalone: the app hides the chapter
    // list for standalone entries, which makes the volume disappear entirely.
    summary: parseSummary(series, lang),
    additionalTitles: nonEmpty(parseAdditionalTitles(series, title)),
    additionalDetails: details,
    credits: nonEmpty(parseCredits(series, lang)),
    genres: nonEmpty(genreTags),
    properties: nonEmpty(properties),
    scores: nonEmpty(scores),
    statistics: ratingScore ? { rating: ratingScore } : undefined,
    endpoints: Object.keys(endpoints).length > 0 ? endpoints : undefined,
    links: parseLinks(series, webUrl),
  };
}

function parseSummary(
  series: BunkobonSeriesResponse,
  lang: BunkobonLang
): string | undefined {
  const candidates =
    lang === "jp"
      ? [
          series.book_description?.description_ja,
          series.description,
          series.book_description?.description,
        ]
      : [
          series.description,
          series.book_description?.description,
          series.book_description?.description_ja,
        ];

  const raw = candidates.find(
    (text): text is string => typeof text === "string" && text.trim().length > 0
  );
  if (!raw) return undefined;

  // Strip trailing RanobeDB source attribution markdown like `[From [J-Novel Club](...)]`.
  return raw
    .replace(/\n*\[From \[[^\]]+\]\([^)]+\)\]\s*$/i, "")
    .replace(/\r\n/g, "\n")
    .trim() || undefined;
}

function parseAdditionalTitles(
  series: BunkobonSeriesResponse,
  primaryTitle: string
): string[] {
  const seen = new Set<string>([primaryTitle]);
  const result: string[] = [];
  const add = (value?: string | null) => {
    const cleaned = value?.trim();
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  };

  add(series.title_orig);
  add(series.romaji);
  add(series.romaji_orig);

  if (series.aliases) {
    for (const alias of series.aliases.split(/\r?\n|;/)) {
      add(alias);
    }
  }

  for (const entry of series.titles ?? []) {
    add(entry.title);
    add(entry.romaji);
  }

  return result;
}

function parseCredits(
  series: BunkobonSeriesResponse,
  lang: BunkobonLang
): Credit[] {
  const targetLang = langToIso(lang);
  const credits: Credit[] = [];
  const seen = new Set<string>();

  for (const member of series.staff ?? []) {
    // Keep core creators (lang === null) and staff matching this edition's language.
    if (member.lang && member.lang !== targetLang && member.role_type !== "author" && member.role_type !== "artist") {
      continue;
    }

    const name = (lang === "jp" ? member.name : member.romaji || member.name)?.trim();
    if (!name) continue;

    const role = formatRole(member.role_type);
    const key = `${role}:${name}`;
    if (seen.has(key)) continue;
    seen.add(key);

    credits.push({ name, role });
  }

  return credits;
}

function formatRole(role?: string | null): string {
  switch (role?.toLowerCase()) {
    case "author":
      return "Author";
    case "artist":
      return "Illustrator";
    case "translator":
      return "Translator";
    case "editor":
      return "Editor";
    default:
      return role ? formatFacetLabel(role) : "Staff";
  }
}

function parsePublishers(
  series: BunkobonSeriesResponse,
  lang: BunkobonLang
): Tag[] {
  const targetLang = langToIso(lang);
  const seen = new Set<string>();
  const tags: Tag[] = [];

  for (const pub of series.publishers ?? []) {
    if (pub.lang && pub.lang !== targetLang && pub.lang !== "ja") continue;
    const label = (lang === "jp" ? pub.name : pub.romaji || pub.name)?.trim();
    if (!label || seen.has(label)) continue;
    seen.add(label);
    tags.push({ id: String(pub.id), title: label });
  }

  return tags;
}

function parseLinks(series: BunkobonSeriesResponse, webUrl: string): WebLink[] {
  const links: WebLink[] = [
    { title: "Bunkobon", url: webUrl },
    { title: "RanobeDB", url: `https://ranobedb.org/series/${series.id}` },
  ];
  if (series.anilist_id) {
    links.push({
      title: "AniList",
      url: `https://anilist.co/manga/${series.anilist_id}`,
    });
  }
  if (series.mal_id) {
    links.push({
      title: "MyAnimeList",
      url: `https://myanimelist.net/manga/${series.mal_id}`,
    });
  }
  if (series.website && /^https?:\/\//i.test(series.website)) {
    links.push({ title: "Official Website", url: series.website });
  }
  if (series.web_novel && /^https?:\/\//i.test(series.web_novel)) {
    links.push({ title: "Web Novel", url: series.web_novel });
  }
  return links;
}

function parseRatingFromNames(names: string[]): ContentRating {
  const lower = names.map((n) => n.toLowerCase());
  if (lower.some((n) => MATURE_GENRES.has(n))) return ContentRating.MATURE;
  if (lower.some((n) => SUGGESTIVE_GENRES.has(n))) return ContentRating.SUGGESTIVE;
  return ContentRating.EVERYONE;
}

function parseStatus(status?: string | null): ContentStatus {
  switch (status?.toLowerCase().trim()) {
    case "ongoing":
      return ContentStatus.ONGOING;
    case "completed":
    case "complete":
      return ContentStatus.COMPLETED;
    case "hiatus":
    case "stalled":
      return ContentStatus.HIATUS;
    case "cancelled":
    case "canceled":
    case "axed":
      return ContentStatus.CANCELLED;
    default:
      return ContentStatus.UNKNOWN;
  }
}

// =============================== Chapters =================================

/**
 * Converts Bunkobon series volumes into download-first EPUB Chapters, newest first.
 * Each chapter carries a direct EPUB Acquisition pointing at `/api/reader-epub`.
 */
export function toChapters(
  series: BunkobonSeriesResponse,
  lang: BunkobonLang
): Chapter[] {
  const books = Array.isArray(series.books) ? series.books : [];
  const seriesTitles = collectSeriesTitles(series);
  const isoLang = langToIso(lang);

  const ordered = books
    .map((book, position) => ({ book, position }))
    .sort((a, b) => {
      const orderA =
        typeof a.book.sort_order === "number" && Number.isFinite(a.book.sort_order)
          ? a.book.sort_order
          : a.position + 1;
      const orderB =
        typeof b.book.sort_order === "number" && Number.isFinite(b.book.sort_order)
          ? b.book.sort_order
          : b.position + 1;
      return orderA - orderB;
    });

  const rawOrders = ordered.map(({ book, position }) =>
    typeof book.sort_order === "number" &&
    Number.isFinite(book.sort_order) &&
    book.sort_order >= 0
      ? book.sort_order
      : position + 1
  );

  // Prefer the actual volume number from the book title (e.g. Vol. 4.5) when
  // all volumes in the series resolve to distinct numbers; otherwise fall back
  // to Bunkobon's sequential sort_order (e.g. multi-part series that restart at Vol. 1).
  const extractedNumbers = ordered.map(
    ({ book }, idx) => extractVolumeNumber(book) ?? rawOrders[idx]
  );
  const useExtracted = new Set(extractedNumbers).size === extractedNumbers.length;

  const chapters: Chapter[] = ordered.map(({ book }, idx) => {
    const volumeNumber = useExtracted ? extractedNumbers[idx] : rawOrders[idx];
    const volumeTitle = `Volume ${volumeNumber}`;
    const fullTitle =
      (lang === "jp"
        ? book.title || book.title_orig
        : book.title || book.romaji || book.title_orig
      )?.trim() || volumeTitle;
    // Show only the volume number and the volume-specific subtitle, never the
    // series name repeated from the content page.
    const chapterTitle = formatVolumeTitle(fullTitle, volumeTitle, seriesTitles);

    const releaseDate = resolveBookDate(book, lang);

    return {
      id: String(book.id),
      index: 0,
      number: volumeNumber,
      // Promote the volume title as the row heading instead of "Vol. X, Chapter Y".
      isSpecial: true,
      title: chapterTitle,
      language: isoLang,
      date: releaseDate,
      webUrl: bookWebUrl(book.id, lang),
      coverImage: bookCoverUrl(book.id),
      acquisitions: [
        {
          id: `${lang}:${book.id}`,
          format: AcquisitionFormat.EPUB,
          title: chapterTitle,
          fileName: sanitizeEpubFileName(fullTitle, book.id),
          request: {
            url: epubDownloadUrl(book.id, lang),
          },
        },
      ],
    };
  });

  // Suwatte lists chapters newest first with 0-based index.
  chapters.reverse();
  chapters.forEach((chapter, idx) => {
    chapter.index = idx;
  });

  return chapters;
}

function collectSeriesTitles(series: BunkobonSeriesResponse): string[] {
  const candidates: (string | null | undefined)[] = [
    series.title,
    series.romaji,
    series.title_orig,
    series.romaji_orig,
    ...(series.aliases?.split(/\r?\n|;/) ?? []),
    ...(series.titles ?? []).flatMap((entry) => [entry.title, entry.romaji]),
  ];
  const seen = new Set<string>();
  const titles: string[] = [];
  for (const raw of candidates) {
    const cleaned = raw?.trim();
    if (!cleaned) continue;
    const key = normalizeTitleForMatch(cleaned);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    titles.push(cleaned);
  }
  // Match longer names first so "86--EIGHTY-SIX" wins over "86".
  return titles.sort((a, b) => b.length - a.length);
}

/** Combines the volume number with any distinct subtitle, minus the series name. */
function formatVolumeTitle(
  fullTitle: string,
  volumeTitle: string,
  seriesTitles: string[]
): string {
  let rest = stripSeriesTitlePrefix(fullTitle, seriesTitles);
  // Also tolerate a volume marker at the very end when no series prefix matched.
  rest = rest.replace(
    /\s*[-:–—,]?\s*(?:(?:Vol(?:ume)?\.?|Book|Part)\s*\d+(?:\.\d+)?|第\s*\d+(?:\.\d+)?\s*巻)\s*$/i,
    ""
  );
  rest = stripVolumeMarker(rest);
  return rest ? `${volumeTitle}: ${rest}` : volumeTitle;
}

function stripSeriesTitlePrefix(title: string, seriesTitles: string[]): string {
  for (const seriesTitle of seriesTitles) {
    const needle = normalizeTitleForMatch(seriesTitle);
    if (!needle) continue;

    for (let i = 1; i <= title.length; i++) {
      const prefix = normalizeTitleForMatch(title.slice(0, i));
      if (prefix !== needle && !needle.startsWith(prefix)) break;
      if (prefix !== needle) continue;

      const rest = title.slice(i);
      // Require a separator or end-of-string so partial words are not chopped.
      if (!rest || /^[\s\-:–—,.:：;·/()[\]]/.test(rest)) {
        return rest.trim();
      }
    }
  }
  return title.trim();
}

function stripVolumeMarker(value: string): string {
  return value
    .replace(
      /^[\s\-:–—,.:：;]*(?:(?:Vol(?:ume)?|Book|Part|Ep(?:isode)?)\.?\s*(?:No\.?\s*)?\d+(?:\.\d+)?|第\s*\d+(?:\.\d+)?\s*巻|#\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?)/i,
      ""
    )
    .replace(/^[\s\-:–—,.:：;·]+/, "")
    .trim();
}

function normalizeTitleForMatch(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function extractVolumeNumber(book: BunkobonBookSummary): number | null {
  const candidates = [book.title, book.romaji, book.title_orig];
  for (const raw of candidates) {
    const text = raw?.trim();
    if (!text) continue;

    const explicit =
      text.match(/\b(?:Vol(?:ume)?\.?|Book)\s*(\d+(?:\.\d+)?)\b/i) ??
      text.match(/第?\s*(\d+(?:\.\d+)?)\s*巻/) ??
      text.match(/#\s*(\d+(?:\.\d+)?)\b/);
    if (explicit) {
      const parsed = Number(explicit[1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }

    const trailing = text.match(/[\s:：\-–—](\d+(?:\.\d+)?)\s*$/);
    if (trailing) {
      const parsed = Number(trailing[1]);
      if (Number.isFinite(parsed) && parsed > 0 && parsed < 1000) return parsed;
    }
  }
  return null;
}

function resolveBookDate(
  book: BunkobonBookSummary,
  lang: BunkobonLang
): Date | undefined {
  const dates = book.c_release_dates;
  const preferred =
    lang === "jp"
      ? dates?.ja ?? book.c_release_date
      : dates?.en ?? book.c_release_date;
  return parseCompactDate(preferred) ?? parseCompactDate(book.c_release_date);
}
