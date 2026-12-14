import { SearchRequest } from "@suwatte/toolchain";

import {
  SORTS,
  SortKey,
  browsePath,
  normalizeType,
  sortDefinition,
} from "./constants";
import { Preferences } from "./settings";

export interface SearchRoute {
  kind: "get";
  path: string;
  params?: Record<string, string | number>;
}

export type DeepLinkTarget =
  | { kind: "gallery"; id: string }
  | { kind: "random" };

const TOKEN_RE =
  /-?(?:artist|tag|parody|character|group|category):(?:"[^"]*"|\S+)|(?:"[^"]*"|\S+)/gi;

/** Normalizes typographic quotes/dashes and whitespace in a raw query. */
export function normalizeQueryText(raw: string): string {
  return raw
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** Formats a single site-native token, quoting names that contain spaces. */
export function formatTerm(
  value: string,
  namespace?: string,
  negative = false
): string {
  const clean = value
    .trim()
    .replace(/^[-+]+/, "")
    .replace(/^"|"$/g, "")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!clean) return "";
  const body = clean.includes(" ") ? `"${clean}"` : clean;
  const prefix = namespace ? `${namespace}:` : "";
  return `${negative ? "-" : ""}${prefix}${body}`;
}

/** Splits a query into site-native tokens (keeps `artist:` / `tag:` prefixes). */
export function tokenizeQuery(raw: string): string[] {
  const text = normalizeQueryText(raw);
  if (!text) return [];
  const out: string[] = [];
  for (const match of text.match(TOKEN_RE) ?? []) {
    const token = match.trim();
    if (!token) continue;
    const negative = token.startsWith("-");
    const body = negative ? token.slice(1) : token;
    const colon = body.indexOf(":");
    if (colon > 0) {
      const ns = body.slice(0, colon).toLowerCase();
      const value = body.slice(colon + 1);
      const formatted = formatTerm(value, ns, negative);
      if (formatted && !out.includes(formatted)) out.push(formatted);
      continue;
    }
    const formatted = formatTerm(body, undefined, negative);
    if (formatted && !out.includes(formatted)) out.push(formatted);
  }
  return out;
}

function addCommaTerms(
  tokens: string[],
  raw: unknown,
  namespace: string
): void {
  if (typeof raw !== "string") return;
  for (const part of raw.split(",")) {
    let text = part.trim();
    if (!text) continue;
    const negative = text.startsWith("-");
    if (negative || text.startsWith("+")) text = text.slice(1).trim();
    const colon = text.indexOf(":");
    const ns = colon > 0 ? text.slice(0, colon).toLowerCase() : namespace;
    const value = colon > 0 ? text.slice(colon + 1) : text;
    const formatted = formatTerm(value, ns, negative);
    if (formatted && !tokens.includes(formatted)) tokens.push(formatted);
  }
}

function addHiddenTags(tokens: string[], hiddenTags: string[] = []): void {
  for (const tag of hiddenTags) {
    const formatted = formatTerm(tag, "tag", true);
    if (formatted && !tokens.includes(formatted)) tokens.push(formatted);
  }
}

function addShowTags(tokens: string[], showTags: string[] = []): void {
  for (const tag of showTags) {
    const colon = tag.indexOf(":");
    const namespace = colon > 0 ? tag.slice(0, colon) : "tag";
    const value = colon > 0 ? tag.slice(colon + 1) : tag;
    const formatted = formatTerm(value, namespace);
    if (formatted && !tokens.includes(formatted)) tokens.push(formatted);
  }
}

function selectedValue(raw: unknown): string | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const include = (raw as { include?: string[] }).include;
  const first = Array.isArray(include) ? include[0] : undefined;
  return typeof first === "string" && first.trim() ? first.trim() : undefined;
}

export function hasActiveFilters(filters?: Record<string, unknown>): boolean {
  if (!filters) return false;
  for (const [key, value] of Object.entries(filters)) {
    if (value == null) continue;
    if (typeof value === "boolean") {
      if (value) return true;
      continue;
    }
    if (typeof value === "string") {
      if (value.trim()) return true;
      continue;
    }
    if (typeof value === "object") {
      const selection = value as { include?: string[]; exclude?: string[] };
      if (
        (selection.include?.length ?? 0) > 0 ||
        (selection.exclude?.length ?? 0) > 0
      ) {
        return true;
      }
    }
  }
  return false;
}

/** Builds a `/search` request. HentaiHere renders all matches on one page. */
export function buildSearchRoute(
  request: SearchRequest,
  sort: SortKey,
  _page: number,
  prefs: Preferences
): SearchRoute {
  const filters = (request.filters ?? {}) as Record<string, unknown>;
  const tokens = tokenizeQuery(request.query ?? "");

  addCommaTerms(tokens, filters.tags, "tag");
  addCommaTerms(tokens, filters.artists, "artist");
  addCommaTerms(tokens, filters.categories, "category");
  addCommaTerms(tokens, filters.parodies, "parody");
  addCommaTerms(tokens, filters.characters, "character");
  addCommaTerms(tokens, filters.groups, "group");
  addShowTags(tokens, prefs.showTags);
  addHiddenTags(tokens, prefs.hiddenTags);

  const params: Record<string, string | number> = {};
  if (tokens.length) params.q = tokens.join(" ");

  const type = normalizeType(selectedValue(filters.type));
  if (type) params.type = type;
  const status = selectedValue(filters.status);
  if (status === "ongoing" || status === "completed") params.status = status;

  const searchValue = sortDefinition(sort).searchValue;
  if (searchValue) params.sort = searchValue;

  return { kind: "get", path: "/search", params };
}

/** Builds a browse/ranking route for feed item lists. */
export function buildBrowseRoute(
  sort: SortKey,
  page: number,
  prefs?: Preferences
): SearchRoute {
  if (prefs && ((prefs.hiddenTags?.length ?? 0) > 0 || (prefs.showTags?.length ?? 0) > 0)) {
    return buildSearchRoute({ query: "" }, sort, page, prefs);
  }
  return { kind: "get", path: browsePath(sort, page) };
}

/**
 * Resolves a gallery ID from a HentaiHere URL, `#123`, `id:123`, `random`, or
 * (when no filters are set) a bare number.
 */
export function parseDeepLink(
  query: string,
  allowBareNumber = true
): DeepLinkTarget | null {
  const text = query.trim();
  if (!text) return null;

  if (
    /^random$/i.test(text) ||
    /hentaihere\.com\/books\/random\/?(?:$|[?#])/i.test(text)
  ) {
    return { kind: "random" };
  }

  const explicit = /^(?:id:\s*|#)(\d{1,9})$/i.exec(text);
  if (explicit && Number(explicit[1]) > 0) {
    return { kind: "gallery", id: String(Number(explicit[1])) };
  }

  const reader = /(?:\/reader\/|hentaihere\.com\/reader\/)(\d+)-[^/?#]+\/(\d+)/i.exec(
    text
  );
  if (reader && Number(reader[1]) > 0) {
    return { kind: "gallery", id: String(Number(reader[1])) };
  }

  const gallery =
    /(?:\/(?:original|doujinshi|imageset|video|gallery)\/|hentaihere\.com\/(?:original|doujinshi|imageset|video|gallery)\/)(\d+)/i.exec(
      text
    );
  if (gallery && Number(gallery[1]) > 0) {
    return { kind: "gallery", id: String(Number(gallery[1])) };
  }

  if (/\bhentaihere\.com\//i.test(text)) return null;

  if (allowBareNumber && /^[1-9]\d{0,8}$/.test(text)) {
    return { kind: "gallery", id: text };
  }
  return null;
}

export { SORTS };
