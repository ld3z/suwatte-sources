import { LabeledOption } from "@suwatte/toolchain";

export const BASE_URL = "https://baetoon.com";
export const API_URL = `${BASE_URL}/api`;

/** The site renders 24 cards per grid page. */
export const PAGE_SIZE = 24;

/** Sort keys accepted by `/api/titles/search`. */
export const SORT_RECENT = "recent-add";
export const SORT_UPDATED = "lastest-updates";
export const SORT_VIEWS = "most-view";
export const SORT_RATING = "top-rates";
export const SORT_TITLE = "a-z";

export const SORT_OPTIONS: LabeledOption[] = [
  { id: SORT_RECENT, title: "Recently Added" },
  { id: SORT_UPDATED, title: "Latest Updates" },
  { id: SORT_VIEWS, title: "Most Viewed" },
  { id: SORT_RATING, title: "Top Rated" },
  { id: SORT_TITLE, title: "Title (A-Z)" },
];

export type FeedSource =
  | { kind: "home"; key: string }
  | { kind: "sidebar"; period: "weekly" | "monthly" | "allTime" }
  | { kind: "sort"; sort: string; genre?: string };

export interface FeedDefinition {
  id: string;
  title: string;
  source: FeedSource;
}

/** Home feeds; the fixed ones are read from `/api/home` and paged locally. */
export const FEEDS: FeedDefinition[] = [
  { id: "hot-today", title: "Hot Today", source: { kind: "home", key: "hotToday" } },
  { id: "latest", title: "Latest Updates", source: { kind: "sort", sort: SORT_UPDATED } },
  { id: "recent", title: "Recently Added", source: { kind: "sort", sort: SORT_RECENT } },
  { id: "most-viewed", title: "Most Viewed", source: { kind: "sort", sort: SORT_VIEWS } },
  { id: "top-rated", title: "Top Rated", source: { kind: "sort", sort: SORT_RATING } },
  { id: "popular-week", title: "Popular This Week", source: { kind: "sidebar", period: "weekly" } },
  { id: "popular-month", title: "Popular This Month", source: { kind: "sidebar", period: "monthly" } },
  { id: "popular-all", title: "Popular All Time", source: { kind: "sidebar", period: "allTime" } },
];

/** Tags the site uses to flag mature works. */
export const ADULT_TAGS = new Set(["Adult", "Hentai", "Smut", "Erotica", "Explicit"]);
