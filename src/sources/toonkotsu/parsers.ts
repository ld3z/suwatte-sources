import {
  Chapter,
  ChapterPage,
  Content,
  ContentRating,
  ContentStatus,
  ContentType,
  Item,
  ReadingMode,
  TagSection,
} from "@suwatte/toolchain";
import { load } from "cheerio";

import {
  BASE_URL,
  EROTIC_TAGS,
  IMG_BASE_URL,
  PORNOGRAPHIC_TAGS,
  TAG_OPTIONS,
  UNLISTED_TAGS,
} from "./constants";
import {
  ChapterEntry,
  ChaptersResponse,
  ContentRatingId,
  PagedResponse,
  Tag,
  TitleItem,
} from "./types";

const ID_REGEX = /^w[0-9a-z]{8}$/;

/** Extracts a title id from a pasted `toonkotsu.com/manga/{id}` URL. */
export function parseDeepLinkId(value: string): string | null {
  const id = value.match(
    /(?:^|[^\w.-])(?:https?:\/\/)?(?:www\.)?toonkotsu\.com\/manga\/(w[0-9a-z]{8})(?:[-/?#\s,)]|$)/i
  )?.[1];
  const normalized = id?.toLowerCase();
  return normalized && ID_REGEX.test(normalized) ? normalized : null;
}

const toAbsoluteUrl = (path: string): string =>
  path.startsWith("http") ? path : `${BASE_URL}${path.startsWith("/") ? "" : "/"}${path}`;

/** Cover files live behind the site's resizing endpoint. */
export function coverUrl(item: Pick<TitleItem, "id" | "cover">, size: 256 | 512 = 512): string {
  if (!item.cover) return `${BASE_URL}/logo-base.png`;
  return `${BASE_URL}/api/cover/${encodeURIComponent(item.id)}/${encodeURIComponent(
    item.cover
  )}?s=${size}`;
}

/**
 * The site publishes a rating bucket per title but only exposes two flags on
 * its catalogue items, so the tags disambiguate erotica from pornographic.
 */
export function parseRatingId(item: Pick<TitleItem, "adult" | "suggestive" | "tagNames">): ContentRatingId {
  const tags = new Set(item.tagNames ?? []);
  if ([...PORNOGRAPHIC_TAGS].some((tag) => tags.has(tag))) return "pornographic";
  if (item.adult || [...EROTIC_TAGS].some((tag) => tags.has(tag))) return "erotica";
  if (item.suggestive || tags.has("Ecchi") || tags.has("Mature")) return "suggestive";
  return "safe";
}

function toContentRating(rating: ContentRatingId): ContentRating {
  switch (rating) {
    case "safe":
      return ContentRating.EVERYONE;
    case "suggestive":
      return ContentRating.SUGGESTIVE;
    default:
      return ContentRating.MATURE;
  }
}

function cleanText(value: string | null | undefined): string {
  const text = value ?? "";
  const decoded = text.includes("&") ? load(text, null, false).text() : text;
  return decoded.replace(/\s+/g, " ").trim();
}

const scoreOutOfTen = (score: number | null | undefined): number | undefined =>
  typeof score === "number" && score > 0 ? Number(score.toFixed(2)) : undefined;

const formatNumber = (value: string | number | null | undefined): string | undefined => {
  if (value === null || value === undefined || value === "") return undefined;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? String(Number(number.toFixed(2))) : undefined;
};

const webUrl = (id: string): string => `${BASE_URL}/manga/${id}`;

/** Subtitle shown under a catalogue card before the latest chapter is loaded. */
function itemSubtitle(item: TitleItem): string | undefined {
  if (item.latest?.label) return `Ch. ${cleanText(item.latest.label).replace(/^ch\.\s*/i, "")}`;
  if (item.chapters && item.chapters > 0) return `${item.chapters} Chapters`;
  if (item.year) return String(item.year);
  return undefined;
}

// ================================ Items =================================

/** Series without a usable id can't be opened, so they are dropped. */
export function toItems(items: TitleItem[], subtitle = itemSubtitle): Item[] {
  return items.flatMap((item) => {
    const id = item.id;
    if (!id || !ID_REGEX.test(id)) return [];
    const rating = scoreOutOfTen(item.rating);
    const views = item.follows || undefined;
    return [
      {
        id,
        title: cleanText(item.title),
        subtitle: subtitle(item),
        coverImage: coverUrl(item, 256),
        webUrl: webUrl(id),
        rating: toContentRating(parseRatingId(item)),
        statistics: rating || views ? { rating, views } : undefined,
      },
    ];
  });
}

/** Latest Updates names the new chapter under each title. */
export function toLatestItems(
  paged: PagedResponse,
  facts: Record<string, { label?: string | null } | undefined>
): Item[] {
  const labels = new Map(
    Object.entries(facts).map(([id, fact]) => [id, fact?.label ? cleanText(fact.label) : undefined])
  );
  return toItems(paged.items, (item) => {
    const label = labels.get(item.id);
    if (label) return label.replace(/^ch\.\s*/i, "Ch. ");
    return itemSubtitle(item);
  });
}

// ================================ Tags ==================================

/** Groups tags from `/api/tags` into filter sections, minus explicit content. */
export function toTagGroups(tags: Tag[], allowedRatings: string[]): TagSection[] {
  const byGroup = new Map<string, Tag[]>();
  for (const tag of tags) {
    if (tag.group === "content" && !allowedRatings.includes("pornographic")) continue;
    if (["Lolicon", "Shotacon"].includes(tag.name) && !allowedRatings.includes("pornographic")) continue;
    const list = byGroup.get(tag.group) ?? [];
    list.push(tag);
    byGroup.set(tag.group, list);
  }
  return TAG_OPTIONS.flatMap(({ id, title, group }) => {
    const list = byGroup.get(group);
    if (!list?.length) return [];
    return [
      {
        id,
        title,
        tags: list
          .map((tag) => ({ id: tag.name, title: cleanText(tag.name) }))
          .sort((a, b) => a.title.localeCompare(b.title)),
      },
    ];
  });
}

/** All tags, used by the excluded-tags filter. */
export function allTagOptions(tags: Tag[]): TagSection[] {
  return toTagGroups(tags, ["safe", "suggestive", "erotica", "pornographic"]);
}

// =============================== Content ================================

function parseStatus(status?: string | null): ContentStatus {
  switch (cleanText(status).toLowerCase()) {
    case "ongoing":
      return ContentStatus.ONGOING;
    case "complete":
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

function parseContentType(language?: string | null): ContentType {
  switch (cleanText(language).toLowerCase()) {
    case "ko":
      return ContentType.MANHWA;
    case "zh":
      return ContentType.MANHUA;
    case "en":
      return ContentType.COMIC;
    default:
      return ContentType.MANGA;
  }
}

export function toContent(
  item: TitleItem,
  tags: Tag[],
  summary?: string
): Content {
  const title = cleanText(item.title);
  const additionalTitles = [...new Set([item.altTitle, item.native].map(cleanText).filter((alt) => alt && alt !== title))];
  const categories = new Map(tags.map((tag) => [tag.name, tag.group]));
  const names = (item.tagNames ?? []).filter((tag) => !UNLISTED_TAGS.has(tag));
  const sections = TAG_OPTIONS.flatMap(({ id, title, group }) => {
    const list = names.filter((name) => categories.get(name) === group);
    return list.length
      ? [{ id, title, tags: list.map((name) => ({ id: name, title: cleanText(name) })) }]
      : [];
  });
  const genres = sections.find(({ id }) => id === "genre")?.tags;
  const properties = sections.filter(({ id }) => id !== "genre");
  const authors = [...new Set([...(item.authors ?? []), ...(item.artists ?? [])].map(cleanText).filter(Boolean))];
  const contentType = parseContentType(item.originalLanguage);
  const score = scoreOutOfTen(item.rating);
  const url = webUrl(item.id);
  const details: Record<string, string> = {};
  if (item.year) details.Year = String(item.year);
  if (item.demographic) details.Demographic = cleanText(item.demographic);
  if (item.publisher) details.Publisher = cleanText(item.publisher);
  if (item.originalLanguage) details.Language = cleanText(item.originalLanguage);

  return {
    title,
    coverImage: coverUrl(item, 512),
    webUrl: url,
    rating: toContentRating(parseRatingId(item)),
    status: parseStatus(item.status),
    contentType,
    readingMode:
      contentType === ContentType.MANHWA || contentType === ContentType.MANHUA
        ? ReadingMode.VERTICAL
        : ReadingMode.PAGED_MANGA,
    summary: cleanText(summary) || undefined,
    additionalTitles: additionalTitles.length ? additionalTitles : undefined,
    credits: authors.length ? authors.map((name) => ({ name, role: "Story & Art" })) : undefined,
    genres,
    properties: properties.length ? properties : undefined,
    additionalDetails: Object.keys(details).length ? details : undefined,
    statistics: score ? { rating: score } : undefined,
    links: [{ title: "Website", url }],
  };
}

/** Reads the description from the server-rendered title page. */
export function parseDescription(html: string): string | undefined {
  const $ = load(html);
  const text = $("p.whitespace-pre-line")
    .map((_, element) => $(element).text())
    .get()
    .join("\n");
  return cleanText(text) || undefined;
}

// =============================== Chapters ===============================

const numberValue = (value: string | number | null | undefined): number =>
  typeof value === "number" ? value : Number(value ?? "");

function parseDate(value: string | number | null | undefined): Date | undefined {
  if (value === null || value === undefined || value === "") return undefined;

  const numeric = typeof value === "number" ? value : /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN;
  if (Number.isFinite(numeric) && numeric <= 0) return undefined;
  const date = Number.isFinite(numeric)
    ? new Date(Math.abs(numeric) < 1_000_000_000_000 ? numeric * 1000 : numeric)
    : new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function chapterDate(entry: ChapterEntry): Date | undefined {
  const candidates = [
    entry.date,
    entry.added,
    entry.feedDate,
    entry.addedAt,
    entry.createdAt,
    entry.publishedAt,
    entry.releaseDate,
    entry.uploadedAt,
    entry.updatedAt,
    entry.at,
  ];
  for (const value of candidates) {
    const date = parseDate(value);
    if (date) return date;
  }
  return undefined;
}

/** Each release in the chapter list becomes its own Suwatte chapter. */
export function toChapters({ chapters }: ChaptersResponse): Chapter[] {
  // The API lists chapters oldest first, so expose the latest upload first.
  // Fill the result backwards instead of allocating a second full-size array.
  // Duplicate or id-less entries cannot be opened in the reader.
  const seenIds = new Set<string>();
  const entries = chapters.filter((entry) => {
    if (!entry.id || seenIds.has(entry.id)) return false;
    seenIds.add(entry.id);
    return true;
  });
  const result = new Array<Chapter>(entries.length);
  const providerIds = new Map<string, string>();
  for (let index = 0; index < entries.length; index++) {
    const entry: ChapterEntry = entries[entries.length - index - 1];
    const number = numberValue(entry.number);
    const volumeNumber = numberValue(entry.volume);
    let providers: Chapter["providers"] = undefined;
    if (entry.groups?.length) {
      providers = [];
      for (const group of entry.groups) {
        const name = cleanText(group);
        if (!name) continue;
        let id = providerIds.get(name);
        if (!id) {
          id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
          providerIds.set(name, id);
        }
        providers.push({ id, name, links: [] });
      }
      if (!providers.length) providers = undefined;
    }
    result[index] = {
      id: entry.id,
      index,
      number: Number.isFinite(number) && number >= 0 ? number : -1,
      volume: volumeNumber > 0 ? volumeNumber : undefined,
      language: "en",
      title: cleanText(entry.title) || undefined,
      date: chapterDate(entry),
      webUrl: `${BASE_URL}/read/${encodeURIComponent(entry.id)}`,
      providers: providers?.length ? providers : undefined,
    };
  }
  return result;
}

// ================================ Reader ================================

/**
 * Pages are served by `/api/page/{chapterId}/data/{index}` on the image host.
 * The first request redirects to a signed CDN URL (a bot check); the `r` query
 * retries the same page through the image host with its session cookie, which
 * is what the site's own reader does after the redirect fails.
 */
export function toChapterPages(chapterId: string, count: number): ChapterPage[] {
  if (!Number.isInteger(count) || count <= 0) return [];
  const path = `${IMG_BASE_URL}/api/page/${encodeURIComponent(chapterId)}/data/`;
  return Array.from({ length: count }, (_, index) => ({ url: `${path}${index}?r=1` }));
}

/**
 * The API entry usually carries the page count in `pages`; some feeds use
 * aliases instead. Unknown counts yield 0 (no pages).
 */
export function chapterPageCount(entry: { pages?: number | null; pageCount?: number | null; totalPages?: number | null; pagesCount?: number | null }): number {
  for (const key of ["pages", "pageCount", "totalPages", "pagesCount"] as const) {
    const value = entry[key];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  }
  return 0;
}
