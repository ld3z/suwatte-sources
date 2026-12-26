import {
  Chapter,
  ChapterPage,
  Content,
  ContentRating,
  ContentStatus,
  ContentType,
  Credit,
  Item,
  ReadingMode,
  Tag,
  TagSection,
} from "@suwatte/toolchain";
import { CheerioAPI, load } from "cheerio";

import {
  BASE_URL,
  ChapterMode,
  ContentRatingId,
  FORMAT_NAMES,
  GENRE_NAMES,
  THEME_NAMES,
} from "./constants";
import { extractChapterSlug, extractSeriesId } from "./search";
import {
  ParsedCard,
  ParsedChapterRow,
  ParsedChapterUpload,
  ParsedDetail,
  ParsedListing,
  ParsedSeriesPage,
} from "./types";

const GENRE_SET = new Set(GENRE_NAMES.map((name) => name.toLowerCase()));
const FORMAT_SET = new Set(FORMAT_NAMES.map((name) => name.toLowerCase()));
const THEME_SET = new Set(THEME_NAMES.map((name) => name.toLowerCase()));

const RELATIVE_TIME_UNITS: Record<string, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
  mo: 2_592_000_000,
  y: 31_536_000_000,
};

function cleanText(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Canonical comparison key for a series title. Webnex carries several catalog
 * entries for the same work (one per source/scanlation group) whose display
 * titles differ only by case or punctuation, so a plain string compare is not
 * enough to spot them.
 */
export function normalizeListingTitle(title: string): string {
  return cleanText(title)
    .toLocaleLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

export function toAbsoluteUrl(value: string | null | undefined): string {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  return `${BASE_URL}${trimmed.startsWith("/") ? "" : "/"}${trimmed}`;
}

/**
 * Resolves Next.js / React 19 out-of-order streaming placeholders (`$RS` and `$RC`)
 * in raw SSR HTML so every card, metadata row, and chapter row is intact in Cheerio.
 */
export function loadStreamedHtml(html: string): CheerioAPI {
  const swapPattern =
    /(?:\$RS\("([^"]+)","([^"]+)"\)|\$RC\("([^"]+)","([^"]+)"\))/g;
  const swaps: [string, string][] = [];
  for (const match of html.matchAll(swapPattern)) {
    // $RC records the ids in the opposite order from $RS.
    const sourceId = match[1] ?? match[4];
    const targetId = match[2] ?? match[3];
    if (sourceId && targetId) swaps.push([sourceId, targetId]);
  }

  // Strip `<script>` tags (including large Next.js RSC payloads) before parsing
  // with Cheerio; callers that need RSC data read directly from the raw HTML.
  const stripped = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  const $ = load(stripped);

  if (swaps.length > 0) {
    // Only wrap nodes that a swap actually references. Large SSR pages carry
    // thousands of id-bearing elements, and wrapping each one with $(el) is
    // wasted work when only a handful participate in streaming swaps.
    const wanted = new Set<string>();
    for (const [sourceId, targetId] of swaps) {
      wanted.add(sourceId);
      wanted.add(targetId);
    }
    const byId = new Map<string, ReturnType<typeof $>>();
    $("[id]").each((_, el) => {
      const id = el.attribs?.id;
      if (id && wanted.has(id) && !byId.has(id)) byId.set(id, $(el));
    });

    for (const [sourceId, targetId] of swaps) {
      const src = byId.get(sourceId);
      const target = byId.get(targetId);
      if (src && target) {
        target.replaceWith(src.contents());
        src.remove();
      }
    }
  }

  // Drop any unresolved streaming wrappers or loading skeletons.
  $('div[hidden][id^="S:"], .sk-page, .sk-card, .sk-hero').remove();
  return $;
}

export function parseRelativeDate(
  text: string | null | undefined,
  now = Date.now()
): Date | undefined {
  const trimmed = cleanText(text).toLowerCase();
  if (!trimmed) return undefined;
  if (trimmed === "just now") return new Date(now);

  const match = trimmed.match(/^(\d+)\s*(mo|s|m|h|d|w|y)\s+ago$/);
  if (!match) return undefined;
  const amount = Number(match[1]);
  const unitMs = RELATIVE_TIME_UNITS[match[2]];
  if (!Number.isFinite(amount) || !unitMs) return undefined;
  return new Date(now - amount * unitMs);
}

function parseIsoOrRelativeDate(
  iso: string | undefined,
  fallbackText?: string
): Date | undefined {
  if (iso) {
    const parsed = new Date(iso);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return parseRelativeDate(fallbackText);
}

// =============================== Browse =================================

export function parseBrowseHtml(html: string): ParsedListing {
  const $ = loadStreamedHtml(html);
  const items: ParsedCard[] = [];
  const seen = new Set<string>();
  const seenTitles = new Set<string>();

  $("article.card").each((_, element) => {
    const card = $(element);
    const link = card.find("a.card-link[href]").first();
    const href = link.attr("href") ?? "";
    const id = extractSeriesId(href);
    if (!id || seen.has(id)) return;

    const title = cleanText(card.find(".card-title").first().text());
    if (!title) return;
    const titleKey = normalizeListingTitle(title);
    if (!titleKey || seenTitles.has(titleKey)) return;
    seen.add(id);
    seenTitles.add(titleKey);

    const cover = toAbsoluteUrl(card.find("img.cover-img").first().attr("src"));
    const meta = card.find(".card-meta").first();
    const spans = meta
      .find("span")
      .map((__, span) => cleanText($(span).text()))
      .get()
      .filter(Boolean);

    let kind: string | undefined;
    let latestChapter: string | undefined;
    for (const part of spans) {
      if (/^(manga|manhwa|manhua)$/i.test(part)) {
        kind = part;
      } else if (/^ch\.?\s*/i.test(part)) {
        latestChapter = part.replace(/^ch\.?\s*/i, "Ch. ");
      }
    }

    const updatedAt = meta.find("time").first().attr("datetime") ?? undefined;
    items.push({
      id,
      href,
      title,
      cover: cover || undefined,
      kind,
      latestChapter,
      updatedAt,
    });
  });

  const countText = cleanText($(".results-count").first().text());
  const totalMatch = countText.match(/([\d,]+)\s+series/i);
  const total = totalMatch
    ? Number(totalMatch[1].replace(/,/g, ""))
    : undefined;

  let page: number | undefined;
  let totalPages: number | undefined;
  const stepperText = cleanText($(".page-stepper-text").first().text());
  const stepperMatch = stepperText.match(/([\d,]+)\s*\/\s*([\d,]+)/);
  if (stepperMatch) {
    page = Number(stepperMatch[1].replace(/,/g, ""));
    totalPages = Number(stepperMatch[2].replace(/,/g, ""));
  }

  const hasNextLink =
    $("nav.pagination a.pagination-step")
      .filter((_, el) => /^next$/i.test(cleanText($(el).text())))
      .length > 0;

  const hasNextPage =
    hasNextLink ||
    (page !== undefined && totalPages !== undefined && page < totalPages);

  return {
    items,
    total: Number.isFinite(total) ? total : undefined,
    page,
    totalPages,
    hasNextPage,
  };
}

export function cardToItem(card: ParsedCard): Item {
  const subtitleParts = [card.kind, card.latestChapter].filter(Boolean);
  return {
    id: card.id,
    title: card.title,
    subtitle: subtitleParts.length ? subtitleParts.join(" · ") : undefined,
    coverImage: card.cover,
    webUrl: `${BASE_URL}/manga/${card.id}`,
    rating: ContentRating.EVERYONE,
  };
}

// =============================== Series =================================

function extractRscChunks(html: string): string {
  const chunks: string[] = [];
  const pattern = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
  for (const match of html.matchAll(pattern)) {
    try {
      chunks.push(JSON.parse(`"${match[1]}"`));
    } catch {
      // Ignore malformed chunks.
    }
  }
  return chunks.join("\n");
}

function extractRscTaxonomy(rsc: string): { genres: string[]; tags: string[] } {
  const match = rsc.match(
    /"genres":(\[[^\]]*\]),"tags":(\[[^\]]*\])/
  );
  if (!match) return { genres: [], tags: [] };
  try {
    const genres = JSON.parse(match[1]);
    const tags = JSON.parse(match[2]);
    return {
      genres: Array.isArray(genres)
        ? genres.filter((x): x is string => typeof x === "string")
        : [],
      tags: Array.isArray(tags)
        ? tags.filter((x): x is string => typeof x === "string")
        : [],
    };
  } catch {
    return { genres: [], tags: [] };
  }
}

function parseContentRatingLabel(
  label: string | undefined
): ContentRatingId | undefined {
  const lower = cleanText(label).toLowerCase();
  if (lower.startsWith("pornographic") || lower.includes("18+")) {
    return "pornographic";
  }
  if (lower.startsWith("erotica")) return "erotica";
  if (lower.startsWith("suggestive")) return "suggestive";
  if (lower.startsWith("safe")) return "safe";
  return undefined;
}

function toContentRating(
  rating: ContentRatingId | undefined,
  genres: string[]
): ContentRating {
  if (rating === "pornographic" || rating === "erotica") {
    return ContentRating.MATURE;
  }
  if (rating === "suggestive") return ContentRating.SUGGESTIVE;
  if (rating === "safe") return ContentRating.EVERYONE;

  const lowerGenres = new Set(genres.map((g) => g.toLowerCase()));
  if (
    lowerGenres.has("adult") ||
    lowerGenres.has("hentai") ||
    lowerGenres.has("smut") ||
    lowerGenres.has("sexual violence")
  ) {
    return ContentRating.MATURE;
  }
  if (lowerGenres.has("ecchi") || lowerGenres.has("mature")) {
    return ContentRating.SUGGESTIVE;
  }
  return ContentRating.EVERYONE;
}

function parseStatus(status: string | undefined): ContentStatus {
  const lower = cleanText(status).toLowerCase();
  if (!lower) return ContentStatus.UNKNOWN;
  if (lower.includes("ongoing") || lower.includes("releasing")) {
    return ContentStatus.ONGOING;
  }
  if (lower.includes("completed") || lower.includes("complete")) {
    return ContentStatus.COMPLETED;
  }
  if (
    lower.includes("hiatus") ||
    lower.includes("season end") ||
    lower.includes("on hold") ||
    lower.includes("paused")
  ) {
    return ContentStatus.HIATUS;
  }
  if (
    lower.includes("cancel") ||
    lower.includes("dropped") ||
    lower.includes("discontinued") ||
    lower.includes("axed")
  ) {
    return ContentStatus.CANCELLED;
  }
  return ContentStatus.UNKNOWN;
}

function parseContentType(kind: string | undefined): ContentType {
  switch (cleanText(kind).toLowerCase()) {
    case "manhwa":
      return ContentType.MANHWA;
    case "manhua":
      return ContentType.MANHUA;
    default:
      return ContentType.MANGA;
  }
}

function parseTrackerLink(
  url: string
): { endpointKey?: string; title: string } | null {
  const trimmed = url.trim();
  if (!trimmed) return null;

  const anilist = trimmed.match(/anilist\.co\/manga\/(\d+)/i);
  if (anilist) return { endpointKey: "anilist", title: "AniList" };

  const mal = trimmed.match(/myanimelist\.net\/manga\/(\d+)/i);
  if (mal) return { endpointKey: "mal", title: "MyAnimeList" };

  const mu = trimmed.match(/mangaupdates\.com\/series\/([a-z0-9]+)/i);
  if (mu) return { endpointKey: "mangaupdates", title: "MangaUpdates" };

  const mb = trimmed.match(/mangabaka\.org\/([a-z0-9_-]+)/i);
  if (mb) return { endpointKey: "mangabaka", title: "MangaBaka" };

  const md = trimmed.match(/mangadex\.org\/title\/([a-z0-9-]+)/i);
  if (md) return { endpointKey: "mangadex", title: "MangaDex" };

  const comick = trimmed.match(/comick\.(?:dev|io)\/comic\/([a-z0-9_-]+)/i);
  if (comick) return { endpointKey: "comick", title: "ComicK" };

  return null;
}

function extractTrackerId(url: string): string | undefined {
  return (
    url.match(/anilist\.co\/manga\/(\d+)/i)?.[1] ??
    url.match(/myanimelist\.net\/manga\/(\d+)/i)?.[1] ??
    url.match(/mangaupdates\.com\/series\/([a-z0-9]+)/i)?.[1] ??
    url.match(/mangabaka\.org\/([a-z0-9_-]+)/i)?.[1] ??
    url.match(/mangadex\.org\/title\/([a-z0-9-]+)/i)?.[1] ??
    url.match(/comick\.(?:dev|io)\/comic\/([a-z0-9_-]+)/i)?.[1]
  );
}

function normalizeGroupName(raw: string | null | undefined): string | undefined {
  const cleaned = cleanText(raw);
  if (!cleaned) return undefined;
  const lower = cleaned.toLowerCase();
  if (lower === "unknown" || lower === "no group") return undefined;
  return cleaned;
}

function parseChapterNumber(raw: string): number {
  const text = cleanText(raw);
  const cleaned = text
    .replace(/^ch\.?\s*/i, "")
    .replace(/^chapter\s*/i, "");
  const match = cleaned.match(/(\d+(?:\.\d+)?)/);
  if (!match) {
    // Webnex puts "Oneshot" or a bare "Chapter" in the number slot of
    // single-chapter works. Number them 1 so the app lists them like any
    // other chapter instead of an unknown -1.
    return /^(?:one[-\s]?shot|ch(?:apter)?)$/i.test(text) ? 1 : -1;
  }
  const num = Number(match[1]);
  return Number.isFinite(num) && num >= 0 ? num : -1;
}

export function parseChapterList($: CheerioAPI): {
  chapters: ParsedChapterRow[];
  totalChapterPages: number;
} {
  const chapters: ParsedChapterRow[] = [];

  $("li.ch-row").each((_, element) => {
    const row = $(element);
    const primaryLink = row.find("a.ch-link[href]").first();
    const primarySlug = extractChapterSlug(primaryLink.attr("href") ?? "");
    if (!primarySlug) return;

    const numClone = primaryLink.find(".ch-num").first().clone();
    numClone.find(".visually-hidden").remove();
    const number = parseChapterNumber(numClone.text());

    const title = cleanText(primaryLink.find(".ch-title").first().text()) || undefined;
    const primaryTime = row.find("time.ch-time").first();
    const primaryDate = parseIsoOrRelativeDate(
      primaryTime.attr("datetime"),
      primaryTime.text()
    );
    const primaryGroup = normalizeGroupName(
      row.find(".ch-source-name, .ch-credit-group").first().text()
    );

    const uploads: ParsedChapterUpload[] = [
      {
        slug: primarySlug,
        group: primaryGroup,
        date: primaryDate,
        isPrimary: true,
      },
    ];
    const seenSlugs = new Set<string>([primarySlug]);

    row.find(".ch-sources-menu a.ch-sources-item[href]").each((__, altEl) => {
      const alt = $(altEl);
      const slug = extractChapterSlug(alt.attr("href") ?? "");
      if (!slug || seenSlugs.has(slug)) return;
      seenSlugs.add(slug);

      const group = normalizeGroupName(
        alt.find(".ch-sources-name").first().text()
      );
      const altDate =
        parseRelativeDate(alt.find(".ch-sources-time").first().text()) ??
        primaryDate;

      uploads.push({
        slug,
        group,
        date: altDate,
        isPrimary: false,
      });
    });

    chapters.push({ number, title, uploads });
  });

  let totalChapterPages = 1;
  $('.chapters nav.pagination a[href*="page="]').each((_, el) => {
    const href = $(el).attr("href") ?? "";
    const match = href.match(/[?&]page=(\d+)/);
    if (match) {
      const num = Number(match[1]);
      if (Number.isFinite(num) && num > totalChapterPages) {
        totalChapterPages = num;
      }
    }
  });

  // A markup change would otherwise show an empty chapter list with no error.
  const rowCount = $("li.ch-row").length;
  if (chapters.length === 0 && rowCount > 0) {
    throw new Error(
      `Webnex could not read any chapter from ${rowCount} rows; the chapter list markup changed.`
    );
  }

  return { chapters, totalChapterPages };
}

type RscElement = ["$", unknown, unknown, Record<string, unknown>];

function isRscElement(value: unknown): value is RscElement {
  return (
    Array.isArray(value) &&
    value.length >= 4 &&
    value[0] === "$" &&
    typeof value[3] === "object" &&
    value[3] !== null
  );
}

function hasRscClass(
  props: Record<string, unknown>,
  className: string
): boolean {
  const cls = props.className;
  if (typeof cls !== "string") return false;
  return cls === className || cls.split(/\s+/).includes(className);
}

/**
 * Fast JSON-based parser for Next.js RSC (`RSC: 1`) chapter pages.
 * Avoids downloading and Cheerio-parsing ~480 KB of SSR HTML per page on
 * long-running series (500+ chapters).
 */
export function parseRscChapterList(rsc: string): {
  chapters: ParsedChapterRow[];
  totalChapterPages: number;
} {
  const rawById = new Map<string, string>();
  const parsedById = new Map<string, unknown>();
  let chListLineId: string | undefined;
  let paginationRaw: string | undefined;

  for (const line of rsc.split("\n")) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const id = line.slice(0, colon);
    if (!/^[0-9a-f]+$/i.test(id)) continue;
    const payload = line.slice(colon + 1);
    if (!payload.startsWith("[") && !payload.startsWith("{")) continue;
    rawById.set(id, payload);
    if (!chListLineId && payload.includes('"className":"ch-list"')) {
      chListLineId = id;
    }
    if (!paginationRaw && payload.includes('"className":"pagination"')) {
      paginationRaw = payload;
    }
  }

  let totalChapterPages = 1;
  if (paginationRaw) {
    for (const match of paginationRaw.matchAll(/[?&]page=(\d+)/g)) {
      const num = Number(match[1]);
      if (Number.isFinite(num) && num > totalChapterPages) {
        totalChapterPages = num;
      }
    }
  }

  if (!chListLineId) {
    return { chapters: [], totalChapterPages };
  }

  const resolve = (value: unknown, depth = 0): unknown => {
    if (depth > 8 || typeof value !== "string") return value;
    const match = value.match(/^\$L?([0-9a-f]+)$/i);
    if (!match) return value;
    const id = match[1];
    if (parsedById.has(id)) return parsedById.get(id);
    const raw = rawById.get(id);
    if (!raw) return value;
    try {
      const parsed = JSON.parse(raw);
      parsedById.set(id, parsed);
      return parsed;
    } catch {
      return value;
    }
  };

  const extractText = (
    node: unknown,
    skipVisuallyHidden = false,
    depth = 0
  ): string => {
    if (depth > 16 || node === null || node === undefined || typeof node === "boolean") {
      return "";
    }
    const resolved = resolve(node, depth);
    if (typeof resolved === "string") {
      return resolved.startsWith("$") ? "" : resolved;
    }
    if (typeof resolved === "number") return String(resolved);
    if (isRscElement(resolved)) {
      const props = resolved[3];
      if (skipVisuallyHidden && hasRscClass(props, "visually-hidden")) {
        return "";
      }
      return extractText(props.children, skipVisuallyHidden, depth + 1);
    }
    if (Array.isArray(resolved)) {
      let out = "";
      for (const child of resolved) {
        out += extractText(child, skipVisuallyHidden, depth + 1);
      }
      return out;
    }
    return "";
  };

  const findElement = (
    node: unknown,
    predicate: (el: RscElement) => boolean,
    depth = 0
  ): RscElement | undefined => {
    if (depth > 20 || node === null || node === undefined || typeof node === "boolean") {
      return undefined;
    }
    const resolved = resolve(node, depth);
    if (isRscElement(resolved)) {
      if (predicate(resolved)) return resolved;
      return findElement(resolved[3].children, predicate, depth + 1);
    }
    if (Array.isArray(resolved)) {
      for (const child of resolved) {
        const hit = findElement(child, predicate, depth + 1);
        if (hit) return hit;
      }
    }
    return undefined;
  };

  const parseRow = (rowNode: unknown): ParsedChapterRow | null => {
    const resolved = resolve(rowNode);
    if (!isRscElement(resolved) || !hasRscClass(resolved[3], "ch-row")) {
      return null;
    }

    const linkEl = findElement(
      resolved[3].children,
      (el) => hasRscClass(el[3], "ch-link") && typeof el[3].href === "string"
    );
    if (!linkEl) return null;

    const primarySlug = extractChapterSlug(String(linkEl[3].href));
    if (!primarySlug) return null;

    const numEl = findElement(linkEl[3].children, (el) =>
      hasRscClass(el[3], "ch-num")
    );
    const number = parseChapterNumber(
      numEl ? extractText(numEl[3].children, true) : ""
    );

    const titleEl = findElement(linkEl[3].children, (el) =>
      hasRscClass(el[3], "ch-title")
    );
    const title = titleEl
      ? cleanText(extractText(titleEl[3].children)) || undefined
      : undefined;

    const timeEl = findElement(
      resolved[3].children,
      (el) => el[1] === "time" || hasRscClass(el[3], "ch-time")
    );
    const primaryDate = timeEl
      ? parseIsoOrRelativeDate(
          typeof timeEl[3].dateTime === "string" ? timeEl[3].dateTime : undefined,
          extractText(timeEl[3].children)
        )
      : undefined;

    const pickerEl = findElement(
      resolved[3].children,
      (el) =>
        typeof el[3].current === "object" &&
        el[3].current !== null &&
        typeof (el[3].current as Record<string, unknown>).href === "string"
    );

    let primaryGroup: string | undefined;
    let resolvedPrimaryDate = primaryDate;
    const uploads: ParsedChapterUpload[] = [];
    const seenSlugs = new Set<string>([primarySlug]);

    if (pickerEl) {
      const current = pickerEl[3].current as Record<string, unknown>;
      primaryGroup = normalizeGroupName(
        typeof current.name === "string" ? current.name : undefined
      );
      if (!resolvedPrimaryDate && typeof current.time === "string") {
        resolvedPrimaryDate = parseRelativeDate(current.time);
      }

      uploads.push({
        slug: primarySlug,
        group: primaryGroup,
        date: resolvedPrimaryDate,
        isPrimary: true,
      });

      const choices = Array.isArray(pickerEl[3].choices)
        ? pickerEl[3].choices
        : [];
      for (const rawChoice of choices) {
        if (!rawChoice || typeof rawChoice !== "object") continue;
        const choice = rawChoice as Record<string, unknown>;
        const slug =
          typeof choice.href === "string"
            ? extractChapterSlug(choice.href)
            : undefined;
        if (!slug || seenSlugs.has(slug)) continue;
        seenSlugs.add(slug);

        const group = normalizeGroupName(
          typeof choice.name === "string" ? choice.name : undefined
        );
        const altDate =
          (typeof choice.time === "string"
            ? parseRelativeDate(choice.time)
            : undefined) ?? resolvedPrimaryDate;

        uploads.push({
          slug,
          group,
          date: altDate,
          isPrimary: false,
        });
      }
    } else {
      const groupEl = findElement(
        resolved[3].children,
        (el) =>
          hasRscClass(el[3], "ch-source-name") ||
          hasRscClass(el[3], "ch-credit-group")
      );
      primaryGroup = groupEl
        ? normalizeGroupName(extractText(groupEl[3].children))
        : undefined;

      uploads.push({
        slug: primarySlug,
        group: primaryGroup,
        date: resolvedPrimaryDate,
        isPrimary: true,
      });
    }

    return { number, title, uploads };
  };

  let root: unknown;
  try {
    root = JSON.parse(rawById.get(chListLineId)!);
    parsedById.set(chListLineId, root);
  } catch {
    return { chapters: [], totalChapterPages };
  }

  const listEl = findElement(root, (el) => hasRscClass(el[3], "ch-list"));
  if (!listEl) {
    return { chapters: [], totalChapterPages };
  }

  const rawChildren = resolve(listEl[3].children);
  const childArray = Array.isArray(rawChildren)
    ? rawChildren
    : rawChildren
      ? [rawChildren]
      : [];

  const chapters: ParsedChapterRow[] = [];
  for (const child of childArray) {
    const parsed = parseRow(child);
    if (parsed) chapters.push(parsed);
  }

  return { chapters, totalChapterPages };
}

