import {
  Chapter,
  ChapterPage,
  Content,
  ContentRating,
  ContentStatus,
  ContentType,
  Credit,
  Item,
  ItemCollection,
  ReadingMode,
  Tag,
  TagSection,
  WebLink,
} from "@suwatte/toolchain";

import { BASE_URL } from "./constants";
import {
  AtsumaruBrowseItem,
  AtsumaruChapterItem,
  AtsumaruInfoChapter,
  AtsumaruMangaInfo,
  AtsumaruMangaPage,
  AtsumaruReadPage,
} from "./types";
import { extractCover, formatImageUrl, nonEmpty } from "./utils";

const MATURE_GENRES = ["Adult", "Hentai", "Smut"];
const SUGGESTIVE_GENRES = ["Ecchi"];
const SUGGESTIVE_MB_RATINGS = ["Suggestive", "Erotica"];

// ================================ Items =================================

export function toItem(item: AtsumaruBrowseItem): Item {
  return {
    id: item.id,
    title: item.title,
    subtitle:
      item.type ||
      (typeof item.views === "string" ? `${item.views} views` : undefined),
    coverImage: extractCover(item),
    webUrl: `${BASE_URL}/manga/${item.id}`,
    rating: item.isAdult ? ContentRating.MATURE : ContentRating.EVERYONE,
    statistics: toStatistics(item.mbRating, item.views),
  };
}

function toStatistics(rawRating: unknown, rawViews: unknown) {
  const rating =
    typeof rawRating === "number" && rawRating > 0
      ? Number(rawRating.toFixed(2))
      : undefined;
  const views = typeof rawViews === "number" ? rawViews : undefined;
  return rating || views ? { rating, views } : undefined;
}

// =============================== Content ================================

export function toContent(
  page: AtsumaruMangaPage,
  contentId: string,
  preferStrip?: boolean
): Content {
  const webUrl = `${BASE_URL}/manga/${contentId}`;
  const contentType = parseContentType(page.type);
  const trackerIds = parseTrackerIds(page);

  return {
    title: page.title,
    coverImage: extractCover(page),
    bannerImage: page.banner ? formatImageUrl(page.banner) : undefined,
    webUrl,
    rating: parseContentRating(page),
    status: parseStatus(page.status),
    contentType,
    // The app decides strip mode from MangaInfo.forceStrip / stripOverrides
    // (see /api/manga/info), not from the content type alone. A title typed
    // "Manga" can still be rendered as a vertical strip.
    readingMode:
      (preferStrip ?? isVerticalType(contentType))
        ? ReadingMode.VERTICAL
        : ReadingMode.PAGED_MANGA,
    summary: page.synopsis || undefined,
    additionalTitles: parseAdditionalTitles(page),
    credits: nonEmpty(parseCredits(page)),
    genres: nonEmpty(parseGenres(page)),
    properties: nonEmpty(parseTagSections(page)),
    collections: nonEmpty(parseCollections(page)),
    endpoints: Object.keys(trackerIds).length > 0 ? trackerIds : undefined,
    links: parseLinks(page, webUrl),
    statistics: toStatistics(page.avgRating, page.views),
  };
}

function parseContentRating(page: AtsumaruMangaPage): ContentRating {
  const genreNames = (page.genres ?? []).map((g) => g.name);

  if (
    page.isAdult ||
    page.mbContentRating === "Pornographic" ||
    genreNames.some((n) => MATURE_GENRES.includes(n))
  ) {
    return ContentRating.MATURE;
  }
  if (
    genreNames.some((n) => SUGGESTIVE_GENRES.includes(n)) ||
    SUGGESTIVE_MB_RATINGS.includes(page.mbContentRating as string)
  ) {
    return ContentRating.SUGGESTIVE;
  }
  return ContentRating.EVERYONE;
}

