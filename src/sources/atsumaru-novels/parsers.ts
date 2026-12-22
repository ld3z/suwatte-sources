import {
  Chapter,
  Content,
  ContentRating,
  ContentStatus,
  ContentType,
  Credit,
  Item,
  ItemCollection,
  SourceChapterResource,
  Tag,
  TagSection,
  WebLink,
} from "@suwatte/toolchain";

import { BASE_URL } from "./constants";
import {
  AtsumaruBrowseItem,
  AtsumaruChapterItem,
  AtsumaruMangaPage,
  AtsumaruNovelImage,
  AtsumaruReadNovelChapter,
} from "./types";
import {
  escapeHtml,
  extractCover,
  formatImageUrl,
  nonEmpty,
  resolveChapterNumbers,
} from "./utils";

const MATURE_GENRES = ["Adult", "Hentai", "Smut"];
const SUGGESTIVE_GENRES = ["Ecchi"];
const SUGGESTIVE_MB_RATINGS = ["Suggestive", "Erotica"];

// ================================ Items =================================

export function toItem(item: AtsumaruBrowseItem): Item {
  return {
    id: item.id,
    title: item.title,
    subtitle: "Novel",
    coverImage: extractCover(item),
    webUrl: `${BASE_URL}/novel/${item.id}`,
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

export function toContent(page: AtsumaruMangaPage, contentId: string): Content {
  const webUrl = `${BASE_URL}/novel/${contentId}`;
  const trackerIds = parseTrackerIds(page);

  return {
    title: page.title,
    coverImage: extractCover(page),
    bannerImage: page.banner ? formatImageUrl(page.banner) : undefined,
    webUrl,
    rating: parseContentRating(page),
    status: parseStatus(page.status),
    contentType: ContentType.NOVEL,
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

  if (page.isAdult || genreNames.some((n) => MATURE_GENRES.includes(n))) {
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

/**
 * Converts raw chapters into Suwatte chapters, newest first. The API `number`
 * is the chapter's position on the site (used for ordering); the displayed
 * number is read from the title, per translation group, since interleaved
 * groups can number the same chapters differently.
 */
export function toChapters(
  rawChapters: AtsumaruChapterItem[],
  scanlators: Map<string, string>,
  contentId: string
): Chapter[] {
  // Duplicate chapter ids would produce duplicate reader targets.
  const seenIds = new Set<string>();
  const sorted = [...rawChapters]
    .sort(compareOldestFirst)
    .filter((ch) => !seenIds.has(ch.id) && !!seenIds.add(ch.id));
  const numbers = resolveNumbersPerGroup(sorted);

  const chapters: Chapter[] = sorted.map((ch, idx) => {
    const scanlatorName = ch.scanlationMangaId
      ? scanlators.get(ch.scanlationMangaId)
      : undefined;

    return {
      id: ch.id,
      number: numbers[idx],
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

  chapters.reverse();
  chapters.forEach((ch, idx) => {
    ch.index = idx;
  });

  return chapters;
}

/** Resolves numbers within each translation group, keeping the overall order. */
function resolveNumbersPerGroup(sorted: AtsumaruChapterItem[]): number[] {
  const groups = new Map<string, number[]>();
  sorted.forEach((ch, idx) => {
    const key = ch.scanlationMangaId ?? "";
    const indices = groups.get(key);
    if (indices) indices.push(idx);
    else groups.set(key, [idx]);
  });

  const numbers: number[] = new Array(sorted.length);
  for (const indices of groups.values()) {
    const resolved = resolveChapterNumbers(
      indices.map((i) => ({ title: sorted[i].title, position: chapterPosition(sorted[i]) }))
    );
    indices.forEach((i, k) => {
      numbers[i] = resolved[k];
    });
  }
  return numbers;
}

function chapterPosition(ch: AtsumaruChapterItem): number {
  if (typeof ch.number === "number") return ch.number;
  return typeof ch.index === "number" ? ch.index + 1 : 0;
}

/** Orders by site position ascending, then by upload date ascending. */
function compareOldestFirst(a: AtsumaruChapterItem, b: AtsumaruChapterItem): number {
  const byPosition = chapterPosition(a) - chapterPosition(b);
  if (byPosition !== 0) return byPosition;
  return (parseTimestamp(a.createdAt)?.getTime() ?? 0) - (parseTimestamp(b.createdAt)?.getTime() ?? 0);
}

function parseTimestamp(value: unknown): Date | undefined {
  if (!value) return undefined;
  const time = typeof value === "number" ? value : Number(value);
  return !isNaN(time) && time > 0 ? new Date(time) : undefined;
}

// =============================== Chapter Text ===============================

export interface RenderedNovelChapter {
  body: string;
  resources: SourceChapterResource[];
}

const IMAGE_MEDIA_TYPES: Record<string, string> = {
  avif: "image/avif",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

/** Toolchain limit for resources returned alongside chapter text. */
const MAX_CHAPTER_IMAGES = 512;

/**
 * Renders paragraphs and illustrations as HTML. Illustrations reference local
 * `images/...` hrefs backed by `resources`; remote URLs written into the body
 * are not loaded by the reader.
 */
export function renderNovelChapter(
  chapter: AtsumaruReadNovelChapter
): RenderedNovelChapter {
  const paragraphs = Array.isArray(chapter.paragraphs) ? chapter.paragraphs : [];
  const byParagraph = new Map<number, AtsumaruNovelImage[]>();

  const images = Array.isArray(chapter.images) ? chapter.images : [];
  for (const image of images.slice(0, MAX_CHAPTER_IMAGES)) {
    if (!image?.key) continue;
    // `at` is the paragraph index the site inserts the illustration before.
    const index = Number.isFinite(image.at)
      ? Math.min(paragraphs.length, Math.max(0, Math.trunc(image.at)))
      : paragraphs.length;
    const group = byParagraph.get(index);
    if (group) group.push(image);
    else byParagraph.set(index, [image]);
  }

  const resources: SourceChapterResource[] = [];
  const parts: string[] = [];

  const appendImages = (index: number) => {
    for (const image of byParagraph.get(index) ?? []) {
      const url = formatImageUrl(image.key);
      if (!url) continue;

      const href = `images/${resourceName(image.key, resources.length)}`;
      resources.push({ href, url, mediaType: mediaTypeFor(image.key) });

      const alt = image.alt?.trim() ?? "";
      const size = [
        Number.isFinite(image.width) ? ` width="${Math.round(image.width!)}"` : "",
        Number.isFinite(image.height) ? ` height="${Math.round(image.height!)}"` : "",
      ].join("");
      parts.push(`<p><img src="${href}" alt="${escapeHtml(alt)}"${size}></p>`);

      const caption = image.caption?.trim();
      if (caption && caption !== alt) {
        parts.push(`<p><em>${escapeHtml(caption)}</em></p>`);
      }
    }
  };

  for (let i = 0; i <= paragraphs.length; i++) {
    appendImages(i);
    if (i < paragraphs.length) {
      parts.push(`<p>${escapeHtml(paragraphs[i] ?? "")}</p>`);
    }
  }

  return { body: parts.join("\n"), resources };
}

function mediaTypeFor(key: string): string {
  const extension = key.split(/[?#]/)[0].split(".").pop()?.toLowerCase();
  return (extension && IMAGE_MEDIA_TYPES[extension]) || "image/jpeg";
}

/** Keeps resource hrefs canonical (relative, no traversal) and unique. */
function resourceName(key: string, index: number): string {
  const fallback = `image-${index + 1}`;
  const name = key
    .split(/[?#]/)[0]
    .split("/")
    .pop()
    ?.replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/^\.+/, "");
  return `${index + 1}-${name || fallback}`;
}
