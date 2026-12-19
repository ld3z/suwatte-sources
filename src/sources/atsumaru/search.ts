import { PagedItemList, SearchRequest } from "@suwatte/toolchain";

import { BROWSE_LIMIT, CONTENT_RATING_OPTIONS } from "./constants";
import { toItem } from "./parsers";
import { allowedContentRatings, Preferences } from "./settings";
import { AtsumaruSearchResponse } from "./types";
import {
  backtickList,
  buildQueryString,
  matchesHiddenKeyword,
  normalizeContentTypes,
  parseInteger,
  selectedIds,
} from "./utils";

/** Extracts a manga id from a pasted atsu.moe URL or `/manga/{id}` path. */
export function parseDeepLinkId(query: string): string | null {
  const match = query.match(/(?:https?:\/\/atsu\.moe)?\/manga\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : null;
}

/** Builds the Typesense search path. Filters chosen in the search override preferences. */
export function buildSearchPath(
  request: SearchRequest,
  page: number,
  prefs: Preferences
): string {
  const rawQuery = request.query?.trim() || "";
  const query = rawQuery.length > 0 ? rawQuery : "*";

  const params: Record<string, string | number> = {
    q: query,
    filter_by: buildFilterBy(request, prefs, query).join(" && "),
    page: String(page),
    per_page: String(BROWSE_LIMIT),
  };

  if (request.sort) {
    const direction = request.sort.ascending ? "asc" : "desc";
    params["sort_by"] = `${request.sort.key}:${direction}`;
  }

  if (query !== "*") {
    params["query_by"] = "title,englishTitle,otherNames,authors,acronyms";
    params["query_by_weights"] = "4,3,2,2,1";
    params["num_typos"] = "4,3,2,1,0";
    params["prefix"] = "true,true,true,true,false";
    params["infix"] = "off,off,fallback,off,off";
  }

  return `/collections/manga/documents/search?${buildQueryString(params)}`;
}

function buildFilterBy(
  request: SearchRequest,
  prefs: Preferences,
  query: string
): string[] {
  const filters = (request.filters ?? {}) as Record<string, any>;
  const filterBy: string[] = ["hidden:!=true"];

  // Genres: excluded genres are hidden everywhere; explicitly included
  // genres win over both preference and filter exclusions.
  const includedGenres: string[] = filters.genres?.include ?? [];
  const excludedGenres = new Set<string>(filters.genres?.exclude ?? []);
  prefs.excludedGenres
    .filter((id) => !includedGenres.includes(id))
    .forEach((id) => excludedGenres.add(id));
  if (includedGenres.length > 0) {
    filterBy.push(includedGenres.map((id) => `genreIds:=\`${id}\``).join(" && "));
  }
  if (excludedGenres.size > 0) {
    filterBy.push(`genreIds:!=[${backtickList(excludedGenres)}]`);
  }

  // Excluded tags are hidden from search as well, rather than behind the
  // genre search toggle. Excluded tags from the search filter are merged
  // with the preference exclusions, and explicitly included tags win.
  const includedTags: string[] = filters.tags?.include ?? [];
  const excludedTags = new Set<string>(filters.tags?.exclude ?? []);
  prefs.excludedTags
    .filter((id) => !includedTags.includes(id))
    .forEach((id) => excludedTags.add(id));
  if (includedTags.length > 0) {
    filterBy.push(`tagIds:=[${backtickList(includedTags)}]`);
  }
  if (excludedTags.size > 0) {
    filterBy.push(`tagIds:!=[${backtickList(excludedTags)}]`);
  }

  const requestedTypes = normalizeContentTypes(selectedIds(filters.types));
  const types =
    requestedTypes.length > 0
      ? requestedTypes
      : prefs.contentTypes
        ? normalizeContentTypes(prefs.contentTypes)
        : null;
  if (types && types.length > 0) {
    filterBy.push(`type:=[${backtickList(types)}]`);
  }

  const minChapters = parseInteger(filters.min_chapters) ?? prefs.minChapters;
  if (minChapters > 0) {
    filterBy.push(`chapterCount:>=${minChapters}`);
  }

  if (filters.official === true || prefs.officialOnly) {
    filterBy.push("officialTranslation:=true");
  }

  const statuses = selectedIds(filters.status);
  if (statuses.length > 0) {
    filterBy.push(`status:=[${backtickList(statuses)}]`);
  }

  const year = parseInteger(filters.year);
  if (year !== null) {
    filterBy.push(`releaseYear:=[${year}]`);
  }

  // Matches atsu.moe: allowing Pornographic surfaces adult titles even outside Adult Mode,
  // and Adult Mode does not exclude Pornographic titles via mbContentRating.
  const allowedRatings = allowedContentRatings(prefs.maxContentRating);
  if (prefs.showAdult) {
    filterBy.push("isAdult:=true");
  } else {
    if (!allowedRatings.includes("Pornographic")) {
      filterBy.push("isAdult:=false");
    }

    // Typesense rejects `!=*`; `!=` also keeps titles without a rating.
    const disallowedRatings = CONTENT_RATING_OPTIONS.map((o) => o.id).filter(
      (rating) => !allowedRatings.includes(rating)
    );
    if (disallowedRatings.length > 0) {
      filterBy.push(`mbContentRating:!=[${backtickList(disallowedRatings)}]`);
    }
  }
  filterBy.push("medium:!=[`Novel`]");
  if (request.sort?.key === "mbRating") {
    filterBy.push("mbRating:>0");
  } else if (query === "*" && (!request.sort || request.sort.key === "views")) {
    filterBy.push("views:>0");
  }

  return filterBy;
}

export function parseSearchResponse(
  data: AtsumaruSearchResponse,
  page: number,
  hiddenKeywords: string[]
): PagedItemList {
  const isVisible = (item: Parameters<typeof toItem>[0]) =>
    !matchesHiddenKeyword(item, hiddenKeywords);

  if (data.hits && Array.isArray(data.hits)) {
    const documents = data.hits.map((h) => h.document);
    const perPage = data.request_params?.per_page ?? BROWSE_LIMIT;
    const found = data.found ?? 0;
    return {
      items: documents.filter(isVisible).map(toItem),
      total: found,
      isLastPage: page * perPage >= found || documents.length < perPage,
    };
  }

  if (data.items && Array.isArray(data.items)) {
    return {
      items: data.items.filter(isVisible).map(toItem),
      isLastPage: data.items.length < BROWSE_LIMIT,
    };
  }

  return { items: [], isLastPage: true };
}
