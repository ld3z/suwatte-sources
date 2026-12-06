import { LabeledOption } from "@suwatte/toolchain";

export const BASE_URL = "https://hentaihere.com";
export const HOME_URL = `${BASE_URL}/`;

export const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export const DETAIL_CACHE_TTL_MS = 5 * 60 * 1000;
export const PAGE_SIZE = 24;

export const PREF_HIDDEN_TAGS = "hentaihere.hidden_tags";
export const PREF_SHOW_TAGS = "hentaihere.show_tags";
export const PREF_HIDDEN_TAG_PRESETS = "hentaihere.hidden_tag_presets";
export const PREF_SHOW_TAG_PRESETS = "hentaihere.show_tag_presets";
export const PREF_EXCLUDED_TYPES = "hentaihere.excluded_types";
export const PREF_TITLE_DISPLAY = "hentaihere.title_display";
export const PREF_IMAGE_FORMAT = "hentaihere.image_format";

/** Item-list keys with this prefix carry a search query, e.g. `q:tag:creampie`. */
export const QUERY_LIST_PREFIX = "q:";

export type SortKey =
  | "lt"
  | "ranking"
  | "newest"
  | "oldest"
  | "mv"
  | "tr"
  | "yd"
  | "lw"
  | "lm"
  | "az"
  | "mc"
  | "fc"
  | "mp"
  | "fp";

export interface SortDefinition {
  id: SortKey;
  title: string;
  /** Browse path segment; absent for the default Recently Updated feed. */
  path?: string;
  /** Ranking is a separate, single-page endpoint. */
  ranking?: boolean;
  /** Value accepted by the site's `sort` search parameter. */
  searchValue?: string;
}

export const SORTS: SortDefinition[] = [
  { id: "lt", title: "Recently Updated" },
  { id: "ranking", title: "Trending", ranking: true },
  {
    id: "newest",
    title: "Newest",
    path: "newest",
    searchValue: "newest",
  },
  {
    id: "oldest",
    title: "Oldest",
    path: "oldest",
    searchValue: "oldest",
  },
  {
    id: "mv",
    title: "Most Read",
    path: "most-viewed",
    searchValue: "most-viewed",
  },
  {
    id: "tr",
    title: "Highest Rated",
    path: "top-rated",
    searchValue: "top-rated",
  },
  {
    id: "yd",
    title: "Top Yesterday",
    path: "yesterday",
    searchValue: "yesterday",
  },
  {
    id: "lw",
    title: "Top Last Week",
    path: "last-week",
    searchValue: "last-week",
  },
  {
    id: "lm",
    title: "Top Last Month",
    path: "last-month",
    searchValue: "last-month",
  },
  {
    id: "az",
    title: "A to Z",
    path: "alphabetical",
    searchValue: "alphabetical",
  },
  {
    id: "mc",
    title: "Most Chapters",
    path: "most-chapters",
    searchValue: "most-chapters",
  },
  {
    id: "fc",
    title: "Fewest Chapters",
    path: "fewest-chapters",
    searchValue: "fewest-chapters",
  },
  {
    id: "mp",
    title: "Most Pages",
    path: "most-pages",
    searchValue: "most-pages",
  },
  {
    id: "fp",
    title: "Fewest Pages",
    path: "fewest-pages",
    searchValue: "fewest-pages",
  },
];

export function sortById(id?: string): SortKey {
  return SORTS.find((s) => s.id === id)?.id ?? SORTS[0].id;
}

export function sortDefinition(id: SortKey): SortDefinition {
  return SORTS.find((s) => s.id === id) ?? SORTS[0];
}

export const SORT_OPTIONS: LabeledOption[] = SORTS.map(({ id, title }) => ({
  id,
  title,
}));

export const FEEDS: { id: SortKey; title: string }[] = [
  { id: "lt", title: "Recently Updated" },
  { id: "ranking", title: "Trending" },
  { id: "mv", title: "Most Read" },
  { id: "tr", title: "Highest Rated" },
  { id: "newest", title: "Newest" },
];

export const TYPES = [
  { id: "original", title: "Original" },
  { id: "doujinshi", title: "Doujinshi" },
  { id: "imageset", title: "Image Set" },
  { id: "video", title: "Video" },
] as const;

export const TYPE_OPTIONS: LabeledOption[] = TYPES.map(({ id, title }) => ({
  id,
  title,
}));

export const STATUS_OPTIONS: LabeledOption[] = [
  { id: "ongoing", title: "Ongoing" },
  { id: "completed", title: "Completed" },
];

export type TitleDisplay = "full" | "clean";

export const TITLE_DISPLAY_OPTIONS: LabeledOption[] = [
  { id: "full", title: "Full Title" },
  { id: "clean", title: "Short Title (Clean)" },
];

export const IMAGE_FORMAT_OPTIONS: LabeledOption[] = [
  { id: "webp", title: "WebP (Compatible)" },
  { id: "avif", title: "AVIF (Smaller files)" },
];

/** Common tags surfaced by HentaiHere's own popular-tags list. */
export const COMMON_TAG_OPTIONS: LabeledOption[] = [
  "Creampie",
  "Partial Censorship",
  "Blow job",
  "X-Ray",
  "Paizuri",
  "Stockings",
  "Group Intercourse",
  "Ahegao",
  "School Girls",
  "Fingering",
  "Small Breasts",
  "Older Male Younger Female",
  "Big Breasts",
  "Incest",
  "Lolicon",
  "Yuri",
  "Yaoi",
  "Futanari",
  "Oneshot",
  "Serialized",
].map((title) => ({ id: title.toLowerCase(), title }));

/** Normalizes a site type label into the slug used in URLs and query params. */
export function normalizeType(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  if (!slug) return undefined;
  return TYPES.find((t) => t.id.replace("-", "") === slug.replace("-", ""))
    ?.id;
}

export function typeTitle(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const id = normalizeType(raw);
  return TYPES.find((t) => t.id === id)?.title;
}

/**
 * Builds a paginated browse path. HentaiHere uses `/browse/page-{n}` for every
 * catalogue sort; the ranking endpoint is a single page.
 */
export function browsePath(sort: SortKey, page: number): string {
  const def = sortDefinition(sort);
  if (def.ranking) return "/ranking";
  const base = def.path ? `/browse/${def.path}` : "/browse";
  return page > 1 ? `${base}/page-${page}` : base;
}
