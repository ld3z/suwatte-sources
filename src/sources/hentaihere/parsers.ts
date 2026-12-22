import {
  Chapter,
  ChapterPage,
  Content,
  ContentRating,
  ContentStatus,
  ContentType,
  Credit,
  Item,
  ItemListDestination,
  ReadingMode,
  Tag,
  TagSection,
} from "@suwatte/toolchain";
import { load } from "cheerio/slim";

import {
  BASE_URL,
  QUERY_LIST_PREFIX,
  TitleDisplay,
  normalizeType,
  typeTitle,
} from "./constants";
import { formatTerm } from "./search";
import { Preferences } from "./settings";
import {
  ParsedCard,
  ParsedChapter,
  ParsedDetail,
  ParsedListingResult,
  ParsedTagEntry,
  ReaderData,
  TagNamespace,
} from "./types";

const GALLERY_HREF_RE = /\/(?:original|doujinshi|imageset|video|gallery)\/(\d+)/i;

export function galleryUrl(id: string | number): string {
  return `${BASE_URL}/doujinshi/${id}`;
}

export function readerUrl(
  id: string | number,
  chapterId: string | number
): string {
  return `${BASE_URL}/reader/${id}/${chapterId}/page-1`;
}

export function decodeEntities(raw: string): string {
  let text = raw;
  for (let i = 0; i < 2; i++) {
    if (!text.includes("&")) break;
    const decoded = load(text, null, false).text();
    if (decoded === text) break;
    text = decoded;
  }
  return text.trim();
}

/** Strips `[Circle (Artist)]`, `(Event)` and `[English]` annotations. */
export function cleanShortTitle(raw: string): string {
  const stripped = raw
    .replace(/\[[^\]]*]|\([^)]*\)|\{[^}]*\}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return stripped || raw.trim();
}

export function selectTitle(
  fullTitle: string,
  display: TitleDisplay
): string {
  if (display === "clean") return cleanShortTitle(fullTitle);
  return fullTitle.trim() || "Untitled";
}

