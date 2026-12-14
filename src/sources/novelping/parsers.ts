import {
  Chapter,
  Content,
  ContentRating,
  ContentStatus,
  ContentType,
  Credit,
  Item,
  PagedItemList,
  Tag,
  TagSection,
} from "@suwatte/toolchain";
import { load } from "cheerio/slim";

import { BASE_URL } from "./constants";
import {
  escapeHtml,
  fullCoverUrl,
  nonEmpty,
  resolveChapterNumbers,
} from "./utils";

const MATURE_GENRES = ["adult", "smut"];
const SUGGESTIVE_GENRES = ["mature", "ecchi"];

/** Block tags that carry chapter prose; everything else in `#chr-content` is dropped. */
const TEXT_TAGS = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6",
  "blockquote", "hr", "ul", "ol", "table", "pre",
]);

/** Extracts the novel slug from a `/book/{slug}` or `/book/{slug}/{chapter}` URL. */
export function bookIdFromUrl(url: string | undefined): string | null {
  const match = url?.match(/\/book\/([^/?#]+)/);
  return match ? match[1] : null;
}

/** Extracts a novel slug from a pasted `novelping.com/book/...` URL. */
export function parseDeepLinkSlug(query: string | undefined): string | null {
  if (!query) return null;
  const match = query.match(/novelping\.com\/book\/([^/?#\s]+)/i);
  return match ? match[1] : null;
}

export function bookUrl(contentId: string): string {
  return `${BASE_URL}/book/${contentId}`;
}

export function chapterUrl(contentId: string, chapterId: string): string {
  return `${BASE_URL}/book/${contentId}/${chapterId}`;
}

// ================================ Listings ================================

export function parseListing(html: string): PagedItemList {
  const $ = load(html);
  const seen = new Set<string>();
  const items: Item[] = [];

  $(".list-novel .row").each((_, el) => {
    const $el = $(el);
    const $link = $el.find(".novel-title a").first();
    if ($link.length === 0) return;

    const id = bookIdFromUrl($link.attr("href"));
    if (!id || seen.has(id)) return;
    seen.add(id);

    const $img = $el.find("img.cover").first();
    const coverImage = fullCoverUrl($img.attr("data-src") || $img.attr("src"));
    const latestChapter = $el.find(".chapter-title").first().text().trim();
    const author = $el.find(".author").first().text().trim();

    items.push({
      id,
      title: $link.text().trim() || $link.attr("title")?.trim() || id,
      subtitle: latestChapter || author || undefined,
      coverImage: coverImage || undefined,
      webUrl: bookUrl(id),
      rating: ContentRating.EVERYONE,
    });
  });

  const $next = $(".pagination li.next");
  const isLastPage = $next.length === 0 || $next.hasClass("disabled");

  return {
    items,
    isLastPage,
  };
}

// ================================ Content =================================

export function parseContent(html: string, contentId: string): Content {
  const $ = load(html);
  const webUrl = bookUrl(contentId);

  const title =
    $("h3.title, h1.title").first().text().trim() ||
    $('meta[property="og:title"]').attr("content")?.trim() ||
    contentId;

  const $cover = $(".book img").first();
  const coverImage = fullCoverUrl($cover.attr("data-src") || $cover.attr("src"));

  let statusText: string | undefined;
  const additionalTitles: string[] = [];
  const credits: Credit[] = [];
  const genres: Tag[] = [];
  const tags: Tag[] = [];
  const details: Record<string, string> = {};

  $(".info-meta li").each((_, el) => {
    const $li = $(el);
    const heading = $li.find("h3").first().text().trim().toLowerCase().replace(/:$/, "");
    if (!heading) return;

    if (heading.includes("alternative")) {
      const value = stripHeading($li).trim();
      for (const alt of value.split(/[,;]/)) {
        const cleaned = alt.trim();
        if (cleaned && cleaned !== title && !additionalTitles.includes(cleaned)) {
          additionalTitles.push(cleaned);
        }
      }
    } else if (heading === "author") {
      const links = $li.find("a").toArray();
      if (links.length > 0) {
        for (const a of links) {
          const name = $(a).text().trim();
          if (name) credits.push({ name, role: "Author" });
        }
      } else {
        const name = stripHeading($li).trim();
        if (name) credits.push({ name, role: "Author" });
      }
    } else if (heading === "genre") {
      $li.find("a").each((__, a) => {
        const name = $(a).text().trim();
        const slug = $(a).attr("href")?.match(/\/novelping-genres\/([^/?#]+)/)?.[1];
        if (name) genres.push({ id: slug ?? name.toLowerCase(), title: name });
      });
    } else if (heading === "status") {
      statusText = $li.find("a").first().text().trim() || stripHeading($li).trim();
    } else if (heading === "publishers" || heading === "publisher") {
      const publisher = stripHeading($li).trim();
      if (publisher) details["Publisher"] = publisher;
    } else if (heading === "tag" || heading === "tags") {
      $li.find("a").each((__, a) => {
        const name = $(a).text().trim();
        const slug = $(a).attr("href")?.match(/\/tag\/([^/?#]+)/)?.[1];
        if (name) tags.push({ id: slug ?? name.toLowerCase(), title: name });
      });
    } else if (heading.includes("year")) {
      const year = stripHeading($li).trim();
      if (year) details["Year"] = year;
    }
  });

  const ratingRaw = $('[itemprop="ratingValue"]').first().text().trim();
  const ratingScore = Number(ratingRaw);
  if (ratingRaw && !isNaN(ratingScore) && ratingScore > 0) {
    details["Rating"] = `${ratingRaw} / 10`;
  }

  const summaryParagraphs = $(".desc-text p")
    .toArray()
    .map((p) => $(p).text().trim())
    .filter((t) => t.length > 0);
  const summary =
    summaryParagraphs.length > 0
      ? summaryParagraphs.join("\n\n")
      : $(".desc-text").text().trim();

  const properties: TagSection[] =
    tags.length > 0 ? [{ id: "tags", title: "Tags", tags }] : [];

  const related = parseRelated($);

  return {
    title,
    coverImage,
    webUrl,
    rating: parseContentRating(genres),
    status: parseStatus(statusText),
    contentType: ContentType.NOVEL,
    summary: summary || undefined,
    additionalTitles: nonEmpty(additionalTitles),
    credits: nonEmpty(credits),
    genres: nonEmpty(genres),
    properties: nonEmpty(properties),
    additionalDetails: Object.keys(details).length > 0 ? details : undefined,
    collections:
      related.length > 0
        ? [{ id: "related", title: "Readers Also Read", items: related }]
        : undefined,
    statistics:
      !isNaN(ratingScore) && ratingScore > 0 ? { rating: ratingScore } : undefined,
    links: [{ title: "Website", url: webUrl }],
  };
}

function stripHeading($li: ReturnType<ReturnType<typeof load>>): string {
  const clone = $li.clone();
  clone.find("h3, button, .see-more").remove();
  return clone.text();
}

function parseRelated($: ReturnType<typeof load>): Item[] {
  const seen = new Set<string>();
  const items: Item[] = [];

  $(".related-novels__grid li.related-novel").each((_, el) => {
    const $el = $(el);
    const $link = $el.find("a.related-novel__link").first();
    const id = bookIdFromUrl($link.attr("href"));
    if (!id || seen.has(id)) return;
    seen.add(id);

    const $img = $el.find("img").first();
    const coverImage = fullCoverUrl($img.attr("data-src") || $img.attr("src"));
    const title =
      $el.find(".related-novel__title").first().text().trim() ||
      $link.attr("title")?.trim() ||
      id;
    const reason = $el.find(".related-novel__reason").first().text().trim();

    items.push({
      id,
      title,
      subtitle: reason || undefined,
      coverImage: coverImage || undefined,
      webUrl: bookUrl(id),
      rating: ContentRating.EVERYONE,
    });
  });

  return items;
}

function parseContentRating(genres: Tag[]): ContentRating {
  const names = genres.map((g) => g.title.toLowerCase());
  if (names.some((n) => MATURE_GENRES.includes(n))) return ContentRating.MATURE;
  if (names.some((n) => SUGGESTIVE_GENRES.includes(n))) return ContentRating.SUGGESTIVE;
  return ContentRating.EVERYONE;
}

function parseStatus(status?: string): ContentStatus {
  switch (status?.toLowerCase().trim()) {
    case "ongoing":
      return ContentStatus.ONGOING;
    case "completed":
      return ContentStatus.COMPLETED;
    case "hiatus":
      return ContentStatus.HIATUS;
    default:
      return ContentStatus.UNKNOWN;
  }
}

// ================================ Chapters ================================

/** Parses `/ajax/chapter-option?novelId=...`, returning chapters newest first. */
export function parseChapterOptions(html: string, contentId: string): Chapter[] {
  const $ = load(html);
  const raw: { id: string; title: string }[] = [];
  const seen = new Set<string>();

  $("option").each((_, el) => {
    const $opt = $(el);
    const id =
      $opt.attr("chapter-id")?.trim() ||
      $opt.attr("value")?.match(/\/book\/[^/]+\/([^/?#]+)/)?.[1];
    if (!id || seen.has(id)) return;
    seen.add(id);

    const title = $opt.text().trim() || id;
    raw.push({ id, title });
  });

  return finalizeChapters(raw, contentId);
}

/** Fallback parser for `/ajax/chapter-archive?novelId=...`, returning chapters newest first. */
export function parseChapterArchive(html: string, contentId: string): Chapter[] {
  const $ = load(html);
  const raw: { id: string; title: string }[] = [];
  const seen = new Set<string>();

  $("a[href*='/book/']").each((_, el) => {
    const $a = $(el);
    const id = $a.attr("href")?.match(/\/book\/[^/]+\/([^/?#]+)/)?.[1];
    if (!id || seen.has(id)) return;
    seen.add(id);

    const title =
      $a.find(".chapter-title").first().text().trim() ||
      $a.attr("title")?.trim() ||
      id;
    raw.push({ id, title });
  });

  return finalizeChapters(raw, contentId);
}

function finalizeChapters(
  raw: { id: string; title: string }[],
  contentId: string
): Chapter[] {
  const numbers = resolveChapterNumbers(
    raw.map((entry, idx) => ({ title: entry.title, position: idx + 1 }))
  );

  const chapters: Chapter[] = raw.map((entry, idx) => ({
    id: entry.id,
    index: 0,
    number: numbers[idx],
    title: entry.title,
    language: "en",
    webUrl: chapterUrl(contentId, entry.id),
  }));

  chapters.reverse();
  chapters.forEach((chapter, idx) => {
    chapter.index = idx;
  });
  return chapters;
}

// ============================== Chapter Text ==============================

/** Returns the chapter body as clean HTML, or null if the page has no chapter text. */
export function parseChapterText(html: string): string | null {
  const $ = load(html);
  const $content = $("#chr-content");
  if ($content.length === 0) return null;

  $content
    .find(
      "script, style, iframe, ins, noscript, .ads, .unlock-buttons, .hidden, [class*='ad-'], [id*='ads']"
    )
    .remove();

  const blocks = $content
    .children()
    .toArray()
    .filter((el) => TEXT_TAGS.has(el.tagName.toLowerCase()))
    .map((el) => {
      const $el = $(el);
      const tag = el.tagName.toLowerCase();
      if (tag !== "hr" && $el.text().trim().length === 0) return "";
      for (const name of Object.keys(el.attribs)) $el.removeAttr(name);
      return $.html($el);
    })
    .filter((block) => block.length > 0);

  if (blocks.length > 0) return blocks.join("\n");

  const lines = ($content.html() ?? "")
    .split(/<br\s*\/?>/i)
    .map((line) => load(line).text().trim())
    .filter((line) => line.length > 0);

  return lines.length > 0
    ? lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n")
    : null;
}
