import { LabeledOption } from "@suwatte/toolchain";

export const BASE_URL = "https://mangahub.io";
export const GRAPHQL_PATH = "/graphql";
export const THUMB_HOST = "https://thumb.mghcdn.com";
export const IMAGE_HOST = "https://imgx.mghcdn.com";

/** The data source key the site's own client sends as `x`. */
export const SOURCE_KEY = "m01";
export const PAGE_SIZE = 30;

export type FeedKind = "popular-updates" | "updates" | "popular" | "new" | "completed";

export interface FeedDefinition {
  id: FeedKind;
  title: string;
  /** `mod` used by directory feeds; not used by the update feeds. */
  mod?: SearchMod;
}

export type SearchMod = "POPULAR" | "LATEST" | "ALPHABET" | "NEW" | "COMPLETED";

/** Home page feeds, in display order. Unknown keys fall back to the first entry. */
export const FEEDS: FeedDefinition[] = [
  { id: "popular-updates", title: "Popular Updates" },
  { id: "updates", title: "Latest Updates" },
  { id: "popular", title: "Popular Manga", mod: "POPULAR" },
  { id: "new", title: "New Manga", mod: "NEW" },
  { id: "completed", title: "Completed Manga", mod: "COMPLETED" },
];

export const SORT_RELEVANCE = "POPULAR";

/** The site's directory orders, exposed as an enum rather than asc/desc. */
export const SORT_OPTIONS: LabeledOption[] = [
  { id: "POPULAR", title: "Popular" },
  { id: "LATEST", title: "Latest Updates" },
  { id: "ALPHABET", title: "A-Z" },
  { id: "NEW", title: "Date Added" },
  { id: "COMPLETED", title: "Completed" },
];

/** GraphQL `Status` enum values. */
export const STATUS_OPTIONS: LabeledOption[] = [
  { id: "ONGOING", title: "Ongoing" },
  { id: "COMPLETED", title: "Completed" },
  { id: "HIATUS", title: "Hiatus" },
  { id: "CANCELLED", title: "Cancelled" },
];

export const VALID_SORTS = new Set(SORT_OPTIONS.map((option) => option.id));
export const VALID_STATUSES = new Set(STATUS_OPTIONS.map((option) => option.id));

/** Settings keys; these hold the defaults used when a search has no explicit filter. */
export const PREF_GENRES = "mangahub.genres";
export const PREF_STATUS = "mangahub.status";
export const PREF_SORT = "mangahub.sort";
export const PREF_HIDE_NSFW = "mangahub.hideNSFW";
export const PREF_HIDE_YAOI = "mangahub.hideYaoi";

/** Genre slugs the site hides by default in its own directory. */
export const ADULT_GENRE_SLUGS = new Set([
  "erotica",
  "pornographic",
  "hentai",
  "r-18",
  "boys-love",
  "yaoi",
]);
