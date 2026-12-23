import {
  Chapter,
  Content,
  ContentRating,
  ContentStatus,
  ContentType,
  Item,
  ReadingMode,
  Tag,
  TagSection,
} from "@suwatte/toolchain";
import { BASE_URL, COVER_ORIGIN, PAGE_ORIGIN } from "./constants";
import { normalizeChapters } from "../../shared/chapters";
import {
  ChapterPageGroup,
  CommunityRail,
  DatePart,
  Manga,
  MangaList,
  PopularEntry,
  Thumbnail,
} from "./types";

const THUMB_DIR = /^(?:c|ce|w|m|ms|a|ep|cp|usr|ugc)_tbs\//;
const PAGE_HOST = PAGE_ORIGIN.replace(/^https?:\/\//i, "");

function coverPath(value: string): string {
  const path = value.replace(/^\/+/, "");
  if (!path || path.startsWith("mcovers/")) return path;
  return THUMB_DIR.test(path) ? `mcovers/${path}` : path;
}

function splitUrl(value: string): { host: string; path: string; search: string } | null {
  const match = /^(?:https?:)?\/\/([^/?#]+)([^?#]*)(\?[^#]*)?/i.exec(value);
  if (!match) return null;
  return {
    host: match[1].toLowerCase(),
    path: (match[2] ?? "").replace(/^\/+/, ""),
    search: match[3] ?? "",
  };
}

/** Puts thumbnails on the cover host and chapter images on the picture host. */
export function resolveMediaUrl(value: string): string {
  const raw = value.trim();
  if (!raw || raw.startsWith("data:") || raw.startsWith("blob:")) return raw;
  const absolute = raw.startsWith("//") ? `https:${raw}` : raw;
  const parts = splitUrl(absolute);
  if (!parts) return `${COVER_ORIGIN}/${coverPath(raw)}`;
  if (parts.path.startsWith("mcovers/") || THUMB_DIR.test(parts.path)) {
    return `${COVER_ORIGIN}/${coverPath(parts.path)}${parts.search}`;
  }
  if (parts.path.startsWith("images") && parts.host !== PAGE_HOST) {
    return `${PAGE_ORIGIN}/${parts.path}${parts.search}`;
  }
  return absolute;
}

export function resolveImage(path?: string | null, thumb?: Thumbnail | null): string | undefined {
  const value = thumb?.u || path;
  if (!value) return undefined;
  return resolveMediaUrl(value);
}

export function titleOf(manga: {
  name?: string | null;
  englishName?: string | null;
  nativeName?: string | null;
}): string {
  return manga.englishName || manga.name || manga.nativeName || "Untitled";
}

export function webUrl(id: string): string {
  return `${BASE_URL}/manga/${encodeURIComponent(id)}`;
}

export function chapterWebUrl(id: string, chapterId: string): string {
  const { chapter, type } = parseChapterId(chapterId);
  return `${webUrl(id)}/chapter-${chapter}-${type}`;
}

function rating(manga: { isAdult?: boolean | null }): ContentRating {
  return manga.isAdult ? ContentRating.MATURE : ContentRating.SUGGESTIVE;
}

export function dateFrom(part?: DatePart | null): Date | undefined {
  if (!part || !part.year) return undefined;
  const date = new Date(
    part.year,
    (part.month ?? 1) - 1,
    part.date ?? 1,
    part.hour ?? 0,
    part.minute ?? 0,
    part.second ?? 0
  );
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function subtitleOf(manga: Manga): string | undefined {
  const latest = manga.lastChapterInfo?.sub?.chapterString;
  const parts: string[] = [];
  if (manga.lastChapterDate?.sub) {
    const date = dateFrom(manga.lastChapterDate.sub);
    if (date) parts.push(date.toLocaleDateString());
  }
  if (latest) parts.push(`Ch. ${latest}`);
  if (typeof manga.score === "number" && manga.score > 0) parts.push(`★ ${manga.score.toFixed(1)}`);
  return parts.join(" · ") || undefined;
}

export function toItem(manga: Manga): Item {
  return {
    id: manga._id,
    title: titleOf(manga),
    subtitle: subtitleOf(manga),
    coverImage: resolveImage(manga.thumbnail, manga.tbObj),
    webUrl: webUrl(manga._id),
    rating: rating(manga),
  };
}

export function toItems(list: MangaList): { items: Item[]; total?: number } {
  return {
    items: (list.edges ?? []).filter((manga): manga is Manga => Boolean(manga?._id)).map(toItem),
    total: list.pageInfo?.total,
  };
}

export function toPopularItem(entry: PopularEntry): Item | null {
  const manga = entry.anyCard ?? entry.card;
  if (!manga?._id) return null;
  const latest = manga.availableChapters?.sub;
  const date = dateFrom(manga.lastChapterDate?.sub);
  return {
    id: manga._id,
    title: titleOf(manga),
    subtitle: [
      date ? date.toLocaleDateString() : "",
      latest ? `Ch. ${latest}` : "",
      typeof manga.score === "number" && manga.score > 0 ? `★ ${manga.score.toFixed(1)}` : "",
    ]
      .filter(Boolean)
      .join(" · "),
    coverImage: resolveImage(manga.thumbnail, manga.tbObj),
    webUrl: webUrl(manga._id),
    rating: ContentRating.SUGGESTIVE,
  };
}

export function toCommunityItems(rail: CommunityRail): Item[] {
  const items: Item[] = [];
  const seen = new Set<string>();
  for (const edge of rail.edges ?? []) {
    if (edge.format !== "manga") continue;
    const card = edge.card;
    if (!card?._id || seen.has(card._id)) continue;
    seen.add(card._id);
    items.push({
      id: card._id,
      title: card.englishName || card.title || card.name || "Untitled",
      coverImage: resolveImage(card.cover || card.thumbnail, card.tbObj),
      webUrl: webUrl(card._id),
      rating: ContentRating.SUGGESTIVE,
    });
  }
  return items;
}

function statusOf(status?: string | null): ContentStatus {
  switch ((status ?? "").toLowerCase()) {
    case "releasing":
    case "ongoing":
      return ContentStatus.ONGOING;
    case "completed":
    case "finished":
      return ContentStatus.COMPLETED;
    case "cancelled":
      return ContentStatus.CANCELLED;
    case "hiatus":
      return ContentStatus.HIATUS;
    default:
      return ContentStatus.UNKNOWN;
  }
}

function stripHtml(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .trim();
}

export function toContent(manga: Manga): Content {
  const genres: Tag[] = (manga.genres ?? []).map((genre) => ({
    id: genre,
    title: genre,
  }));
  const tags: Tag[] = (manga.tags ?? []).map((tag) => ({
    id: tag,
    title: tag.replace(/^[^:]+:/, "").replace(/_/g, " "),
  }));
  const details: Record<string, string> = {};
  if (manga.authors?.length) details["Author"] = manga.authors.join(", ");
  if (manga.magazine) details["Magazine"] = manga.magazine;
  if (manga.countryOfOrigin) details["Country"] = manga.countryOfOrigin;
  if (manga.type) details["Type"] = manga.type;
  if (manga.season?.quarter) {
    details["Season"] = `${manga.season.quarter}${manga.season.year ? ` ${manga.season.year}` : ""}`;
  }
  const aired = dateFrom(manga.airedStart);
  if (aired) details["Aired"] = aired.toLocaleDateString();
  const chapters = manga.availableChapters?.sub;
  if (chapters) details["Chapters"] = String(chapters);

  const properties: TagSection[] = [];
  if (tags.length) properties.push({ id: "tags", title: "Tags", tags });

  return {
    title: titleOf(manga),
    coverImage: resolveImage(manga.thumbnail, manga.tbObj) ?? "",
    webUrl: webUrl(manga._id),
    rating: rating(manga),
    status: statusOf(manga.status),
    contentType: ContentType.MANGA,
    readingMode: ReadingMode.PAGED_MANGA,
    summary: manga.description ? stripHtml(manga.description) : undefined,
    credits: manga.authors?.length
      ? manga.authors.map((name) => ({ name, role: "Author" }))
      : undefined,
    additionalTitles: (manga.altNames ?? []).filter(
      (name) => name !== manga.name && name !== manga.englishName
    ),
    additionalDetails: details,
    genres,
    properties,
    statistics: {
      rating: typeof manga.averageScore === "number" && manga.averageScore > 0
        ? manga.averageScore / 10
        : undefined,
    },
  };
}

export function parseChapterId(chapterId: string): { chapter: string; type: "sub" | "raw" } {
  if (chapterId.startsWith("raw:")) return { chapter: chapterId.slice(4), type: "raw" };
  return { chapter: chapterId, type: "sub" };
}

export function toChapters(manga: Manga): Chapter[] {
  const chapters: Chapter[] = [];
  const seen = new Set<string>();
  const add = (strings: string[] | undefined, type: "sub" | "raw"): void => {
    for (const value of strings ?? []) {
      const number = Number(value);
      if (!Number.isFinite(number)) continue;
      const id = type === "raw" ? `raw:${value}` : value;
      if (seen.has(id)) continue;
      seen.add(id);
      chapters.push({
        id,
        index: chapters.length,
        number,
        language: type === "raw" ? "ja" : "en",
        webUrl: chapterWebUrl(manga._id, id),
      });
    }
  };
  add(manga.availableChaptersDetail?.sub, "sub");
  add(manga.availableChaptersDetail?.raw, "raw");
  return normalizeChapters(chapters);
}

/** Normalizes a picture head: absolute URL, bare host, or nothing. */
function pageHead(value?: string | null): string {
  const head = (value ?? "").trim().replace(/\/+$/, "");
  if (!head) return PAGE_ORIGIN;
  if (/^https?:\/\//i.test(head)) return head;
  if (head.startsWith("//")) return `https:${head}`;
  return `https://${head}`;
}

export function toChapterPages(
  contentId: string,
  chapterId: string,
  groups: ChapterPageGroup[]
): { url: string }[] {
  const withPages = groups.filter((candidate) => (candidate.pictureUrls ?? []).length > 0);
  // The site's own uploads stay up when the mirrors listed beside them go away.
  const group =
    withPages.find((candidate) => candidate.streamerId === "allanime") ?? withPages[0];
  if (!group) return [];
  const head = `${pageHead(group.pictureUrlHead)}/`;
  return (group.pictureUrls ?? [])
    .map((image) => image.url)
    .filter(Boolean)
    .map((url) => {
      if (/^https?:\/\//i.test(url) || url.startsWith("//")) return { url: resolveMediaUrl(url) };
      return { url: resolveMediaUrl(`${head}${url.replace(/^\/+/, "")}`) };
    })
    .filter((page, index, all) => all.findIndex((other) => other.url === page.url) === index);
}

/** Accepts a bare id or the site's manga URL for deep links. */
export function parseDeepLink(query: string): string | null {
  const value = query.trim();
  if (!value) return null;
  const match = value.match(/(?:^|\/)manga\/([\w-]+)(?:\/|$)/i);
  if (match) return match[1];
  return /^[\w-]{12,}$/.test(value) ? value : null;
}
