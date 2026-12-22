import {
  Chapter,
  Content,
  ContentRating,
  ContentStatus,
  ContentType,
  Credit,
  Item,
  PagedItemList,
  ReadingMode,
  Tag,
  TagSection,
} from "@suwatte/toolchain";

import { ComicData, ChapterData, TitleNode, TrackingSites } from "./types";

const MATURE_GENRES = ["adult", "erotica", "hentai", "pornographic", "smut"];
const SUGGESTIVE_GENRES = ["ecchi", "mature"];
const MACHINE_TAG = /^[a-z0-9_-]+:\S*$/i;
const TOTAL_VIEWS = "views_d000";

const TRACKERS: [keyof TrackingSites, string][] = [
  ["anilist", "anilist"],
  ["myanimelist", "mal"],
  ["mangaupdates", "mangaupdates"],
  ["kitsu", "kitsu"],
  ["animeplanet", "animeplanet"],
  ["shikimori", "shikimori"],
  ["mangabaka", "mangabaka"],
];

export interface ListingOptions {
  origin: string;
  /** Append the team when one work is published by several of them. */
  showTeam: boolean;
}

export function absoluteUrl(target: string | null | undefined, origin: string): string {
  const value = (target ?? "").trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("//")) return `https:${value}`;
  const base = origin.replace(/\/+$/, "");
  return value.startsWith("/") ? `${base}${value}` : `${base}/${value}`;
}

/**
 * Page files are also served from the site's own `/_f/` path. The HTML picks a
 * rotating image host; reading through the mirror keeps one referer.
 */
