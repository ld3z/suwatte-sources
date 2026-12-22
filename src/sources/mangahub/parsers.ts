import {
  Chapter,
  ChapterPage,
  ChapterUnavailableError,
  Content,
  ContentRating,
  ContentStatus,
  ContentType,
  Item,
  ReadingMode,
} from "@suwatte/toolchain";

import { BASE_URL, IMAGE_HOST, THUMB_HOST } from "./constants";
import {
  ChapterDetail,
  MangaDetail,
  MangaItem,
  PagePayload,
  SimpleChapter,
} from "./types";

const SUGESTIVE_GENRES = new Set([
  "ecchi",
  "mature",
  "suggestive",
  "smut",
  "adult",
  "sexual violence",
]);

function genreNames(manga: MangaItem | MangaDetail): string[] {
  return (manga.genres ?? "")
    .split(",")
    .map((genre) => genre.trim())
    .filter(Boolean);
}

export function ratingOf(manga: MangaItem | MangaDetail): ContentRating {
  const genres = genreNames(manga).map((genre) => genre.toLowerCase());
  const detail = manga as MangaDetail;
  if (detail.isPorn || genres.includes("pornographic") || genres.includes("hentai")) {
    return ContentRating.MATURE;
  }
  if (
    detail.isSoftPorn ||
    genres.some((genre) => SUGESTIVE_GENRES.has(genre))
  ) {
    return ContentRating.SUGGESTIVE;
  }
  if (manga.isSafe === true) return ContentRating.EVERYONE;
  return ContentRating.SUGGESTIVE;
}

function statusOf(status?: string): ContentStatus {
  switch ((status ?? "").toLowerCase()) {
    case "ongoing":
      return ContentStatus.ONGOING;
    case "completed":
      return ContentStatus.COMPLETED;
    case "cancelled":
      return ContentStatus.CANCELLED;
    case "hiatus":
      return ContentStatus.HIATUS;
    default:
      return ContentStatus.UNKNOWN;
  }
}

export function mangaUrl(slug: string): string {
  return `${BASE_URL}/manga/${slug}`;
}

export function chapterUrl(slug: string, number: number): string {
  return `${BASE_URL}/chapter/${slug}/chapter-${number}`;
}

export function coverUrl(image?: string): string | undefined {
  return image ? `${THUMB_HOST}/${image}` : undefined;
}

/** Deep links pasted into search resolve straight to the title. */
export function parseDeepLink(query: string): { slug: string; chapter?: number } | null {
  const match = /(?:https?:\/\/)?(?:www\.)?mangahub\.io\/(?:manga|chapter)\/([a-z0-9][a-z0-9_-]*)(?:\/chapter-([0-9]+(?:\.[0-9]+)?))?/i.exec(
    query.trim()
  );
  if (!match) return null;
  const chapter = match[2] ? Number(match[2]) : undefined;
  return {
    slug: match[1],
    chapter: chapter !== undefined && Number.isFinite(chapter) ? chapter : undefined,
  };
}

export function toItem(manga: MangaItem): Item {
  const cover = coverUrl(manga.image);
  return {
    id: manga.slug,
    title: manga.title,
    subtitle: manga.latestChapter !== undefined && manga.latestChapter >= 0
      ? `#${manga.latestChapter}`
      : undefined,
    coverImage: cover,
    webUrl: mangaUrl(manga.slug),
    rating: ratingOf(manga),
  };
}

/** The API returns chapters oldest first; Suwatte wants the newest first. */
export function toChapters(slug: string, chapters: SimpleChapter[] = []): Chapter[] {
  const seen = new Set<string>();
  return [...chapters]
    .reverse()
    .filter((chapter) => {
      // Duplicated numbers would produce duplicate chapter ids.
      const id = String(chapter.number);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .map((chapter, index) => ({
    id: String(chapter.number),
    index,
    number: chapter.number >= 0 ? chapter.number : -1,
    title: chapter.title || undefined,
    date: chapter.date ? new Date(chapter.date) : undefined,
    webUrl: chapterUrl(slug, chapter.number),
    language: "en",
  }));
}

function readingModeOf(manga: MangaDetail): ReadingMode {
  if (manga.isWebtoon) return ReadingMode.VERTICAL;
  const genres = genreNames(manga).map((genre) => genre.toLowerCase());
  return genres.includes("long strip") || genres.includes("webtoons")
    ? ReadingMode.VERTICAL
    : ReadingMode.PAGED_MANGA;
}

function contentTypeOf(manga: MangaDetail): ContentType {
  const genres = genreNames(manga).map((genre) => genre.toLowerCase());
  if (genres.includes("manhwa")) return ContentType.MANHWA;
  if (genres.includes("manhua")) return ContentType.MANHUA;
  return ContentType.MANGA;
}

export function toContent(manga: MangaDetail): Content {
  const genres = genreNames(manga);
  const cover = coverUrl(manga.image);
  return {
    title: manga.title,
    coverImage: cover ?? "",
    bannerImage: cover,
    webUrl: mangaUrl(manga.slug),
    rating: ratingOf(manga),
    status: statusOf(manga.status),
    contentType: contentTypeOf(manga),
    readingMode: readingModeOf(manga),
    summary: manga.description || undefined,
    additionalTitles: manga.alternativeTitle ? [manga.alternativeTitle] : undefined,
    credits: [
      manga.author ? { name: manga.author, role: "Author" } : null,
      manga.artist && manga.artist !== manga.author
        ? { name: manga.artist, role: "Artist" }
        : null,
    ].filter((credit): credit is { name: string; role: string } => credit !== null),
    genres: genres.map((genre) => ({
      id: genre.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      title: genre,
    })),
    additionalDetails: {
      ...(manga.status ? { Status: manga.status } : {}),
      ...(manga.rank && manga.rank > 0 ? { Rank: String(manga.rank) } : {}),
      ...(manga.latestChapter !== undefined
        ? { "Latest Chapter": String(manga.latestChapter) }
        : {}),
    },
    chapters: toChapters(manga.slug, manga.chapters),
  };
}

/**
 * The site's page list is a JSON string with a common path prefix and an
 * optional source code appended as a `?x=` query parameter.
 */
export function toChapterPages(raw: string, source?: string | null): ChapterPage[] {
  let payload: PagePayload;
  try {
    payload = JSON.parse(raw) as PagePayload;
  } catch {
    throw new ChapterUnavailableError("Invalid mangahub chapter page data");
  }
  if (!payload || typeof payload !== "object") {
    throw new ChapterUnavailableError("Invalid mangahub chapter page data");
  }
  const names = Array.isArray(payload.i)
    ? payload.i
    : Object.values(payload.i ?? {});
  const prefix = payload.p ?? "";
  const suffix = source ? `?x=${encodeURIComponent(source)}` : "";
  return names.map((name) => ({
    url: `${IMAGE_HOST}/${prefix}${name}${suffix}`,
  }));
}