export function parseSeriesHtml(
  html: string,
  fallbackId: string
): ParsedSeriesPage {
  const $ = loadStreamedHtml(html);
  const rsc = extractRscChunks(html);

  const canonicalAttr = $('link[rel="canonical"]').first().attr("href") ?? "";
  const id = extractSeriesId(canonicalAttr) ?? fallbackId;
  const canonicalUrl = canonicalAttr
    ? toAbsoluteUrl(canonicalAttr)
    : `${BASE_URL}/manga/${id}`;

  const title = cleanText($("h1.series-title").first().text());
  const cover = toAbsoluteUrl($(".series-top-cover img").first().attr("src"));

  const artworksSet = new Set<string>();
  $(".cover-stack-peek").each((_, el) => {
    const style = $(el).attr("style") ?? "";
    const match = style.match(/url\(\s*["']?([^"')]+)["']?\s*\)/i);
    if (match) {
      const url = toAbsoluteUrl(match[1]);
      if (url && url !== cover) artworksSet.add(url);
    }
  });

  const additionalTitles: string[] = [];
  const seenTitles = new Set<string>([title.toLowerCase()]);
  $(".series-alt-name").each((_, el) => {
    const alt = cleanText($(el).text());
    if (!alt) return;
    const key = alt.toLowerCase();
    if (!seenTitles.has(key)) {
      seenTitles.add(key);
      additionalTitles.push(alt);
    }
  });

  const authors: string[] = [];
  const artists: string[] = [];
  const studios: string[] = [];
  $(".series-credits a[href]").each((_, el) => {
    const href = $(el).attr("href") ?? "";
    const name = cleanText($(el).text());
    if (!name) return;
    if (href.includes("author=")) {
      if (!authors.includes(name)) authors.push(name);
    } else if (href.includes("artist=")) {
      if (!artists.includes(name)) artists.push(name);
    } else if (href.includes("studio=")) {
      if (!studios.includes(name)) studios.push(name);
    }
  });

  let status: string | undefined;
  let kind: string | undefined;
  let year: string | undefined;
  let language: string | undefined;
  let demographic: string | undefined;
  let contentRating: ContentRatingId | undefined;

  $(".series-badges li").each((_, el) => {
    const li = $(el);
    const text = cleanText(li.text());
    if (!text) return;
    const href = li.find("a").first().attr("href") ?? "";

    if (href.includes("kind=")) {
      kind = text;
    } else if (href.includes("demographic=")) {
      demographic = text;
    } else if (/^\d{4}$/.test(text)) {
      year = text;
    } else if (li.find(".dot").length > 0) {
      status = text;
    } else if (parseContentRatingLabel(text)) {
      contentRating = parseContentRatingLabel(text);
    } else if (!language) {
      language = text;
    }
  });

  const paragraphs = $(".series-desc p")
    .map((_, el) => cleanText($(el).text()))
    .get()
    .filter(Boolean);
  const summary =
    paragraphs.length > 0
      ? paragraphs.join("\n\n")
      : cleanText($(".series-desc").first().text()) || undefined;

  const scoreRaw = cleanText($(".cover-score strong").first().text());
  const parsedScore = /^\d+(?:\.\d+)?$/.test(scoreRaw)
    ? Number(scoreRaw)
    : undefined;
  const score =
    parsedScore !== undefined && parsedScore > 0
      ? Number(parsedScore.toFixed(2))
      : undefined;

  let views: number | undefined;
  $(".series-stats span[title]").each((_, el) => {
    const titleAttr = $(el).attr("title") ?? "";
    const match = titleAttr.match(/([\d,]+)\s+views/i);
    if (match) {
      const num = Number(match[1].replace(/,/g, ""));
      if (Number.isFinite(num)) views = num;
    }
  });

  const chapterCountRaw = cleanText(
    $(".cover-chapters strong").first().text()
  ).replace(/,/g, "");
  const chapterCount = /^\d+$/.test(chapterCountRaw)
    ? Number(chapterCountRaw)
    : undefined;

  const genres: string[] = [];
  const themes: string[] = [];
  const formats: string[] = [];
  const tags: string[] = [];
  const groups: string[] = [];
  const endpoints: Record<string, string> = {};
  const links: { title: string; url: string }[] = [
    { title: "Webnex", url: canonicalUrl },
  ];

  const pushUnique = (target: string[], value: string) => {
    const cleaned = cleanText(value);
    if (cleaned && !target.some((x) => x.toLowerCase() === cleaned.toLowerCase())) {
      target.push(cleaned);
    }
  };

  $(".detail-list .detail-row").each((_, rowEl) => {
    const row = $(rowEl);
    const label = cleanText(row.find("dt.detail-label").first().text()).toLowerCase();

    if (label === "genres") {
      row.find("a.chip").each((__, chip) => pushUnique(genres, $(chip).text()));
    } else if (label === "themes") {
      row.find("a.chip").each((__, chip) => pushUnique(themes, $(chip).text()));
    } else if (label === "format" || label === "formats") {
      row.find("a.chip").each((__, chip) => pushUnique(formats, $(chip).text()));
    } else if (label === "tags") {
      row.find("a.chip").each((__, chip) => pushUnique(tags, $(chip).text()));
    } else if (label === "groups") {
      row.find("a.detail-group").each((__, chip) => {
        const clone = $(chip).clone();
        clone.find(".detail-group-note").remove();
        const groupName = normalizeGroupName(clone.text());
        if (groupName) pushUnique(groups, groupName);
      });
    } else if (label.includes("track")) {
      row.find("a[href]").each((__, linkEl) => {
        const href = $(linkEl).attr("href") ?? "";
        const info = parseTrackerLink(href);
        if (!info) return;
        const trackerId = extractTrackerId(href);
        if (info.endpointKey && trackerId && !endpoints[info.endpointKey]) {
          endpoints[info.endpointKey] = trackerId;
        }
        if (!links.some((l) => l.url === href)) {
          links.push({ title: info.title, url: href });
        }
      });
    }
  });

  // Merge full RSC taxonomy so tags collapsed behind "+N more" are preserved.
  const rscTax = extractRscTaxonomy(rsc);
  for (const name of rscTax.genres) {
    const lower = name.toLowerCase();
    if (FORMAT_SET.has(lower)) pushUnique(formats, name);
    else if (THEME_SET.has(lower)) pushUnique(themes, name);
    else pushUnique(genres, name);
  }
  for (const name of rscTax.tags) {
    const lower = name.toLowerCase();
    if (GENRE_SET.has(lower)) pushUnique(genres, name);
    else if (FORMAT_SET.has(lower)) pushUnique(formats, name);
    else if (THEME_SET.has(lower)) pushUnique(themes, name);
    else pushUnique(tags, name);
  }

  const { chapters, totalChapterPages } = parseChapterList($);

  return {
    detail: {
      id,
      title,
      canonicalUrl,
      cover: cover || undefined,
      artworks: [...artworksSet],
      additionalTitles,
      authors,
      artists,
      studios,
      summary,
      status,
      kind,
      year,
      language,
      demographic,
      contentRating,
      score,
      views,
      chapterCount,
      genres,
      themes,
      formats,
      tags,
      groups,
      endpoints,
      links,
    },
    chapters,
    totalChapterPages,
  };
}

