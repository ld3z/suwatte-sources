import { SearchRequest } from "@suwatte/toolchain";

import { PAGE_LIMIT, SORT_OPTIONS } from "./constants";
import { clampCollectionForVariant } from "./settings";
import { BunkobonCollection, BunkobonLang } from "./types";
import { buildQueryString, isBunkobonLang, selectedIds } from "./utils";

const VALID_SORTS = new Set(SORT_OPTIONS.map((o) => o.id));

export type DeepLinkTarget =
  | { kind: "series"; id: number; lang: BunkobonLang }
  | { kind: "book"; id: number; lang: BunkobonLang };

/** Parses a pasted bunkobon.moe series or book URL into its target id and edition language. */
export function parseDeepLink(input: string | undefined): DeepLinkTarget | null {
  if (!input) return null;
  const trimmed = input.trim();

  const seriesMatch = trimmed.match(
    /(?:https?:\/\/(?:www\.)?bunkobon\.moe)?\/series\/(\d+)(?:\/(en|ut|jp))?(?:[/?#]|$)/i
  );
  if (seriesMatch) {
    const lang = seriesMatch[2]?.toLowerCase();
    return {
      kind: "series",
      id: Number(seriesMatch[1]),
      lang: isBunkobonLang(lang) ? lang : "en",
    };
  }

  const bookMatch = trimmed.match(
    /(?:https?:\/\/(?:www\.)?bunkobon\.moe)?\/book\/(\d+)(?:\/(en|ut|jp))?(?:[/?#]|$)/i
  );
  if (bookMatch) {
    const lang = bookMatch[2]?.toLowerCase();
    return {
      kind: "book",
      id: Number(bookMatch[1]),
      lang: isBunkobonLang(lang) ? lang : "en",
    };
  }

  return null;
}

/** Builds a `/api/catalog` path for search or browse feeds. */
export function buildCatalogPath(
  request: SearchRequest,
  page: number,
  defaultCollection: BunkobonCollection,
  variantLanguage: BunkobonCollection = "all"
): string {
  const filters = (request.filters ?? {}) as Record<string, unknown>;
  const collectionFilter =
    typeof filters.collection === "string" ? filters.collection : undefined;
  const cat = clampCollectionForVariant(
    collectionFilter ?? defaultCollection,
    variantLanguage
  );

  const rawSort = request.sort?.key;
  const sort = rawSort && VALID_SORTS.has(rawSort) ? rawSort : "popular";

  const offset = Math.max(0, (page - 1) * PAGE_LIMIT);
  const query = request.query?.trim();

  const params: [string, string | number | undefined][] = [
    ["cat", cat],
    ["sort", sort],
    ["limit", PAGE_LIMIT],
    ["offset", offset],
  ];

  if (query) {
    params.push(["q", query]);
  }

  for (const genre of selectedIds(filters.genres).slice(0, 32)) {
    params.push(["genre", genre.toLowerCase()]);
  }

  for (const tag of selectedIds(filters.tags).slice(0, 32)) {
    params.push(["tag", tag.toLowerCase()]);
  }

  return `/api/catalog?${buildQueryString(params)}`;
}