export function absoluteUrl(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const value = raw.trim();
  if (!value || value.startsWith("data:")) return undefined;
  if (value.startsWith("//")) return `https:${value}`;
  if (value.startsWith("/")) return `${BASE_URL}${value}`;
  if (/^https?:\/\//i.test(value)) return value;
  return `${BASE_URL}/${value}`;
}

export function parseCount(text?: string | null): number | undefined {
  if (!text) return undefined;
  const match = /([\d,]+)/.exec(text.replace(/\u00a0/g, " "));
  if (!match) return undefined;
  const n = parseInt(match[1].replace(/,/g, ""), 10);
  return Number.isFinite(n) ? n : undefined;
}

function parseRating(text?: string | null): number | undefined {
  if (!text) return undefined;
  const match = /(\d+(?:\.\d+)?)/.exec(text.replace(",", "."));
  if (!match) return undefined;
  const n = parseFloat(match[1]);
  return Number.isFinite(n) ? n : undefined;
}

/** Parses site-relative "3 hours ago" style timestamps. */
export function parseRelativeDate(text?: string | null): Date | undefined {
  if (!text) return undefined;
  const clean = text.trim().toLowerCase();
  if (!clean) return undefined;
  const now = Date.now();
  if (clean.includes("just now") || clean.includes("today")) {
    return new Date(now);
  }
  if (clean.includes("yesterday")) {
    return new Date(now - 24 * 60 * 60 * 1000);
  }
  const match =
    /(\d+)\s*(second|minute|hour|day|week|month|year)s?\s*ago/.exec(clean);
  if (!match) return undefined;
  const amount = parseInt(match[1], 10);
  const units: Record<string, number> = {
    second: 1000,
    minute: 60 * 1000,
    hour: 60 * 60 * 1000,
    day: 24 * 60 * 60 * 1000,
    week: 7 * 24 * 60 * 60 * 1000,
    month: 30 * 24 * 60 * 60 * 1000,
    year: 365 * 24 * 60 * 60 * 1000,
  };
  const ms = units[match[2]];
  return ms ? new Date(now - amount * ms) : undefined;
}

function tagSlug(href: string, name: string): { id?: string; slug: string } {
  const match = /\/(\d+)-([^/?#]+)/.exec(href);
  return {
    id: match?.[1],
    slug: match?.[2]?.toLowerCase() || name.toLowerCase().replace(/\s+/g, "-"),
  };
}

function parseCard(
  $: ReturnType<typeof load>,
  el: any
): ParsedCard | null {
  const $card = $(el);
  const $coverLink = $card.find("a.card-cover[href]").first();
  const $href = $coverLink.length
    ? $coverLink
    : $card
        .find(
          "h2 a[href], a[href*='/original/'], a[href*='/doujinshi/'], a[href*='/imageset/'], a[href*='/video/']"
        )
        .first();
  const href = $href.attr("href") ?? $card.attr("href") ?? "";
  const id = $card.attr("data-book") ?? GALLERY_HREF_RE.exec(href)?.[1];
  if (!id || !/^\d+$/.test(id)) return null;

  const $img = $card.find("picture img[src]").first();
  const alt = $img.attr("alt") ?? "";
  const rawTitle =
    decodeEntities($card.find(".card-pop p a").first().text()) ||
    decodeEntities($card.find(".card-text h3").first().text()) ||
    decodeEntities($card.find("h2 a").first().text()) ||
    decodeEntities(alt);
  if (!rawTitle) return null;

  const tagIdsRaw =
    $card.attr("data-tags") ?? $card.parent("[data-tags]").attr("data-tags");
  const tagIds = tagIdsRaw
    ? tagIdsRaw
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean)
    : [];
  if (tagIds.length === 0) {
    $card.find("a.chip[href]").each((_, chip) => {
      const chipHref = $(chip).attr("href") ?? "";
      const idMatch = /\/(?:content|category|artist|parody|character|group)\/(\d+)-/.exec(
        chipHref
      );
      if (idMatch && !tagIds.includes(idMatch[1])) tagIds.push(idMatch[1]);
    });
  }

  const typeRaw =
    decodeEntities($card.find('.card-pop a[href*="/browse/"]').first().text()) ||
    decodeEntities($card.find("p a[href*='/artist/']").first().text()) ||
    href.split("/").filter(Boolean)[0];
  const artistText = $card
    .find("p")
    .filter((_, el) => /by\s+/i.test($(el).text()))
    .first()
    .text();
  const artistMatch = /by\s+(.+)$/i.exec(decodeEntities(artistText));

  const stars = /--stars:\s*(\d+(?:\.\d+)?)%/.exec(
    $card.find(".card-stars").first().attr("style") ?? ""
  );
  const rating = stars ? parseFloat(stars[1]) / 20 : undefined;

  return {
    id,
    title: rawTitle,
    coverImage: absoluteUrl($img.attr("src")),
    webUrl: absoluteUrl(href),
    tagIds,
    type: normalizeType(typeRaw),
    artist: artistMatch?.[1]?.trim() || undefined,
    pages: parseCount($card.find('[title="Pages"]').first().text()),
    views: parseCount($card.find('[title="Views"]').first().text()),
    rating: rating !== undefined && Number.isFinite(rating) ? rating : undefined,
  };
}

export function parseListingHtml(html: string): ParsedListingResult {
  const $ = load(html);
  const items: ParsedCard[] = [];
  const seen = new Set<string>();

  $("article.card[data-book], li[data-ranked]").each((_, el) => {
    const card = parseCard($, el);
    if (!card || seen.has(card.id)) return;
    seen.add(card.id);
    items.push(card);
  });

  const totalAttr = $("[data-results-count]").first().attr("data-total");
  const totalText =
    totalAttr ||
    $("[data-pager-count] b").first().text() ||
    $("[data-search-total]").first().text();
  let total = parseCount(totalText);
  if (total === undefined) {
    const maxPage = parseInt($("input#pager-page").first().attr("max") ?? "", 10);
    if (Number.isFinite(maxPage) && maxPage > 0) {
      total = maxPage * (parseCount($("[data-pager-count] b").first().text()) ?? 1);
    }
  }

  const hasNextPage =
    $('a[rel="next"]').length > 0 ||
    $('nav[aria-label="Pages"] a[href*="page-"]').length > 0;

  return { items, total, hasNextPage };
}

function parseNamespace(href: string): TagNamespace {
  const first = href.split("/").filter(Boolean)[0]?.toLowerCase();
  if (
    first === "category" ||
    first === "content" ||
    first === "artist" ||
    first === "parody" ||
    first === "character" ||
    first === "group"
  ) {
    return first;
  }
  return "content";
}

export function parseDetailHtml(
  html: string,
  fallbackId?: string
): ParsedDetail {
  const $ = load(html);
  const $title = $("#book-title").first();
  if ($title.length === 0) {
    throw new Error("Gallery not found or unavailable on HentaiHere.");
  }

  const canonical = $('link[rel="canonical"]').attr("href") ?? "";
  const id =
    ($("[data-continue-book]").first().attr("data-continue-book") ?? "").trim() ||
    GALLERY_HREF_RE.exec(canonical)?.[1] ||
    (fallbackId ?? "").trim();
  const title = decodeEntities($title.attr("title") || $title.text());
  if (!id || !title) {
    throw new Error("Could not parse gallery details from HentaiHere.");
  }

  const altTitle = decodeEntities($title.next("p").first().text());
  const alternateTitles =
    altTitle && altTitle !== title ? [altTitle] : [];

  const coverImage =
    absoluteUrl($("[data-book-cover] img").first().attr("src")) ?? "";
  const webUrl = absoluteUrl(canonical) ?? galleryUrl(id);

  const rating = parseRating($("[data-book-rating] b").first().text());
  const ratingCount = parseCount(
    $("[data-book-rating] span").last().text()
  );

  let views: number | undefined;
  let rank: string | undefined;
  let updatedText: string | undefined;
  $("[data-book-numbers] > a, [data-book-numbers] > span").each((_, el) => {
    const label = decodeEntities($(el).find("> span").first().text()).toLowerCase();
    const value = decodeEntities($(el).find("> b").first().text());
    if (label.startsWith("view")) views = parseCount(value);
    else if (label.startsWith("rank")) rank = value;
    else if (label.startsWith("update")) updatedText = value;
  });

  let status: string | undefined;
  let released: string | undefined;
  let type: string | undefined;
  const artists: ParsedTagEntry[] = [];
  $('dl[aria-label="Details"] > div').each((_, el) => {
    const label = decodeEntities($(el).find("dt").first().text()).toLowerCase();
    const $dd = $(el).find("dd").first();
    const value = decodeEntities($dd.text());
    if (label === "artist") {
      $dd.find('a[href*="/artist/"]').each((__, link) => {
        const href = $(link).attr("href") ?? "";
        const name = decodeEntities($(link).text());
        if (!name) return;
        const { id: tagId, slug } = tagSlug(href, name);
        artists.push({
          name,
          namespace: "artist",
          slug,
          id: tagId,
        });
      });
    } else if (label === "status") {
      status = value;
    } else if (label === "released") {
      released = value;
    } else if (label === "type") {
      type = normalizeType(value);
    }
  });

  const tags: ParsedTagEntry[] = [];
  $('ul[aria-label="Tags"] li a.chip').each((_, el) => {
    const href = $(el).attr("href") ?? "";
    const name = decodeEntities($(el).text());
    if (!name) return;
    const { id: tagId, slug } = tagSlug(href, name);
    tags.push({
      name,
      namespace: parseNamespace(href),
      slug,
      id: tagId,
    });
  });

  const chapters: ParsedChapter[] = [];
  $("select[data-preview-select] option").each((_, el) => {
    const value = ($(el).attr("value") ?? "").trim();
    const readPath = ($(el).attr("data-read") ?? "").trim();
    if (!value || !readPath) return;
    const text = decodeEntities($(el).text());
    const numberMatch = /chapter\s+(\d+)/i.exec(text);
    const secondaryNumber =
      /\/reader\/[^/]+\/(\d+)/i.exec(readPath)?.[1] ?? /(\d+)/.exec(value)?.[1];
    const number = numberMatch
      ? parseInt(numberMatch[1], 10)
      : secondaryNumber
        ? parseInt(secondaryNumber, 10)
        : chapters.length + 1;
    const chapterTitle = text
      .replace(/^chapter\s+\d+\s*[-–—:]\s*/i, "")
      .replace(/\s*\(latest\)\s*$/i, "")
      .trim();
    chapters.push({
      id: value,
      number: Number.isFinite(number) && number > 0 ? number : chapters.length + 1,
      title: chapterTitle || `Chapter ${number}`,
      readPath,
      addedText: ($(el).attr("data-added") ?? "").trim() || undefined,
    });
  });

  // Video entries list their chapters as episodes instead of reader pages.
  // They are kept in the list (so details stay valid) but the image reader
  // can't open them; `video:` ids make that explicit.
  $("section#episodes ol li a[href*='/episode-']").each((_, el) => {
    const href = ($(el).attr("href") ?? "").trim();
    const episode = /episode-(\d+)/i.exec(href)?.[1];
    if (!episode) return;
    if (chapters.some((chapter) => chapter.id === `video:${episode}`)) return;
    const title = decodeEntities($(el).text()).trim() || `Episode ${episode}`;
    chapters.push({
      id: `video:${episode}`,
      number: Number(episode),
      title,
      readPath: href,
    });
  });

  if (chapters.length === 0) {
    const readHref =
      $("[data-continue-book][href*='/reader/']").first().attr("href") ??
      "";
    const chapterId = /\/reader\/[^/]+\/(\d+)/i.exec(readHref)?.[1];
    if (chapterId) {
      chapters.push({
        id: chapterId,
        number: 1,
        title: "Chapter 1",
        readPath: readHref,
      });
    }
  }

  return {
    id,
    title,
    alternateTitles,
    coverImage,
    webUrl,
    type,
    status,
    released,
    tags,
    artists,
    rating,
    ratingCount,
    views,
    rank,
    updatedText,
    chapters,
  };
}

export function parseReaderData(html: string): ReaderData | null {
  const match =
    /<script[^>]+data-reader-data[^>]*>([\s\S]*?)<\/script>/i.exec(html) ??
    /window\.readerData\s*=\s*([\s\S]*?)\s*;?\s*(?:<\/script>|$)/i.exec(html) ??
    /<script[^>]+type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/i.exec(
      html
    );
  if (!match) return null;
  try {
    const raw = JSON.parse(match[1].trim()) as {
      images?: unknown;
      avif?: unknown;
      title?: unknown;
      chapterUrl?: unknown;
    };
    const images = Array.isArray(raw.images)
      ? raw.images.filter((v): v is string => typeof v === "string")
      : [];
    if (!images.length) return null;
    return {
      images,
      avif: Array.isArray(raw.avif)
        ? raw.avif.filter((v): v is string => typeof v === "string")
        : undefined,
      title: typeof raw.title === "string" ? raw.title : undefined,
      chapterUrl:
        typeof raw.chapterUrl === "string" ? raw.chapterUrl : undefined,
    };
  } catch {
    return null;
  }
}

function linkedTag(ns: string, entry: ParsedTagEntry, label = entry.name): Tag {
  const query = formatTerm(entry.name, ns === "artist" ? "artist" : "tag");
  return {
    id: `${ns}:${entry.slug || entry.name}`,
    title: label,
    destination: ItemListDestination(
      { key: `${QUERY_LIST_PREFIX}${query}` },
      label
    ),
  };
}

export function isCardVisible(card: ParsedCard, prefs: Preferences): boolean {
  return !(
    prefs.excludedTypes.length > 0 &&
    card.type &&
    prefs.excludedTypes.includes(card.type)
  );
}

export function cardToItem(card: ParsedCard, prefs: Preferences): Item {
  const subtitleParts = [
    typeTitle(card.type),
    card.artist,
    card.pages ? `${card.pages} pages` : undefined,
  ].filter(Boolean);
  return {
    id: card.id,
    title: selectTitle(card.title, prefs.titleDisplay),
    subtitle: subtitleParts.join(" · ") || undefined,
    coverImage: card.coverImage,
    webUrl: card.webUrl ?? galleryUrl(card.id),
    statistics: {
      rating: card.rating,
      views: card.views,
    },
    rating: ContentRating.MATURE,
  };
}

export function detailToItem(detail: ParsedDetail, prefs: Preferences): Item {
  return {
    id: detail.id,
    title: selectTitle(detail.title, prefs.titleDisplay),
    subtitle: typeTitle(detail.type),
    coverImage: detail.coverImage || undefined,
    webUrl: detail.webUrl,
    statistics: {
      rating: detail.rating,
      views: detail.views,
    },
    rating: ContentRating.MATURE,
  };
}

export function toChapters(detail: ParsedDetail): Chapter[] {
  return detail.chapters.map((chapter: ParsedChapter, index: number) => ({
    id: chapter.id,
    index,
    number: chapter.number,
    title: chapter.title,
    date: parseRelativeDate(chapter.addedText),
    webUrl: absoluteUrl(chapter.readPath) ?? readerUrl(detail.id, chapter.id),
  }));
}

export function toContent(
  detail: ParsedDetail,
  prefs: Preferences
): Content {
  const primaryTitle = selectTitle(detail.title, prefs.titleDisplay);
  const additionalTitles = detail.alternateTitles.filter(
    (title) => title && title !== primaryTitle
  );

  const credits: Credit[] = [
    ...detail.artists.map((artist) => ({
      name: artist.name,
      role: "Artist",
      destination: linkedTag("artist", artist).destination,
    })),
    ...detail.tags
      .filter((tag) => tag.namespace === "group")
      .map((group) => ({
        name: group.name,
        role: "Circle",
        destination: linkedTag("group", group).destination,
      })),
  ];

  const genres: Tag[] = detail.tags
    .filter((tag) => tag.namespace === "content")
    .map((tag) => linkedTag("tag", tag));

  const propertySections: { id: string; title: string; ns: TagNamespace }[] = [
    { id: "categories", title: "Categories", ns: "category" },
    { id: "parodies", title: "Parodies", ns: "parody" },
    { id: "characters", title: "Characters", ns: "character" },
    { id: "groups", title: "Groups", ns: "group" },
  ];
  const properties: TagSection[] = propertySections
    .map((section) => ({
      id: section.id,
      title: section.title,
      tags: detail.tags
        .filter((tag) => tag.namespace === section.ns)
        .map((tag) => linkedTag(section.ns, tag)),
    }))
    .filter((section) => section.tags.length > 0);

  const details: Record<string, string> = {};
  if (detail.type) details["Type"] = typeTitle(detail.type) ?? detail.type;
  if (detail.status) details["Status"] = detail.status;
  if (detail.released) details["Released"] = detail.released;
  if (detail.rank) details["Rank today"] = detail.rank;
  if (detail.views !== undefined) details["Views"] = String(detail.views);
  if (detail.updatedText) details["Updated"] = detail.updatedText;
  if (detail.alternateTitles.length) {
    details["Alternate Title"] = detail.alternateTitles.join(", ");
  }
  details["Chapters"] = String(detail.chapters.length);
  details["Gallery ID"] = `#${detail.id}`;

  const status = /ongoing/i.test(detail.status ?? "")
    ? ContentStatus.ONGOING
    : /completed/i.test(detail.status ?? "")
      ? ContentStatus.COMPLETED
      : ContentStatus.UNKNOWN;

  return {
    title: primaryTitle,
    additionalTitles: additionalTitles.length
      ? additionalTitles
      : undefined,
    coverImage: detail.coverImage,
    webUrl: detail.webUrl,
    rating: ContentRating.MATURE,
    status,
    contentType: detail.type === "video" ? ContentType.COMIC : ContentType.MANGA,
    readingMode: ReadingMode.PAGED_MANGA,
    statistics: {
      rating: detail.rating,
      views: detail.views,
    },
    credits: credits.length ? credits : undefined,
    genres: genres.length ? genres : undefined,
    properties: properties.length ? properties : undefined,
    additionalDetails: details,
    chapters: toChapters(detail),
  };
}

export function toChapterPages(
  data: ReaderData,
  imageFormat: "webp" | "avif" = "webp"
): ChapterPage[] {
  const selectedImages =
    imageFormat === "avif" &&
    data.avif &&
    data.avif.length === data.images.length
      ? data.avif
      : data.images;
  return selectedImages
    .map((url) => absoluteUrl(url))
    .filter((url): url is string => !!url)
    .map((url) => ({ url }));
}