function toTags(names: string[]): Tag[] {
  return names.map((name) => ({ id: name, title: name }));
}

export function toContent(detail: ParsedDetail): Content {
  const credits: Credit[] = [];
  const seenCredit = new Set<string>();
  const addCredits = (names: string[], role: string) => {
    for (const name of names) {
      const key = `${role}:${name.toLowerCase()}`;
      if (seenCredit.has(key)) continue;
      seenCredit.add(key);
      credits.push({ name, role });
    }
  };
  addCredits(detail.authors, "Author");
  addCredits(detail.artists, "Artist");
  addCredits(detail.studios, "Studio");

  const contentType = parseContentType(detail.kind);
  const isLongStrip =
    contentType === ContentType.MANHWA ||
    contentType === ContentType.MANHUA ||
    detail.formats.some((f) => f.toLowerCase() === "long strip");

  const properties: TagSection[] = [];
  if (detail.themes.length) {
    properties.push({ id: "themes", title: "Themes", tags: toTags(detail.themes) });
  }
  if (detail.formats.length) {
    properties.push({
      id: "formats",
      title: "Format",
      tags: toTags(detail.formats),
    });
  }
  if (detail.tags.length) {
    properties.push({ id: "tags", title: "Tags", tags: toTags(detail.tags) });
  }

  const additionalDetails: Record<string, string> = {};
  if (detail.year) additionalDetails.Year = detail.year;
  if (detail.language) additionalDetails.Language = detail.language;
  if (detail.demographic) additionalDetails.Demographic = detail.demographic;
  if (detail.groups.length) {
    additionalDetails.Groups = detail.groups.slice(0, 6).join(", ");
  }

  const statistics =
    detail.score || detail.views
      ? {
          ...(detail.score ? { rating: detail.score } : {}),
          ...(detail.views ? { views: detail.views } : {}),
        }
      : undefined;

  return {
    title: detail.title,
    coverImage: detail.cover || detail.canonicalUrl,
    artworks: detail.artworks.length ? detail.artworks : undefined,
    webUrl: detail.canonicalUrl,
    rating: toContentRating(detail.contentRating, detail.genres),
    status: parseStatus(detail.status),
    contentType,
    readingMode: isLongStrip ? ReadingMode.VERTICAL : ReadingMode.PAGED_MANGA,
    // Webnex uses "Oneshot" as a catalog tag for any single-chapter work. Marking
    // those as standalone makes the app hide the chapter list, so leave it unset.
    summary: detail.summary,
    additionalTitles: detail.additionalTitles.length
      ? detail.additionalTitles
      : undefined,
    credits: credits.length ? credits : undefined,
    genres: detail.genres.length ? toTags(detail.genres) : undefined,
    properties: properties.length ? properties : undefined,
    additionalDetails: Object.keys(additionalDetails).length
      ? additionalDetails
      : undefined,
    statistics,
    scores: detail.score
      ? [
          {
            title: "Webnex",
            value: detail.score,
            maximum: 10,
            url: `${detail.canonicalUrl}#reviews`,
          },
        ]
      : undefined,
    endpoints: Object.keys(detail.endpoints).length
      ? detail.endpoints
      : undefined,
    links: detail.links.length ? detail.links : undefined,
  };
}

