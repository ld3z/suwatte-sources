import { PAGE_SIZE } from "./constants";
import { BrowseSelect } from "./types";

export interface ContentDefaults {
  ratings: string[];
  types: string[];
  languages: string[];
  genres: string[];
  excludedGenres: string[];
  formats: string[];
  excludedFormats: string[];
}

export function browseSelect(
  overrides: Partial<BrowseSelect> & { page: number; sortby: string }
): BrowseSelect {
  return {
    where: "browse",
    size: PAGE_SIZE,
    word: "",
    incOLangs: [],
    incTLangs: [],
    incGenres: [],
    excGenres: [],
    incGenresMode: "and",
    excGenresMode: "or",
    incTypes: [],
    incDemographics: [],
    incContentRatings: [],
    releaseYearMin: null,
    releaseYearMax: null,
    origStatus: [],
    chapCount: "",
    ...overrides,
  };
}

/** A single year, or `2005-2009`, the way the site's year field is written. */
export function parseYearRange(value: string): [number | null, number | null] {
  const trimmed = value.trim();
  const range = /^(\d{4})\s*-\s*(\d{4})$/.exec(trimmed);
  if (range) return [Number(range[1]), Number(range[2])];
  const single = /^(\d{4})$/.exec(trimmed);
  return single ? [Number(single[1]), Number(single[1])] : [null, null];
}

export type DeepLink =
  | { kind: "edition"; id: string }
  | { kind: "title"; id: string }
  | { kind: "chapter"; id: string };

/** A pasted title, edition, or chapter URL. Bare words stay a normal search. */
export function parseDeepLink(query: string): DeepLink | null {
  const match = query.match(/\/(source|comic|title|series|chapter)\/([A-Za-z0-9]+)/i);
  if (!match) return null;
  const kind = match[1].toLowerCase();
  const id = match[2];
  if (kind === "source" || kind === "comic") return { kind: "edition", id };
  if (kind === "chapter") return { kind: "chapter", id };
  return { kind: "title", id };
}

export function included(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  const ids = (value as { include?: unknown }).include;
  return Array.isArray(ids)
    ? ids.filter((id): id is string => typeof id === "string" && id.length > 0)
    : [];
}

export function excluded(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  const ids = (value as { exclude?: unknown }).exclude;
  return Array.isArray(ids)
    ? ids.filter((id): id is string => typeof id === "string" && id.length > 0)
    : [];
}

export function chosenOrDefault(chosen: string[], fallback: string[]): string[] {
  return chosen.length > 0 ? chosen : fallback;
}
