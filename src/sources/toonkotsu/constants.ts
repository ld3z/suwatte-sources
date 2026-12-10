import { LabeledOption } from "@suwatte/toolchain";

export const BASE_URL = "https://toonkotsu.com";
/** Reader pages are served from the image host, which hands out the retry cookie. */
export const IMG_BASE_URL = "https://img.toonkotsu.com";
/** `/api/browse` returns 36 titles per page; `/api/top` returns 50. */
export const PAGE_SIZE = 36;
export const TOP_PAGE_SIZE = 50;

export const PREF_CONTENT_RATINGS = "pref_content_ratings";
export const PREF_TYPES = "pref_types";
export const PREF_HIDDEN_TAGS = "pref_hidden_tags";
export const PREF_HIDDEN_FEEDS = "pref_hidden_feeds";

export type CatalogueParams = Record<string, string | number | boolean | undefined>;

export type FeedSource =
  | { kind: "home"; period: "day" | "week" | "month" | "all" }
  | { kind: "top"; metric: "follows" | "rating" | "updated" | "added" }
  | { kind: "latest" }
  | { kind: "browse"; params: CatalogueParams };

export interface FeedDefinition {
  id: string;
  title: string;
  source: FeedSource;
}

/** Home page feeds, in display order. Unknown feed keys fall back to the first entry. */
export const FEEDS: FeedDefinition[] = [
  { id: "most-read", title: "Most Read", source: { kind: "top", metric: "follows" } },
  { id: "popular-today", title: "Popular Today", source: { kind: "home", period: "day" } },
  { id: "trending", title: "Popular This Week", source: { kind: "home", period: "week" } },
  { id: "top-rated", title: "Top Rated", source: { kind: "top", metric: "rating" } },
  { id: "latest", title: "Latest Updates", source: { kind: "latest" } },
  { id: "recently-added", title: "Recently Added", source: { kind: "browse", params: { sort: "added" } } },
  {
    id: "hidden-gems",
    title: "Hidden Gems",
    source: { kind: "browse", params: { sort: "follows", minRating: 8, reverse: true } },
  },
  { id: "completed", title: "Completed", source: { kind: "browse", params: { status: "completed", sort: "follows" } } },
  { id: "popular-month", title: "Popular This Month", source: { kind: "home", period: "month" } },
  { id: "popular-all", title: "Most Popular of All Time", source: { kind: "home", period: "all" } },
];

export const FEED_OPTIONS: LabeledOption[] = FEEDS.map(({ id, title }) => ({ id, title }));

export const SORT_RELEVANCE = "relevance";

/** The site's browse sorts, sent as `sort` with an optional `dir=asc`. */
export const SORT_OPTIONS: LabeledOption[] = [
  { id: SORT_RELEVANCE, title: "Best Match" },
  { id: "follows", title: "Most Read" },
  { id: "rating", title: "Top Rated" },
  { id: "updated", title: "Latest Upload" },
  { id: "added", title: "Date Added" },
  { id: "year", title: "Release Year" },
  { id: "title", title: "Title" },
];

export const CONTENT_RATING_OPTIONS: LabeledOption[] = [
  { id: "safe", title: "Safe" },
  { id: "suggestive", title: "Suggestive" },
  { id: "erotica", title: "Erotica" },
  { id: "pornographic", title: "Pornographic" },
];

export const DEFAULT_CONTENT_RATINGS = ["safe", "suggestive", "erotica"];

/** The site files titles by their original language. */
export const TYPE_OPTIONS: LabeledOption[] = [
  { id: "ja", title: "Manga" },
  { id: "ko", title: "Manhwa" },
  { id: "zh", title: "Manhua" },
  { id: "en", title: "Comics" },
];

export const TAG_OPTIONS: (LabeledOption & { group: string })[] = [
  { id: "genre", title: "Genres", group: "genre" },
  { id: "theme", title: "Themes", group: "theme" },
  { id: "format", title: "Format", group: "format" },
  { id: "content", title: "Content", group: "content" },
];

export const MATCH_MODE_OPTIONS: LabeledOption[] = [
  { id: "all", title: "All" },
  { id: "any", title: "Any" },
];

export const STATUS_OPTIONS: LabeledOption[] = [
  { id: "ongoing", title: "Ongoing" },
  { id: "completed", title: "Completed" },
  { id: "hiatus", title: "Hiatus" },
  { id: "cancelled", title: "Cancelled" },
];

export const DEMOGRAPHIC_OPTIONS: LabeledOption[] = [
  { id: "shounen", title: "Shounen" },
  { id: "shoujo", title: "Shoujo" },
  { id: "seinen", title: "Seinen" },
  { id: "josei", title: "Josei" },
  { id: "none", title: "None" },
];

/** Tags the site never offers as browse genres. */
export const UNLISTED_TAGS = new Set(["Shounen", "Shoujo", "Seinen", "Josei"]);
export const PORNOGRAPHIC_TAGS = new Set(["Hentai", "Adult", "Smut"]);
export const EROTIC_TAGS = new Set(["Erotica", "Yaoi", "Boys Love", "Girls Love", "Yuri"]);