// =============================== Chapters ===============================

function providerId(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "group"
  );
}

export function toChapters(
  rows: ParsedChapterRow[],
  chapterMode: ChapterMode
): Chapter[] {
  const result: Chapter[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    const uploads =
      chapterMode === "best"
        ? row.uploads.slice(0, 1)
        : row.uploads;

    for (const upload of uploads) {
      if (!upload.slug || seen.has(upload.slug)) continue;
      seen.add(upload.slug);

      result.push({
        id: upload.slug,
        index: result.length,
        number: row.number,
        language: "en",
        title: row.title,
        date: upload.date,
        webUrl: `${BASE_URL}/read/${encodeURIComponent(upload.slug)}`,
        providers: upload.group
          ? [
              {
                id: providerId(upload.group),
                name: upload.group,
                links: [],
              },
            ]
          : undefined,
      });
    }
  }

  return result;
}

// ================================ Reader ================================

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeBase64(value: string): Uint8Array {
  const clean = value
    .replace(/\s+/g, "")
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .replace(/=+$/, "");
  if (!/^[A-Za-z0-9+/]*$/.test(clean) || clean.length % 4 === 1) {
    throw new Error("Invalid base64 page payload.");
  }
  const padded = clean + "===".slice((clean.length + 3) % 4);
  const bytes = new Uint8Array((padded.length * 3) / 4);
  let index = 0;
  for (let i = 0; i < padded.length; i += 4) {
    const a = BASE64_ALPHABET.indexOf(padded[i]);
    const b = BASE64_ALPHABET.indexOf(padded[i + 1]);
    const c = padded[i + 2] === "=" ? 0 : BASE64_ALPHABET.indexOf(padded[i + 2]);
    const d = padded[i + 3] === "=" ? 0 : BASE64_ALPHABET.indexOf(padded[i + 3]);
    const n = (a << 18) | (b << 12) | (c << 6) | d;
    bytes[index++] = (n >> 16) & 0xff;
    if (padded[i + 2] !== "=") bytes[index++] = (n >> 8) & 0xff;
    if (padded[i + 3] !== "=") bytes[index++] = n & 0xff;
  }
  return bytes.subarray(0, index);
}

