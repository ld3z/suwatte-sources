import {
  PickerFilter,
  SearchFilter,
  SearchRequest,
  SelectFilter,
  SortOptions,
  TextFilter,
} from "@suwatte/toolchain";

import {
  CHAPTER_COUNT_OPTIONS,
  CONTENT_RATING_OPTIONS,
  CONTENT_RATING_ORDER,
  ContentRatingId,
  DEMOGRAPHIC_OPTIONS,
  FORMAT_OPTIONS,
  FeedDefinition,
  GENRE_OPTIONS,
  KIND_OPTIONS,
  LANGUAGE_OPTIONS,
  MATCH_MODE_OPTIONS,
  MAX_TAXONOMY_PARAMS,
  SORT_OPTIONS,
  STATUS_OPTIONS,
  THEME_OPTIONS,
  VALID_SORTS,
} from "./constants";
import { effectiveMaxRating, Preferences } from "./settings";
import { BrowseQueryParam, WebnexDeepLink } from "./types";

const SERIES_ID_PATTERN = /^[a-z0-9]{10}$/;
const CHAPTER_SLUG_PATTERN = /^([a-z0-9]{10})-([a-z0-9]{8})$/;

/** Extracts the 10-character series hash from a Webnex manga/read path or URL. */
export function extractSeriesId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const readMatch = trimmed.match(
    /(?:^|\/read\/)([a-z0-9]{10})-[a-z0-9]{8}(?:[/?#]|$)/i
  );
  if (readMatch) return readMatch[1].toLowerCase();

  const mangaMatch = trimmed.match(
    /\/manga\/(?:[^/?#]+-)?([a-z0-9]{10})(?:[/?#]|$)/i
  );
  if (mangaMatch) return mangaMatch[1].toLowerCase();

  const lower = trimmed.toLowerCase();
  if (SERIES_ID_PATTERN.test(lower)) return lower;

  return null;
}

/** Extracts `<seriesId>-<chapterHash>` from a Webnex reader path or slug. */
export function extractChapterSlug(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const match = trimmed.match(
    /(?:^|\/read\/)([a-z0-9]{10}-[a-z0-9]{8})(?:[/?#]|$)/i
  );
  return match ? match[1].toLowerCase() : null;
}

/**
 * Resolves a pasted Webnex URL or explicit `id:` prefix to a series or chapter.
 * Bare 10-letter search words are intentionally not treated as IDs so normal
 * text searches like "regression" still run as keyword searches.
 */
export function parseDeepLink(input: string): WebnexDeepLink | null {
  const value = input.trim();
  if (!value) return null;

  const prefixed = value.match(/^id:([a-z0-9]{10})$/i);
  if (prefixed) {
    return { kind: "series", id: prefixed[1].toLowerCase() };
  }

  const readUrl = value.match(
    /^(?:https?:\/\/)?(?:www\.)?webnex\.cc\/read\/([a-z0-9]{10}-[a-z0-9]{8})(?:[/?#]|$)/i
  );
  if (readUrl) {
    const slug = readUrl[1].toLowerCase();
    const parts = slug.match(CHAPTER_SLUG_PATTERN);
    if (parts) {
      return { kind: "chapter", contentId: parts[1], chapterId: slug };
    }
  }

  const mangaUrl = value.match(
    /^(?:https?:\/\/)?(?:www\.)?webnex\.cc\/manga\/(?:[^/?#]+-)?([a-z0-9]{10})(?:[/?#]|$)/i
  );
  if (mangaUrl) {
    return { kind: "series", id: mangaUrl[1].toLowerCase() };
  }

  return null;
}

export function sortOptions(): SortOptions {
  return { options: SORT_OPTIONS, disableOrdering: true };
}

export function buildSearchFilters(safeMode: boolean): SearchFilter[] {
  const ratingOptions = safeMode
    ? CONTENT_RATING_OPTIONS.filter(({ id }) => id === "safe")
    : CONTENT_RATING_OPTIONS;

  return [
    SearchFilter("kind", "Type", SelectFilter(KIND_OPTIONS, false)),
    SearchFilter("status", "Status", SelectFilter(STATUS_OPTIONS, false)),
    SearchFilter(
      "demographic",
      "Demographic",
      SelectFilter(DEMOGRAPHIC_OPTIONS, false)
    ),
    SearchFilter(
      "rated",
      "Content Rating",
      SelectFilter(ratingOptions, false)
    ),
    SearchFilter(
      "language",
      "Original Language",
      SelectFilter(LANGUAGE_OPTIONS, false)
    ),
    SearchFilter("genres", "Genres", SelectFilter(GENRE_OPTIONS, true)),
    SearchFilter("formats", "Formats", SelectFilter(FORMAT_OPTIONS, true)),
    SearchFilter("themes", "Themes", SelectFilter(THEME_OPTIONS, true)),
    SearchFilter(
      "tags",
      "Extra Tags",
      TextFilter(),
      "Comma-separated tag names; prefix with - to exclude"
    ),
    SearchFilter(
      "match",
      "Genre / Tag Match",
      PickerFilter(MATCH_MODE_OPTIONS)
    ),
    SearchFilter(
      "chapters",
      "Minimum Chapters",
      PickerFilter(CHAPTER_COUNT_OPTIONS)
    ),
    SearchFilter("yearFrom", "Release Year From", TextFilter(), "e.g. 2020"),
    SearchFilter("yearTo", "Release Year To", TextFilter(), "e.g. 2026"),
    SearchFilter("author", "Author", TextFilter()),
    SearchFilter("artist", "Artist", TextFilter()),
    SearchFilter("studio", "Studio", TextFilter()),
  ];
}

function selectValues(
  value: unknown
): { include: string[]; exclude: string[] } {
  if (!value || typeof value !== "object") return { include: [], exclude: [] };
  const record = value as { include?: unknown; exclude?: unknown };
  const clean = (list: unknown): string[] =>
    Array.isArray(list)
      ? list
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim())
          .filter(Boolean)
      : [];
  return {
    include: clean(record.include),
    exclude: clean(record.exclude),
  };
}

function textValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseYear(value: unknown): string | undefined {
  const raw = textValue(value);
  if (!/^\d{4}$/.test(raw)) return undefined;
  const year = Number(raw);
  const maxYear = new Date().getUTCFullYear() + 2;
  return year >= 1800 && year <= maxYear ? raw : undefined;
}

function highestRating(ratings: string[]): ContentRatingId | undefined {
  for (let i = CONTENT_RATING_ORDER.length - 1; i >= 0; i--) {
    const candidate = CONTENT_RATING_ORDER[i];
    if (ratings.includes(candidate)) return candidate;
  }
  return undefined;
}

export function encodeBrowseUrl(params: BrowseQueryParam[]): string {
  if (params.length === 0) return "/browse";
  const query = params
    .map(
      ({ key, value }) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(value)}`
    )
    .join("&");
  return `/browse?${query}`;
}

export function buildFeedUrl(
  feed: FeedDefinition,
  page: number,
  prefs: Preferences,
  safeMode: boolean
): string {
  const params: BrowseQueryParam[] = [];
  for (const [key, value] of Object.entries(feed.params)) {
    if (Array.isArray(value)) {
      for (const item of value) params.push({ key, value: item });
    } else {
      params.push({ key, value });
    }
  }
  params.push({ key: "rating", value: effectiveMaxRating(prefs, safeMode) });
  if (page > 1) params.push({ key: "page", value: String(page) });
  return encodeBrowseUrl(params);
}

export function buildSearchUrl(
  request: SearchRequest,
  page: number,
  prefs: Preferences,
  safeMode: boolean
): string {
  const params: BrowseQueryParam[] = [];
  const filters = (request.filters ?? {}) as Record<string, unknown>;

  const query = (request.query ?? "").trim().slice(0, 120);
  if (query) params.push({ key: "q", value: query });

  const requestedSort = request.sort?.key?.trim() ?? "";
  if (requestedSort && VALID_SORTS.has(requestedSort)) {
    params.push({ key: "sort", value: requestedSort });
  } else if (query) {
    params.push({ key: "sort", value: "relevance" });
  } else {
    params.push({ key: "sort", value: "popular" });
  }

  for (const kind of selectValues(filters.kind).include) {
    params.push({ key: "kind", value: kind });
  }
  for (const status of selectValues(filters.status).include) {
    params.push({ key: "status", value: status });
  }
  for (const demo of selectValues(filters.demographic).include) {
    params.push({ key: "demographic", value: demo });
  }
  for (const lang of selectValues(filters.language).include) {
    params.push({ key: "language", value: lang });
  }

  const rated = selectValues(filters.rated).include.filter((value) =>
    safeMode ? value === "safe" : CONTENT_RATING_ORDER.includes(value as ContentRatingId)
  );
  for (const rating of rated) {
    params.push({ key: "rated", value: rating });
  }
  // Ensure Webnex's maxRating ceiling is high enough to include explicitly selected ratings.
  const baseMax = effectiveMaxRating(prefs, safeMode);
  const selectedMax = highestRating(rated);
  const ceiling =
    !safeMode &&
    selectedMax &&
    CONTENT_RATING_ORDER.indexOf(selectedMax) >
      CONTENT_RATING_ORDER.indexOf(baseMax)
      ? selectedMax
      : baseMax;
  params.push({ key: "rating", value: ceiling });

  const genres = selectValues(filters.genres);
  for (const genre of genres.include.slice(0, MAX_TAXONOMY_PARAMS)) {
    params.push({ key: "genre", value: genre });
  }
  for (const xgenre of genres.exclude.slice(0, MAX_TAXONOMY_PARAMS)) {
    params.push({ key: "xgenre", value: xgenre });
  }

  const formats = selectValues(filters.formats);
  const themes = selectValues(filters.themes);
  const extraRaw = textValue(filters.tags);
  const extraInclude: string[] = [];
  const extraExclude: string[] = [];
  if (extraRaw) {
    for (const part of extraRaw.split(",")) {
      const cleaned = part.trim();
      if (!cleaned) continue;
      if (cleaned.startsWith("-")) {
        const name = cleaned.slice(1).trim();
        if (name) extraExclude.push(name);
      } else {
        extraInclude.push(cleaned);
      }
    }
  }

  const includeTags = [
    ...new Set([...formats.include, ...themes.include, ...extraInclude]),
  ].slice(0, MAX_TAXONOMY_PARAMS);
  const excludeTags = [
    ...new Set([...formats.exclude, ...themes.exclude, ...extraExclude]),
  ].slice(0, MAX_TAXONOMY_PARAMS);

  for (const tag of includeTags) params.push({ key: "tag", value: tag });
  for (const xtag of excludeTags) params.push({ key: "xtag", value: xtag });

  if (textValue(filters.match) === "any") {
    params.push({ key: "match", value: "any" });
  }

  const chapters = textValue(filters.chapters);
  if (/^\d+$/.test(chapters) && Number(chapters) >= 1) {
    params.push({ key: "chapters", value: chapters });
  }

  const yearFrom = parseYear(filters.yearFrom);
  if (yearFrom) params.push({ key: "from", value: yearFrom });
  const yearTo = parseYear(filters.yearTo);
  if (yearTo) params.push({ key: "to", value: yearTo });

  const author = textValue(filters.author).slice(0, 80);
  if (author) params.push({ key: "author", value: author });
  const artist = textValue(filters.artist).slice(0, 80);
  if (artist) params.push({ key: "artist", value: artist });
  const studio = textValue(filters.studio).slice(0, 80);
  if (studio) params.push({ key: "studio", value: studio });

  if (page > 1) params.push({ key: "page", value: String(page) });

  return encodeBrowseUrl(params);
}