export function hostedAsset(target: string | null | undefined, origin: string): string {
  const absolute = absoluteUrl(target, origin);
  if (!absolute) return "";
  const path = /^https?:\/\/[^/?#]+([^?#]*)/i.exec(absolute)?.[1] ?? "";
  if (!path.startsWith("/_f/")) return absolute;
  const search = absolute.match(/\?[^#]*/)?.[0] ?? "";
  return `${origin.replace(/\/+$/, "")}${path}${search}`;
}

export function toPagedItems(
  comics: ComicData[],
  options: ListingOptions,
  isLastPage: boolean
): PagedItemList {
  return {
    items: comics.map((comic) => toItem(comic, options)),
    isLastPage,
  };
}

export function toItem(comic: ComicData, options: ListingOptions): Item {
  const chapters = comic.chaps_normal ?? 0;
  const score = numeric(comic.score_val);
  return {
    id: comic.id,
    title: displayTitle(comic, options.showTeam),
    subtitle: chapters > 0 ? `${chapters} chapters` : undefined,
    coverImage: coverOf(comic, options.origin) || undefined,
    webUrl: editionUrl(comic, options.origin),
    rating: contentRating(comic),
    statistics: score || comic.follows ? { rating: score, favorites: comic.follows ?? undefined } : undefined,
  };
}

export function toContent(comic: ComicData, origin: string, showTeam: boolean): Content {
  const formats = comic.work?.data?.format_ids ?? [];
  const genres = uniqueTags([...(comic.genres ?? [])]);
  const demographics = uniqueTags(comic.demographics ?? []);
  const formatTags = uniqueTags(formats);
  const extraTags = uniqueTags(names(comic.tagNodes));
  const properties = sections([
    ["demographics", "Demographics", demographics],
    ["formats", "Formats", formatTags],
    ["tags", "Tags", extraTags],
  ]);

  const authors = credits(names(comic.authorNodes), comic.work?.data?.authors, "Author");
  const artists = credits(names(comic.artistNodes), comic.work?.data?.artists, "Artist");
  const publishers = credits(names(comic.publisherNodes), undefined, "Publisher");
  const staff = dedupeCredits([...authors, ...artists, ...publishers]);

  const contentType = parseContentType(comic.type);
  const summary = [plainText(comic.summary?.html), plainText(comic.work?.data?.description), plainText(comic.extraInfo?.text)]
    .filter(Boolean)
    .join("\n\n");
  const score = numeric(comic.score_val);
  const details: Record<string, string> = {};
  if (score) details.Score = score.toFixed(2).replace(/\.00$/, "");
  if (comic.follows != null) details.Follows = String(comic.follows);
  const published = publicationRun(comic);
  if (published) details.Published = published;
  if (comic.originalLanguage) details["Original Language"] = comic.originalLanguage;
  const latest = clean(comic.chapterNode_up_to?.data?.dname);
  if (latest) details["Up To"] = latest;

  const endpoints = trackerIds(comic.work?.data?.trackingSites);
  const webUrl = editionUrl(comic, origin);
  const views = totalViews(comic);
  const statistics = {
    ...(score ? { rating: score } : {}),
    ...(comic.follows != null ? { favorites: comic.follows } : {}),
    ...(views != null ? { views } : {}),
  };

  return {
    title: displayTitle(comic, showTeam),
    coverImage: coverOf(comic, origin) || webUrl,
    webUrl,
    rating: contentRating(comic),
    status: parseStatus(comic.originalStatus) ?? parseStatus(comic.uploadStatus),
    contentType,
    readingMode: readingMode(comic.readDirection, contentType, formats),
    summary: summary || undefined,
    additionalTitles: nonEmpty(
      (comic.altNames ?? []).map((name) => clean(name)).filter((name) => name && name !== comic.name)
    ),
    credits: nonEmpty(staff),
    genres: nonEmpty(genres),
    properties: nonEmpty(properties),
    additionalDetails: Object.keys(details).length ? details : undefined,
    endpoints: Object.keys(endpoints).length ? endpoints : undefined,
    statistics: Object.keys(statistics).length ? statistics : undefined,
  };
}

export interface EditionChapters {
  edition: ComicData;
  entries: ChapterData[];
}

/** Chapters from one or more editions, newest first. The first edition wins ties. */
export function toChapters(editions: EditionChapters[], origin: string): Chapter[] {
  const seen = new Set<string>();
  const chapters: Chapter[] = [];

  for (const { edition, entries } of editions) {
    const language = edition.translatedLanguage || undefined;
    const team = teamOf(edition);
    for (const entry of entries) {
      if ((entry.dbStatus ?? "normal") !== "normal" || !entry.id) continue;
      const number = chapterNumber(entry);
      const volume = finite(entry.volNum);
      const key =
        number == null
          ? `extra:${entry.id}`
          : [team.toLowerCase(), language ?? "", volume ?? "", number, entry.id].join("|");
      if (seen.has(key)) continue;
      seen.add(key);

      const label = [clean(entry.dname), clean(entry.title)]
        .filter((part, index, parts) => part && (index === 0 || part !== parts[0]))
        .join(": ");
      const named = team || clean(entry.srcTitle) || titleCase(entry.srcName);

      chapters.push({
        id: entry.id,
        index: 0,
        number: number ?? -1,
        volume,
        title: label || (number != null ? `Chapter ${number}` : "Chapter"),
        language,
        date: timestamp(entry.datePublic ?? entry.dateModify ?? entry.dateCreate),
        webUrl: absoluteUrl(entry.urlPath || `/chapter/${entry.id}`, origin),
        providers: named ? [{ id: named, name: named, links: [] }] : undefined,
      });
    }
  }

  chapters.sort((left, right) => {
    const leftNumber = left.number < 0 ? Number.NEGATIVE_INFINITY : left.number;
    const rightNumber = right.number < 0 ? Number.NEGATIVE_INFINITY : right.number;
    if (rightNumber !== leftNumber) return rightNumber - leftNumber;
    return (right.date?.getTime() ?? 0) - (left.date?.getTime() ?? 0);
  });
  chapters.forEach((chapter, index) => {
    chapter.index = index;
  });
  return chapters;
}

export function pageUrls(urls: readonly string[] | null | undefined, origin: string): string[] {
  return (urls ?? []).map((url) => hostedAsset(url, origin)).filter(Boolean);
}

/**
 * Editions of a work, best first: the reader's languages, then the longest run.
 * An edition with no language only stands in when nothing else matches.
 */
export function rankEditions(candidates: ComicData[], languages: string[]): ComicData[] {
  const live = candidates.filter(isLive);
  const preferred = languages.length
    ? live.filter((edition) => languages.includes(edition.translatedLanguage ?? ""))
    : live;
  return byLanguage(preferred.length > 0 ? preferred : live, languages);
}

/**
 * Editions whose chapters a merged list includes. The opened edition leads so a
 * chapter the reader already finished keeps its id.
 */
export function mergedEditions(comic: ComicData, languages: string[]): ComicData[] {
  const others = byLanguage(
    (comic.work?.comicNodes ?? [])
      .map((node) => node.data)
      .filter(
        (edition) =>
          edition.id !== comic.id &&
          isLive(edition) &&
          (languages.length === 0 || languages.includes(edition.translatedLanguage ?? ""))
      ),
    languages
  );
  return [comic, ...others];
}

/** One edition per work, for a ranked list. Search can ask for every edition. */
export function editionsForTitle(
  node: TitleNode,
  languages: string[],
  everyEdition: boolean
): ComicData[] {
  const ranked = rankEditions(
    (node.comicNodes ?? []).map((node) => node.data),
    languages
  );
  if (ranked.length === 0) return [];
  const chosen = everyEdition ? ranked : ranked.slice(0, 1);
  return chosen.map((edition) => ({
    ...node.data,
    id: edition.id,
    name: edition.name || node.data.name,
    subName: edition.subName,
    translatedLanguage: edition.translatedLanguage,
    chaps_normal: edition.chaps_normal ?? node.data.chaps_normal,
    urlPath: edition.urlPath,
  }));
}

export function publishedAt(chapter: ChapterData): number {
  return timestamp(chapter.datePublic ?? chapter.dateCreate)?.getTime() ?? 0;
}

export function allowsComic(
  comic: ComicData,
  filters: {
    types: string[];
    ratings: string[];
    languages: string[];
    genres?: string[];
    excludedGenres?: string[];
    formats?: string[];
    excludedFormats?: string[];
  }
): boolean {
  const type = (comic.type ?? "").toLowerCase();
  const language = (comic.translatedLanguage ?? "").toLowerCase();
  const types = new Set(filters.types.map((value) => value.toLowerCase()));
  const languages = new Set(filters.languages.map((value) => value.toLowerCase()));
  const ratings = new Set(filters.ratings.map((value) => value.toLowerCase()));
  const genres = new Set((filters.genres ?? []).map((value) => value.toLowerCase()));
  const excludedGenres = new Set((filters.excludedGenres ?? []).map((value) => value.toLowerCase()));
  const comicGenres = comic.genres ?? [];
  const formats = new Set((filters.formats ?? []).map((value) => value.toLowerCase()));
  const excludedFormats = new Set((filters.excludedFormats ?? []).map((value) => value.toLowerCase()));
  const comicFormats = comic.work?.data?.format_ids ?? [];
  return (
    (types.size === 0 || !type || types.has(type)) &&
    (languages.size === 0 || !language || languages.has(language)) &&
    (genres.size === 0 || comicGenres.some((genre) => genres.has(genre.toLowerCase()))) &&
    !comicGenres.some((genre) => excludedGenres.has(genre.toLowerCase())) &&
    (formats.size === 0 || comicFormats.some((format) => formats.has(format.toLowerCase()))) &&
    !comicFormats.some((format) => excludedFormats.has(format.toLowerCase())) &&
    ratings.has(ratingKey(comic))
  );
}

function isLive(edition: ComicData | null | undefined): edition is ComicData {
  return Boolean(edition?.id) && edition?.isPublic !== false && (edition?.dbStatus ?? "normal") === "normal";
}

function byLanguage(editions: ComicData[], languages: string[]): ComicData[] {
  const rank = (edition: ComicData): number => {
    const position = languages.indexOf(edition.translatedLanguage ?? "");
    return position === -1 ? languages.length : position;
  };
  return [...editions].sort(
    (left, right) => rank(left) - rank(right) || (right.chaps_normal ?? 0) - (left.chaps_normal ?? 0)
  );
}

function coverOf(comic: ComicData, origin: string): string {
  return hostedAsset(comic.urlCover, origin) || absoluteUrl(comic.remoteCoverUrl, origin);
}

function editionUrl(comic: ComicData, origin: string): string {
  return absoluteUrl(comic.urlPath || `/source/${comic.id}`, origin);
}

function displayTitle(comic: ComicData, showTeam: boolean): string {
  const name = clean(comic.name) || comic.id;
  const team = showTeam ? teamOf(comic) : "";
  if (!team) return name;
  const ending = name.toLowerCase();
  const tag = team.toLowerCase();
  if (ending.endsWith(`(${tag})`) || ending.endsWith(`[${tag}]`)) return name;
  return `${name} [${team}]`;
}

function teamOf(comic: ComicData): string {
  const stated = clean(comic.subName);
  if (stated && !MACHINE_TAG.test(stated)) return stated;
  const suffix = /[[(]([^[\])]+)[\])]\s*$/.exec(clean(comic.name))?.[1]?.trim() ?? "";
  return suffix && !MACHINE_TAG.test(suffix) ? suffix : "";
}

function contentRating(comic: ComicData): ContentRating {
  const rating = ratingKey(comic);
  if (rating === "erotica" || rating === "pornographic") return ContentRating.MATURE;
  if (rating === "suggestive") return ContentRating.SUGGESTIVE;
  return ContentRating.EVERYONE;
}

function ratingKey(comic: ComicData): string {
  const stated = (comic.contentRating ?? "").toLowerCase();
  const genres = (comic.genres ?? []).map((genre) => genre.toLowerCase());
  if (stated === "pornographic" || stated === "erotica" || genres.some((genre) => MATURE_GENRES.includes(genre))) {
    return stated === "pornographic" || genres.includes("hentai") || genres.includes("pornographic")
      ? "pornographic"
      : "erotica";
  }
  if (stated === "suggestive" || genres.some((genre) => SUGGESTIVE_GENRES.includes(genre))) {
    return "suggestive";
  }
  return stated || "safe";
}

function parseStatus(status: string | null | undefined): ContentStatus | undefined {
  switch ((status ?? "").toLowerCase()) {
    case "ongoing":
    case "releasing":
      return ContentStatus.ONGOING;
    case "completed":
      return ContentStatus.COMPLETED;
    case "hiatus":
      return ContentStatus.HIATUS;
    case "cancelled":
    case "canceled":
      return ContentStatus.CANCELLED;
    case "":
      return undefined;
    default:
      return ContentStatus.UNKNOWN;
  }
}

function parseContentType(type: string | null | undefined): ContentType {
  switch ((type ?? "").toLowerCase()) {
    case "manhwa":
      return ContentType.MANHWA;
    case "manhua":
      return ContentType.MANHUA;
    case "oel":
    case "cartoon":
    case "western":
    case "comic":
      return ContentType.COMIC;
    default:
      return ContentType.MANGA;
  }
}

function readingMode(
  direction: string | null | undefined,
  contentType: ContentType,
  formats: string[]
): ReadingMode {
  const value = (direction ?? "").toLowerCase();
  if (value === "ttb" || value === "vertical") return ReadingMode.VERTICAL;
  if (value === "ltr") return ReadingMode.PAGED_COMIC;
  if (value === "rtl") return ReadingMode.PAGED_MANGA;
  if (formats.some((format) => /long_?strip|webtoon|web_comic/.test(format))) {
    return ReadingMode.VERTICAL;
  }
  if (contentType === ContentType.MANHWA || contentType === ContentType.MANHUA) {
    return ReadingMode.VERTICAL;
  }
  if (contentType === ContentType.COMIC) return ReadingMode.PAGED_COMIC;
  return ReadingMode.PAGED_MANGA;
}

function chapterNumber(chapter: ChapterData): number | undefined {
  const raw = chapter.chaNum ?? chapter.serial;
  const parsed = typeof raw === "string" ? Number.parseFloat(raw) : raw;
  if (typeof parsed === "number" && Number.isFinite(parsed) && parsed >= 0) return parsed;
  const fromName = /(?:chapter|ch\.?)[\s_]*(\d+(?:\.\d+)?)/i.exec(chapter.dname ?? "");
  if (!fromName) return undefined;
  const number = Number.parseFloat(fromName[1]);
  return Number.isFinite(number) ? number : undefined;
}

function timestamp(value: number | string | null | undefined): Date | undefined {
  if (typeof value === "string" && !/^\d+$/.test(value.trim())) {
    const written = new Date(value);
    return Number.isNaN(written.getTime()) ? undefined : written;
  }
  const number = typeof value === "string" ? Number.parseInt(value, 10) : value;
  if (number == null || !Number.isFinite(number) || number <= 0) return undefined;
  const date = new Date(number < 1e12 ? number * 1000 : number);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function publicationRun(comic: ComicData): string {
  const from = comic.originalPubFrom?.y;
  const till = comic.originalPubTill?.y;
  if (!from) return "";
  return till && till !== from ? `${from}–${till}` : String(from);
}

function totalViews(comic: ComicData): number | undefined {
  const buckets = comic.views ?? [];
  const total = buckets.find((bucket) => bucket?.field === TOTAL_VIEWS)?.count;
  if (typeof total === "number" && Number.isFinite(total)) return total;
  const counts = buckets
    .map((bucket) => bucket?.count)
    .filter((count): count is number => typeof count === "number" && Number.isFinite(count));
  return counts.length > 0 ? Math.max(...counts) : undefined;
}

function trackerIds(sites: TrackingSites | null | undefined): Record<string, string> {
  const ids: Record<string, string> = {};
  if (!sites) return ids;
  for (const [field, key] of TRACKERS) {
    const value = clean(String(sites[field] ?? ""));
    if (!value) continue;
    const id = /^https?:\/\//i.test(value)
      ? value.split(/[?#]/)[0].replace(/\/+$/, "").split("/").pop()
      : value;
    if (id) ids[key] = id;
  }
  return ids;
}

function names(nodes: { data?: { name?: string | null } | null }[] | null | undefined): string[] {
  return (nodes ?? []).map((node) => clean(node.data?.name)).filter(Boolean);
}

function credits(primary: string[], fallback: string[] | null | undefined, role: string): Credit[] {
  const people = primary.length > 0 ? primary : (fallback ?? []).map(clean).filter(Boolean);
  return people.map((name) => ({ name, role }));
}

function dedupeCredits(credits: Credit[]): Credit[] {
  const seen = new Set<string>();
  return credits.filter((credit) => {
    const key = `${credit.role}:${credit.name.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function uniqueTags(values: string[]): Tag[] {
  const seen = new Set<string>();
  const tags: Tag[] = [];
  for (const value of values) {
    const title = formatLabel(value);
    const id = value.trim().toLowerCase();
    if (!title || seen.has(id)) continue;
    seen.add(id);
    tags.push({ id, title });
  }
  return tags;
}

function sections(groups: [string, string, Tag[]][]): TagSection[] {
  return groups
    .filter(([, , tags]) => tags.length > 0)
    .map(([id, title, tags]) => ({ id, title, tags }));
}

function formatLabel(value: string): string {
  return titleCase(value.trim().replace(/[_-]+/g, " "));
}

function titleCase(value: string | null | undefined): string {
  return clean(value)
    .split(/\s+/)
    .map((word) => (word ? word.charAt(0).toUpperCase() + word.slice(1) : word))
    .join(" ");
}

function plainText(value: string | null | undefined): string {
  return clean(
    (value ?? "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
  );
}

function numeric(value: number | string | null | undefined): number | undefined {
  const number = typeof value === "string" ? Number.parseFloat(value) : value;
  return typeof number === "number" && Number.isFinite(number) && number > 0 ? number : undefined;
}

function finite(value: number | string | null | undefined): number | undefined {
  const number = typeof value === "string" ? Number.parseFloat(value) : value;
  return typeof number === "number" && Number.isFinite(number) && number >= 0 ? number : undefined;
}

function clean(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function nonEmpty<T>(values: T[] | undefined): T[] | undefined {
  return values && values.length > 0 ? values : undefined;
}