function decodeUtf8(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i++];
    if (b < 0x80) {
      out += String.fromCharCode(b);
    } else if ((b & 0xe0) === 0xc0) {
      const b2 = bytes[i++];
      out += String.fromCharCode(((b & 0x1f) << 6) | (b2 & 0x3f));
    } else if ((b & 0xf0) === 0xe0) {
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      out += String.fromCharCode(
        ((b & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)
      );
    } else {
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      const b4 = bytes[i++];
      const cp =
        (((b & 0x07) << 18) |
          ((b2 & 0x3f) << 12) |
          ((b3 & 0x3f) << 6) |
          (b4 & 0x3f)) -
        0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

function decodeHtmlText(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function resolvePathname(href: string): string {
  const pathOnly = href.split(/[?#]/)[0];
  const segments = pathOnly.split("/");
  const out: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return `/${out.join("/")}`;
}

/**
 * Evaluates the obfuscated cookie-setter IIFEs returned by `/read/<slug>/open`
 * without `eval` or a DOM, producing the `wnx_reader_v3` and `wnx_web` cookies
 * required by `/read/<slug>/pages`.
 */
export function extractReaderCookies(
  script: string
): { name: string; value: string }[] {
  const cookies: { name: string; value: string }[] = [];
  const blockPattern = /\(function\(\)\{([\s\S]*?)\}\)\(\)/g;

  for (const match of script.matchAll(blockPattern)) {
    const body = match[1];
    const dataMatch = body.match(
      /="([^"]*)"\.split\("([^"]*)"\)\.map\(function\(v\)\{return parseInt\(v,(\d+)\)-(\d+)\}\)/
    );
    if (!dataMatch) continue;

    const [, rawPayload, sep, radixStr, offsetStr] = dataMatch;
    const radix = Number(radixStr);
    const offset = Number(offsetStr);
    const arr = rawPayload
      .split(sep)
      .filter((part) => part.length > 0)
      .map((part) => parseInt(part, radix) - offset);

    const innerHtmlMatch = body.match(/\.innerHTML="([^"]*)"/);
    const hrefMatch = body.match(/\.href="([^"]*)"/);
    const text = innerHtmlMatch ? decodeHtmlText(innerHtmlMatch[1]) : "";
    const pathname = hrefMatch ? resolvePathname(hrefMatch[1]) : "";

    const headerEnd = Math.max(
      dataMatch.index! + dataMatch[0].length,
      innerHtmlMatch ? innerHtmlMatch.index! + innerHtmlMatch[0].length : 0,
      hrefMatch ? hrefMatch.index! + hrefMatch[0].length : 0
    );
    const endIdx = body.search(/for\([^)]*\)\w+\+=String\.fromCharCode/);
    if (endIdx < headerEnd) {
      throw new Error(
        "Webnex reader cookie script format changed (missing output loop)."
      );
    }

    const transformSection = body.slice(headerEnd, endIdx);
    const opPattern =
      /for\([^)]*\)\w+\[\w+\]\^=\w+\.(textContent|pathname)\.charCodeAt\(\w+%(\d+)\)\^\w+\.(textContent|pathname)\.charCodeAt\(\w+%(\d+)\)|for\([^)]*\)\w+\[\w+\]\^=\w+\*(\d+)&255|for\([^)]*\)\w+\[\w+\]\^=(\d+)|for\([^)]*\)\w+\[\w+\]=\w+\[\w+\]\+(\d+)&255|for\([^)]*\)\w+\[\w+\]=\(\w+\[\w+\]>>(\d+)\|\w+\[\w+\]<<(\d+)\)&255|for\([^)]*\)\w+\[\w+\]\^=\w+\[\w+-1\];\w+\[0\]\^=(\d+)|\w+\.reverse\(\)/g;

    let pos = 0;
    for (const op of transformSection.matchAll(opPattern)) {
      const gap = transformSection.slice(pos, op.index).replace(/;+/g, "").trim();
      if (gap) {
        throw new Error(
          `Webnex reader cookie script format changed (unrecognized op: ${gap}).`
        );
      }
      pos = op.index! + op[0].length;

      if (op[1] !== undefined) {
        const srcA = op[1] === "textContent" ? text : pathname;
        const modA = Number(op[2]);
        const srcB = op[3] === "textContent" ? text : pathname;
        const modB = Number(op[4]);
        for (let i = 0; i < arr.length; i++) {
          arr[i] ^= srcA.charCodeAt(i % modA) ^ srcB.charCodeAt(i % modB);
        }
      } else if (op[5] !== undefined) {
        const mul = Number(op[5]);
        for (let i = 0; i < arr.length; i++) arr[i] ^= (i * mul) & 255;
      } else if (op[6] !== undefined) {
        const k = Number(op[6]);
        for (let i = 0; i < arr.length; i++) arr[i] ^= k;
      } else if (op[7] !== undefined) {
        const add = Number(op[7]);
        for (let i = 0; i < arr.length; i++) arr[i] = (arr[i] + add) & 255;
      } else if (op[8] !== undefined) {
        const r = Number(op[8]);
        const l = Number(op[9]);
        for (let i = 0; i < arr.length; i++) {
          arr[i] = ((arr[i] >> r) | (arr[i] << l)) & 255;
        }
      } else if (op[10] !== undefined) {
        const k0 = Number(op[10]);
        for (let i = arr.length - 1; i > 0; i--) arr[i] ^= arr[i - 1];
        arr[0] ^= k0;
      } else {
        arr.reverse();
      }
    }

    const tail = transformSection.slice(pos).replace(/;+/g, "").trim();
    if (tail) {
      throw new Error(
        `Webnex reader cookie script format changed (unrecognized trailing op: ${tail}).`
      );
    }

    const rawCookie = arr.map((code) => String.fromCharCode(code & 255)).join("");
    const pair = rawCookie.split(";")[0] ?? "";
    const eq = pair.indexOf("=");
    if (eq > 0) {
      cookies.push({
        name: pair.slice(0, eq).trim(),
        value: pair.slice(eq + 1).trim(),
      });
    }
  }

  return cookies;
}

