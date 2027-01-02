import { TrackStatus } from "@suwatte/toolchain";
import type { LibrarySyncStatus } from "@suwatte/toolchain";

export const API_URL = "https://api.mangaupdates.com/v1";
export const SITE_URL = "https://www.mangaupdates.com";

/** MangaUpdates asks clients to identify themselves with a contactable User-Agent. */
export const USER_AGENT = "SuwatteMangaUpdatesTracker/1.0 (+https://www.suwatte.app)";

/** Search endpoints allow about 2 req/s per client; stay a touch below that. */
export const RATE_LIMIT = { permits: 3, period: 2 };
export const PAGE_SIZE = 50;
export const LIST_PAGE_SIZE = 500;
export const MAX_LIST_PAGES = 100;
export const MAX_IDS_PER_PULL = 20;
export const REQUEST_TIMEOUT_MS = 20_000;

export const SECURE_TOKEN = "mangaupdates.token";
export const SECURE_USERNAME = "mangaupdates.username";
export const LAST_READ_PREFIX = "mangaupdates.lastRead.";

export const FORM_USERNAME = "mu_username";
export const FORM_PASSWORD = "mu_password";
export const FORM_LOGOUT = "mu_logout";
export const FORM_ACCOUNT_INFO = "mu_account_info";
export const FORM_STATUS = "mu_status";
export const FORM_CHAPTER = "mu_chapter";
export const FORM_VOLUME = "mu_volume";
export const FORM_SCORE = "mu_score";

export const FEED_POPULAR = "popular";
export const LIST_FEED_PREFIX = "list:";

export type BuiltinListType = "read" | "wish" | "complete" | "hold" | "unfinished";

export const BUILTIN_LIST_TYPES: readonly BuiltinListType[] = [
  "read",
  "wish",
  "complete",
  "hold",
  "unfinished",
];

/** Order matches the tracker status picker. */
export const STATUS_OPTIONS: readonly { id: BuiltinListType; title: string }[] = [
  { id: "read", title: "Reading List" },
  { id: "wish", title: "Wish List" },
  { id: "complete", title: "Completed Series" },
  { id: "hold", title: "On Hold" },
  { id: "unfinished", title: "Dropped Series" },
];

export const LIST_TYPE_TO_STATUS: Record<string, LibrarySyncStatus> = {
  read: TrackStatus.READING,
  wish: TrackStatus.PLANNING,
  complete: TrackStatus.COMPLETED,
  hold: TrackStatus.PAUSED,
  unfinished: TrackStatus.DROPPED,
};

export const STATUS_TO_LIST_TYPE: Partial<Record<TrackStatus, BuiltinListType>> = {
  [TrackStatus.READING]: "read",
  [TrackStatus.PLANNING]: "wish",
  [TrackStatus.COMPLETED]: "complete",
  [TrackStatus.PAUSED]: "hold",
  [TrackStatus.DROPPED]: "unfinished",
};

export const SORT_OPTIONS = [
  { id: "score", title: "Score" },
  { id: "title", title: "Title" },
  { id: "rating", title: "Bayesian Rating" },
  { id: "year", title: "Year" },
  { id: "date_added", title: "Date Added" },
  { id: "list_reading", title: "Most Read" },
];

export const TYPE_OPTIONS = [
  { id: "Manga", title: "Manga" },
  { id: "Manhwa", title: "Manhwa" },
  { id: "Manhua", title: "Manhua" },
  { id: "Novel", title: "Novel" },
  { id: "OEL", title: "OEL" },
];

export const FIVE_SECOND_DELAY_MS = 5_200;
