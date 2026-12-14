import { SearchRequest } from "@suwatte/toolchain";
import { FeedDefinition } from "./constants";
import { excludedIds, selectedIds } from "./utils";

/** Builds a feed listing path, adding `?page=N` beyond page 1. */
export function buildFeedPath(feed: FeedDefinition, page: number): string {
  return page > 1 ? `${feed.path}?page=${page}` : feed.path;
}

/**
 * Builds the `/search` path for NovelPing's advanced search.
 * NovelPing supports combining keyword, genres (include/exclude + AND/OR),
 * status, language, chapter count bounds, author, and sort in a single query.
 */
export function buildSearchPath(request: SearchRequest, page: number): string {
  const filters = (request.filters ?? {}) as Record<string, unknown>;
  const params: [string, string][] = [["advanced", "1"]];
  let hasCriteria = false;

  const keyword = request.query?.trim();
  if (keyword) {
    params.push(["keyword", keyword]);
    hasCriteria = true;
  }

  const includedGenres = selectedIds(filters.genres);
  for (const genre of includedGenres) {
    params.push(["genres", genre]);
    hasCriteria = true;
  }

  const excludedGenres = excludedIds(filters.genres);
  for (const genre of excludedGenres) {
    params.push(["genres_exclude", genre]);
    hasCriteria = true;
  }

  const genreMode = typeof filters.genre_mode === "string" ? filters.genre_mode : undefined;
  if (genreMode === "OR" && includedGenres.length > 0) {
    params.push(["genre_mode", "OR"]);
  }

  const status = typeof filters.status === "string" ? filters.status : undefined;
  if (status && status !== "all") {
    params.push(["status", status]);
    hasCriteria = true;
  }

  const language = typeof filters.language === "string" ? filters.language : undefined;
  if (language && language !== "ALL") {
    params.push(["language", language]);
    hasCriteria = true;
  }

  const minChapters = numericString(filters.min_chapters);
  if (minChapters) {
    params.push(["min_chapters", minChapters]);
    hasCriteria = true;
  }

  const maxChapters = numericString(filters.max_chapters);
  if (maxChapters) {
    params.push(["max_chapters", maxChapters]);
    hasCriteria = true;
  }

  const author = typeof filters.author === "string" ? filters.author.trim() : "";
  if (author) {
    params.push(["author", author]);
    hasCriteria = true;
  }

  // NovelPing returns 0 results for `/search?advanced=1` when no criterion is
  // provided; `min_chapters=1` acts as a neutral browse filter so sort-only
  // searches still return the full catalog.
  if (!hasCriteria) {
    params.push(["min_chapters", "1"]);
  }

  const sort = request.sort?.key;
  if (sort && sort !== "POPULAR") {
    params.push(["sort", sort]);
  }

  if (page > 1) {
    params.push(["page", String(page)]);
  }

  const qs = params
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&");
  return `/search?${qs}`;
}

function numericString(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const trimmed = String(value).trim();
  return /^\d+$/.test(trimmed) ? trimmed : undefined;
}
