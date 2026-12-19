import {
  Chapter,
  ChapterPage,
  Content,
  ContentRating,
  ContentStatus,
  ContentType,
  Item,
  ReadingMode,
  Tag,
} from "@suwatte/toolchain";

import { ADULT_TAGS, BASE_URL } from "./constants";
import { ChapterEntry, ChapterSource, SeriesDetail, TitleSummary } from "./types";

/** Series links end in a 24-character hex id, optionally behind a slug. */
const ID_REGEX = /(?:^|[^\da-f])([a-f\d]{24})(?:$|[^\da-f])/i;

export function parseDeepLinkId(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed) && ID_REGEX.test(trimmed)) {
    return ID_REGEX.exec(trimmed)?.[1] ?? null;
  }
  if (!/baetoon\.com\/title-detail\//i.test(trimmed)) return null;
  const path = trimmed.split(/[?#]/)[0];
  const last = path.slice(path.lastIndexOf("/") + 1);
  const id = last.split("-").pop();
  return id && /^[a-f\d]{24}$/i.test(id) ? id : null;
}

export function seriesUrl(idOrSlug: string): string {
  return `${BASE_URL}/title-detail/${encodeURIComponent(idOrSlug)}`;
}

export function chapterUrl(id: string): string {
  return `${BASE_URL}/chapter-detail/${encodeURIComponent(id)}`;
}

function coverOf(item: TitleSummary | SeriesDetail): string | undefined {
  if ("cover" in item && item.cover) return item.cover;
  return item.coverNormal || item.coverSmall || item.fallback || undefined;
}

function ratingOf(tags: string[] = [], adult = false): ContentRating {
  if (adult || tags.some((tag) => ADULT_TAGS.has(tag))) return ContentRating.MATURE;
  return ContentRating.EVERYONE;
}

/** Handles whole numbers as well as decimals such as `639.1`. */
export function chapterNumber(value: string | undefined): number {
  const match = /(\d+(?:\.\d+)?)/.exec(value ?? "");
  if (!match) return -1;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : -1;
}

export function toItem(item: TitleSummary): Item {
  return {
    id: item.id,
    title: item.title,
    coverImage: coverOf(item),
    webUrl: `${BASE_URL}${item.seriesHref || `/title-detail/${item.slug}-${item.id}`}`,
    subtitle: item.latestChapter || item.author,
    rating: ratingOf(item.tags),
    statistics: {
      views: item.views,
      rating: item.rating,
    },
  };
}

export function toItems(items: TitleSummary[] = []): Item[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (!item?.id || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  }).map(toItem);
}

function contentTypeOf(type: string | undefined): ContentType {
  switch ((type ?? "").toLowerCase()) {
    case "manga":
      return ContentType.MANGA;
    case "manhua":
      return ContentType.MANHUA;
    case "comic":
      return ContentType.COMIC;
    default:
      return ContentType.MANHWA;
  }
}

function statusOf(status: string | undefined): ContentStatus {
  switch ((status ?? "").toLowerCase()) {
    case "completed":
      return ContentStatus.COMPLETED;
    case "cancelled":
      return ContentStatus.CANCELLED;
    case "hiatus":
      return ContentStatus.HIATUS;
    case "ongoing":
      return ContentStatus.ONGOING;
    default:
      return ContentStatus.UNKNOWN;
  }
}

function toTag(value: string): Tag {
  return { id: value.toLowerCase().replace(/[^a-z\d]+/g, "-"), title: value };
}

export function toContent(detail: SeriesDetail): Content {
  const tags = detail.tags ?? [];
  const rating = ratingOf([...tags, ...(detail.keywords ?? [])], detail.adultContent);
  return {
    title: detail.title,
    coverImage: detail.coverNormal || detail.coverSmall || detail.fallback || "",
    webUrl: seriesUrl(`${detail.slug}-${detail.id}`),
    rating,
    status: statusOf(detail.status),
    contentType: contentTypeOf(detail.type),
    readingMode: ReadingMode.VERTICAL,
    summary: detail.description,
    additionalTitles: detail.alternativeNames?.filter(Boolean),
    statistics: {
      rating: detail.rating,
      favorites: detail.subscriptions,
      views: detail.views,
    },
    credits: [
      ...(detail.author ? [{ name: detail.author, role: "Author" }] : []),
      ...(detail.artist && detail.artist !== detail.author
        ? [{ name: detail.artist, role: "Artist" }]
        : []),
    ],
    genres: tags.map(toTag),
    properties: detail.keywords?.length
      ? [{ id: "keywords", title: "Keywords", tags: detail.keywords.map(toTag) }]
      : undefined,
    additionalDetails: {
      Type: detail.type ?? "Manhwa",
      Status: detail.status ?? "Ongoing",
      Released: detail.released ?? "",
    },
  };
}

/**
 * One chapter per scanlation source. The site groups several releases under a
 * single chapter number; merging them would make the app show one chapter with
 * several providers instead of letting the reader pick each release.
 */
export function toChapters(detail: SeriesDetail): Chapter[] {
  const chapters: Chapter[] = [];
  const seen = new Set<string>();
  for (const entry of detail.chapters ?? []) {
    const number = chapterNumber(entry.number ?? entry.title);
    if (number < 0) continue;
    const sources: ChapterSource[] = entry.sources?.length ? entry.sources : [entry];
    for (const source of sources) {
      if (!source?.id || seen.has(source.id)) continue;
      seen.add(source.id);
      const name = source.sourceName ?? "BaeToon";
      const href = source.href || entry.href;
      chapters.push({
        id: source.id,
        index: 0,
        number,
        title: entry.title && chapterNumber(entry.title) < 0 ? entry.title : undefined,
        language: source.lang?.toLowerCase() ?? "en",
        date: source.datetime ? new Date(source.datetime) : undefined,
        webUrl: `${BASE_URL}${href}`,
        providers: [
          {
            id: name.toLowerCase().replace(/[^a-z\d]+/g, "-"),
            name,
            links: [{ title: "Read", url: `${BASE_URL}${href}` }],
          },
        ],
      });
    }
  }
  chapters.sort((a, b) => b.number - a.number);
  chapters.forEach((chapter, index) => {
    chapter.index = index;
  });
  return chapters;
}

export function toChapterPages(pages: string[] = []): ChapterPage[] {
  return pages.filter(Boolean).map((url) => ({ url }));
}