function parseStatus(status?: string): ContentStatus {
  switch (status?.toLowerCase()?.trim()) {
    case "ongoing":
      return ContentStatus.ONGOING;
    case "completed":
      return ContentStatus.COMPLETED;
    case "hiatus":
      return ContentStatus.HIATUS;
    case "canceled":
    case "cancelled":
      return ContentStatus.CANCELLED;
    default:
      return ContentStatus.UNKNOWN;
  }
}

function parseContentType(type?: string): ContentType {
  switch (type?.toLowerCase()?.trim()) {
    case "manhwa":
    case "manwha":
      return ContentType.MANHWA;
    case "manhua":
      return ContentType.MANHUA;
    case "comic":
    case "oel":
      return ContentType.COMIC;
    default:
      return ContentType.MANGA;
  }
}

function isVerticalType(contentType: ContentType): boolean {
  return (
    contentType === ContentType.MANHWA || contentType === ContentType.MANHUA
  );
}

function parseAdditionalTitles(page: AtsumaruMangaPage): string[] {
  const titles = new Set<string>();
  if (page.englishTitle && page.englishTitle !== page.title) {
    titles.add(page.englishTitle);
  }
  for (const name of Array.isArray(page.otherNames) ? page.otherNames : []) {
    if (name && name !== page.title) {
      titles.add(name);
    }
  }
  return Array.from(titles);
}

function parseCredits(page: AtsumaruMangaPage): Credit[] {
  const credits: Credit[] = [];
  for (const author of Array.isArray(page.authors) ? page.authors : []) {
    if (typeof author === "string") {
      credits.push({ name: author, role: "Author" });
    } else if (author && author.name) {
      credits.push({ name: author.name, role: author.type || "Author" });
    }
  }
  return credits;
}

function parseGenres(page: AtsumaruMangaPage): Tag[] {
  return (page.genres || []).map((g) => ({ id: String(g.id), title: g.name }));
}

function parseTagSections(page: AtsumaruMangaPage): TagSection[] {
  if (!Array.isArray(page.tags) || page.tags.length === 0) return [];
  return [
    {
      id: "tags",
      title: "Tags",
      tags: page.tags.map((t) => ({ id: String(t.id), title: t.name })),
    },
  ];
}

function parseCollections(page: AtsumaruMangaPage): ItemCollection[] {
  if (!Array.isArray(page.recommendations) || page.recommendations.length === 0) {
    return [];
  }
  return [
    {
      id: "recommendations",
      title: "Recommendations",
      items: page.recommendations.map(toItem),
    },
  ];
}

/** Cross-source tracker ids, keyed by Suwatte tracker name. */
function parseTrackerIds(page: AtsumaruMangaPage): Record<string, string> {
  const sources: [string, string | number | undefined][] = [
    ["anilist", page.anilistId],
    ["mal", page.malId],
    ["kitsu", page.kitsuId],
    ["ann", page.annId],
    ["mangaupdates", page.mangaUpdatesId],
  ];

  const ids: Record<string, string> = {};
  for (const [tracker, id] of sources) {
    if (id) ids[tracker] = String(id);
  }
  return ids;
}

function parseLinks(page: AtsumaruMangaPage, webUrl: string): WebLink[] {
  const links: WebLink[] = [{ title: "Website", url: webUrl }];
  if (page.kenmeiUrl) {
    links.push({ title: "Kenmei", url: page.kenmeiUrl });
  }
  if (page.anilistId) {
    links.push({
      title: "AniList",
      url: `https://anilist.co/manga/${page.anilistId}`,
    });
  }
  if (page.malId) {
    links.push({
      title: "MyAnimeList",
      url: `https://myanimelist.net/manga/${page.malId}`,
    });
  }
  return links;
}

// =============================== Chapters ===============================