/**
 * Decodes the v3 `/read/<slug>/pages?f=3` response payload (`{ s, d }`),
 * seeded by FNV-1a(`"${s}|${readPath}"`) feeding Mulberry32. Also accepts
 * plain `{ pages }` responses as a fallback.
 */
export function decodeReaderPages(
  payload: unknown,
  readPath: string
): { pages: string[]; message?: string } {
  const record =
    payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : {};
  const message =
    typeof record.message === "string" && record.message
      ? record.message
      : undefined;

  if (typeof record.d === "string" && typeof record.s === "string") {
    const key = `${record.s}|${readPath}`;
    let h = 0x811c9dc5;
    for (let i = 0; i < key.length; i++) {
      h = Math.imul(h ^ key.charCodeAt(i), 0x1000193) >>> 0;
    }
    const nextByte = (): number => {
      h = (h + 0x6d2b79f5) >>> 0;
      let e = Math.imul(h ^ (h >>> 15), 1 | h);
      e = (e + Math.imul(e ^ (e >>> 7), 61 | e)) ^ e;
      return ((e ^ (e >>> 14)) >>> 0) & 255;
    };
    const bytes = decodeBase64(record.d);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] ^= nextByte();
    }
    const parsed: unknown = JSON.parse(decodeUtf8(bytes));
    if (!Array.isArray(parsed) || parsed.some((p) => typeof p !== "string")) {
      throw new Error("Unreadable Webnex page list.");
    }
    return { pages: parsed, message };
  }

  if (Array.isArray(record.pages)) {
    return {
      pages: record.pages.filter((p): p is string => typeof p === "string"),
      message,
    };
  }

  return { pages: [], message };
}

export function toChapterPages(pages: string[]): ChapterPage[] {
  return pages
    .map((entry) => toAbsoluteUrl(entry))
    .filter(Boolean)
    .map((url) => ({ url }));
}
