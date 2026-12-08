import {
  PickerFilter,
  SearchFilter,
  SearchRequest,
  SelectFilter,
  SortOptions,
  TagSection,
  TextFilter,
} from "@suwatte/toolchain";

import {
  CatalogueParams,
  CONTENT_RATING_OPTIONS,
  DEMOGRAPHIC_OPTIONS,
  MATCH_MODE_OPTIONS,
  PAGE_SIZE,
  SORT_OPTIONS,
  SORT_RELEVANCE,
  STATUS_OPTIONS,
  TAG_OPTIONS,
  TYPE_OPTIONS,
} from "./constants";
import { Preferences } from "./settings";
import { PagedResponse } from "./types";

/** Every catalogue request is narrowed by the preferred types and hidden tags. */
export function catalogueParams(
  prefs: Preferences,
  ratings: string[],
  extraExcluded: string[] = []
): CatalogueParams {
  const origins =
    prefs.types.length < TYPE_OPTIONS.length
      ? prefs.types.filter((id) => TYPE_OPTIONS.some((option) => option.id === id))
      : [];
  const without = [...new Set([...prefs.hiddenTags, ...extraExcluded])];
  return {
    rating: ratings.length < CONTENT_RATING_OPTIONS.length ? ratings.join(",") : undefined,
    origin: origins.join(",") || undefined,
    without: without.join(",") || undefined,
  };
}

/** The site skips empty and false parameters and reads true as "1". */
export function toQueryParams(params: CatalogueParams): Record<string, string | number> {
  const query: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === "" || value === false) continue;
    query[key] = value === true ? "1" : value;
  }
  return query;
}

export function hasNextPage(data: PagedResponse, page: number): boolean {
  return typeof data.pages === "number" ? page < data.pages : (data.items?.length ?? 0) >= PAGE_SIZE;
}

export function sortOptions(): SortOptions {
  return { options: SORT_OPTIONS };
}

export function buildSearchFilters(
  tags: TagSection[],
  excludedTags: TagSection[]
): SearchFilter[] {
  return [
    ...tags.map((group) => SearchFilter(group.id, group.title, SelectFilter(group.tags, true))),
    SearchFilter("tag_mode", "Included Tags Must Match", PickerFilter(MATCH_MODE_OPTIONS)),
    ...excludedTags.map((group) =>
      SearchFilter(`without_${group.id}`, `Excluded ${group.title}`, SelectFilter(group.tags, true))
    ),
    SearchFilter("statuses", "Publication Status", SelectFilter(STATUS_OPTIONS)),
    SearchFilter("demographics", "Demographic", SelectFilter(DEMOGRAPHIC_OPTIONS)),
    SearchFilter("origins", "Original Language", SelectFilter(TYPE_OPTIONS)),
    SearchFilter("ratings", "Content Rating", SelectFilter(CONTENT_RATING_OPTIONS)),
    SearchFilter("author", "Author or Artist", TextFilter()),
    SearchFilter("publisher", "Publisher", TextFilter()),
    SearchFilter("year_from", "Year From", TextFilter()),
    SearchFilter("year_to", "Year To", TextFilter()),
    SearchFilter("chapters_min", "Minimum Chapters", TextFilter()),
    SearchFilter("chapters_max", "Maximum Chapters", TextFilter()),
  ];
}

type SelectValue = { include?: string[]; exclude?: string[] } | undefined;

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

/** Content ratings chosen in the search, or the preferred ones. */
export function searchRatings(request: SearchRequest, prefs: Preferences): string[] {
  const chosen = (request.filters?.ratings as SelectValue)?.include ?? [];
  return chosen.length > 0 ? chosen : prefs.contentRatings;
}

/** Builds `/api/browse` parameters. Filters chosen in the search override preferences. */
export function buildBrowseParams(
  request: SearchRequest,
  page: number,
  prefs: Preferences,
  tags: TagSection[]
): CatalogueParams {
  const filters = (request.filters ?? {}) as Record<string, unknown>;
  const title = request.query?.trim() ?? "";
  const included: string[] = [];
  const excluded: string[] = [];
  for (const group of tags) {
    const value = filters[group.id] as SelectValue;
    included.push(...(value?.include ?? []));
  }
  for (const group of TAG_OPTIONS) {
    const value = filters[`without_${group.id}`] as SelectValue;
    excluded.push(...(value?.include ?? []));
  }
  const selected = (id: string) => (filters[id] as SelectValue)?.include ?? [];
  const mode = text(filters.tag_mode);

  // Best Match only means something with a text query; otherwise use the site's default.
  let sort = request.sort?.key ?? (title ? SORT_RELEVANCE : "follows");
  if (sort === SORT_RELEVANCE && !title) sort = "follows";

  const params = catalogueParams(prefs, searchRatings(request, prefs), excluded);
  const min = text(filters.chapters_min);
  const max = text(filters.chapters_max);
  const from = text(filters.year_from);
  const to = text(filters.year_to);

  return {
    ...params,
    limit: PAGE_SIZE,
    q: title || undefined,
    tags: included.join(",") || undefined,
    without: params.without || undefined,
    mode: mode === "any" ? "any" : undefined,
    origin: selected("origins").join(",") || params.origin,
    status: selected("statuses").join(",") || undefined,
    demographic: selected("demographics").join(",") || undefined,
    by: text(filters.author),
    publisher: text(filters.publisher),
    from,
    to,
    ch: min || max ? `${min ?? ""}-${max ?? ""}` : undefined,
    sort,
    reverse: request.sort?.ascending ? true : undefined,
    // The app numbers pages from one; Toonkotsu's API starts at zero.
    page: page - 1,
  };
}