/** Converts raw chapters into Suwatte chapters, newest first. */
export function toChapters(
  rawChapters: AtsumaruChapterItem[],
  scanlators: Map<string, string>,
  contentId: string
): Chapter[] {
  const chapters: Chapter[] = rawChapters.map((ch, idx) => {
    const scanlatorName = ch.scanlationMangaId
      ? scanlators.get(ch.scanlationMangaId)
      : undefined;

    return {
      id: ch.id,
      number: typeof ch.number === "number" ? ch.number : -1,
      title: ch.title || undefined,
      index: idx,
      language: "en",
      date: parseTimestamp(ch.createdAt),
      webUrl: `${BASE_URL}/read/${contentId}/${ch.id}`,
      providers: scanlatorName
        ? [{ id: ch.scanlationMangaId!, name: scanlatorName, links: [] }]
        : undefined,
    };
  });

  chapters.sort(compareNewestFirst);
  chapters.forEach((ch, idx) => {
    ch.index = idx;
  });

  return chapters;
}

/** Orders by chapter number descending, then by upload date descending. */
function compareNewestFirst(a: Chapter, b: Chapter): number {
  if (b.number !== a.number) {
    return b.number - a.number;
  }
  const timeA = a.date ? a.date.getTime() : 0;
  const timeB = b.date ? b.date.getTime() : 0;
  return timeB - timeA;
}

function parseTimestamp(value: unknown): Date | undefined {
  if (!value) return undefined;
  const time = typeof value === "number" ? value : Number(value);
  return !isNaN(time) && time > 0 ? new Date(time) : undefined;
}

// =============================== Reader =================================

/**
 * Mirrors AtsuSource.isStrip() for the newest chapter. The app resolves this
 * per scanlator, while Suwatte exposes one reading mode for the whole title.
 */
export function prefersStrip(info: AtsumaruMangaInfo | null): boolean | undefined {
  if (!info) return undefined;

  let newestChapter: AtsumaruInfoChapter | undefined;
  let maxNumber = -Infinity;
  for (const ch of info.chapters ?? []) {
    if (
      typeof ch.number === "number" &&
      Number.isFinite(ch.number) &&
      ch.number > maxNumber
    ) {
      maxNumber = ch.number;
      newestChapter = ch;
    }
  }

  const scanId = newestChapter?.scanId;
  const overrides = info.stripOverrides ?? {};
  if (
    typeof scanId === "string" &&
    Object.prototype.hasOwnProperty.call(overrides, scanId) &&
    typeof overrides[scanId] === "boolean"
  ) {
    return overrides[scanId];
  }

  if (info.forceStrip === true) return true;
  if (typeof info.type === "string") return info.type !== "Manga";
  return undefined;
}

/**
 * Rebuilds the app's page-shape descriptor in ChapterPage.context for image
 * interceptors. The current source contract does not expose it to the reader.
 */
export function pageShapeContext(
  page: AtsumaruReadPage
): Record<string, string | number | boolean> {
  const width =
    typeof page.width === "number" && Number.isFinite(page.width) && page.width > 0
      ? Math.trunc(page.width)
      : 0;
  const height =
    typeof page.height === "number" &&
    Number.isFinite(page.height) &&
    page.height > 0
      ? Math.trunc(page.height)
      : 0;
  const ratio = width > 0 ? height / width : 1;
  const ratioText = Number.isInteger(ratio) ? ratio + ".0" : String(ratio);
  const side = typeof page.side === "string" ? page.side : undefined;
  const spreadStart = page.spreadStart === true;
  const shape =
    ratioText +
    ";" +
    width +
    ";" +
    height +
    (side === undefined ? "" : ";" + side) +
    (spreadStart ? ";s" : "");

  return {
    width,
    height,
    spreadStart,
    ...(side === undefined ? {} : { side }),
    shape,
  };
}

/** Converts API pages in the exact order returned by Atsumaru's reader endpoint. */
export function toChapterPages(readPages: AtsumaruReadPage[]): ChapterPage[] {
  return readPages.map((page) => ({
    url: formatImageUrl(page.image),
    // ChapterPage.context is available to image interceptors. The reader
    // itself has no page-layout field, so this preserves metadata without
    // claiming the host can apply Atsumaru's spread or strip layout.
    context: pageShapeContext(page),
  }));
}
