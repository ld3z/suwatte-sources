import { LabeledOption } from "@suwatte/toolchain";

export const BASE_URL = "https://webnex.cc";
export const HOME_URL = `${BASE_URL}/`;
export const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type ContentRatingId = "safe" | "suggestive" | "erotica" | "pornographic";
export type ChapterMode = "all" | "best";

export interface FeedDefinition {
  id: string;
  title: string;
  params: Record<string, string | string[]>;
}

export const FEEDS: FeedDefinition[] = [
  { id: "latest", title: "Latest Updates", params: { sort: "updated" } },
  { id: "popular", title: "Popular", params: { sort: "popular" } },
  { id: "newest", title: "Newest Releases", params: { sort: "year_newest" } },
  {
    id: "manhwa",
    title: "Latest Manhwa",
    params: { kind: "manhwa", sort: "updated" },
  },
  {
    id: "manga",
    title: "Latest Manga",
    params: { kind: "manga", sort: "updated" },
  },
  {
    id: "manhua",
    title: "Latest Manhua",
    params: { kind: "manhua", sort: "updated" },
  },
  {
    id: "completed",
    title: "Completed",
    params: { status: "completed", sort: "popular" },
  },
];

export const FEED_OPTIONS: LabeledOption[] = FEEDS.map(({ id, title }) => ({
  id,
  title,
}));

export const SORT_OPTIONS: LabeledOption[] = [
  { id: "popular", title: "Popular" },
  { id: "updated", title: "Recently Updated" },
  { id: "relevance", title: "Best Match" },
  { id: "year_newest", title: "Newest Releases" },
  { id: "year_oldest", title: "Oldest Releases" },
  { id: "title", title: "Title A to Z" },
];

export const VALID_SORTS = new Set(SORT_OPTIONS.map(({ id }) => id));

export const KIND_OPTIONS: LabeledOption[] = [
  { id: "manga", title: "Manga" },
  { id: "manhwa", title: "Manhwa" },
  { id: "manhua", title: "Manhua" },
];

export const STATUS_OPTIONS: LabeledOption[] = [
  { id: "ongoing", title: "Ongoing" },
  { id: "completed", title: "Completed" },
  { id: "hiatus", title: "On Hiatus" },
  { id: "cancelled", title: "Cancelled" },
];

export const DEMOGRAPHIC_OPTIONS: LabeledOption[] = [
  { id: "shounen", title: "Shounen" },
  { id: "shoujo", title: "Shoujo" },
  { id: "seinen", title: "Seinen" },
  { id: "josei", title: "Josei" },
];

export const CONTENT_RATING_OPTIONS: LabeledOption[] = [
  { id: "safe", title: "Safe" },
  { id: "suggestive", title: "Suggestive" },
  { id: "erotica", title: "Erotica" },
  { id: "pornographic", title: "Pornographic (18+)" },
];

export const CONTENT_RATING_ORDER: ContentRatingId[] = [
  "safe",
  "suggestive",
  "erotica",
  "pornographic",
];

export const DEFAULT_MAX_RATING: ContentRatingId = "suggestive";

export const LANGUAGE_OPTIONS: LabeledOption[] = [
  { id: "ja", title: "Japanese" },
  { id: "ko", title: "Korean" },
  { id: "zh", title: "Chinese" },
  { id: "zh-hk", title: "Chinese (Hong Kong)" },
];

export const GENRE_NAMES: string[] = [
  "Action",
  "Adventure",
  "Boys' Love",
  "Comedy",
  "Crime",
  "Drama",
  "Ecchi",
  "Fantasy",
  "Gender Bender",
  "Girls' Love",
  "Gore",
  "Historical",
  "Horror",
  "Isekai",
  "Josei",
  "Magical Girls",
  "Mature",
  "Mecha",
  "Medical",
  "Mystery",
  "Philosophical",
  "Psychological",
  "Romance",
  "Sci-Fi",
  "Seinen",
  "Sexual Violence",
  "Shoujo",
  "Shoujo Ai",
  "Shounen",
  "Shounen Ai",
  "Slice of Life",
  "Sports",
  "Superhero",
  "Thriller",
  "Tragedy",
  "Wuxia",
  "Yaoi",
  "Yuri",
];

export const FORMAT_NAMES: string[] = [
  "4-Koma",
  "Adaptation",
  "Anthology",
  "Award Winning",
  "Doujinshi",
  "Fan Colored",
  "Full Color",
  "Long Strip",
  "Official Colored",
  "Oneshot",
  "Self-Published",
  "User Created",
  "Web Comic",
];

export const THEME_NAMES: string[] = [
  "Aliens",
  "Animals",
  "Cooking",
  "Crossdressing",
  "Delinquents",
  "Demons",
  "Genderswap",
  "Ghosts",
  "Gyaru",
  "Harem",
  "Incest",
  "Loli",
  "Mafia",
  "Magic",
  "Martial Arts",
  "Military",
  "Monster Girls",
  "Monsters",
  "Music",
  "Ninja",
  "Office Workers",
  "Police",
  "Post-Apocalyptic",
  "Reincarnation",
  "Reverse Harem",
  "Samurai",
  "School Life",
  "Shota",
  "Supernatural",
  "Survival",
  "Time Travel",
  "Traditional Games",
  "Vampires",
  "Video Games",
  "Villainess",
  "Virtual Reality",
  "Zombies",
];

export const GENRE_OPTIONS: LabeledOption[] = GENRE_NAMES.map((name) => ({
  id: name,
  title: name,
}));

export const FORMAT_OPTIONS: LabeledOption[] = FORMAT_NAMES.map((name) => ({
  id: name,
  title: name,
}));

export const THEME_OPTIONS: LabeledOption[] = THEME_NAMES.map((name) => ({
  id: name,
  title: name,
}));

export const CHAPTER_COUNT_OPTIONS: LabeledOption[] = [
  { id: "any", title: "Any" },
  { id: "1", title: "Readable now (1+)" },
  { id: "10", title: "10 or more" },
  { id: "50", title: "50 or more" },
  { id: "100", title: "100 or more" },
  { id: "200", title: "200 or more" },
];

export const MATCH_MODE_OPTIONS: LabeledOption[] = [
  { id: "all", title: "Match All" },
  { id: "any", title: "Match Any" },
];

export const CHAPTER_MODE_OPTIONS: LabeledOption[] = [
  { id: "all", title: "All Scanlation Groups" },
  { id: "best", title: "Best Source Only" },
];

export const PREF_MAX_RATING = "webnex_max_rating";
export const PREF_HIDDEN_KINDS = "webnex_hidden_kinds";
export const PREF_HIDDEN_GENRES = "webnex_hidden_genres";
export const PREF_HIDDEN_FEEDS = "webnex_hidden_feeds";
export const PREF_CHAPTER_MODE = "webnex_chapter_mode";

export const MAX_TAXONOMY_PARAMS = 12;
export const CHAPTER_PAGE_CONCURRENCY = 16;
/** Safety cap for chapter pages estimated from the declared chapter count. */
export const MAX_CHAPTER_PAGES = 200;

/**
 * Rebuilding a chapter list can mean a full SSR download plus one request per
 * extra page, so it is the most expensive call in the runner. Keep it a little
 * longer than the shared 60s TTL; new chapters appearing is not time-critical.
 */
export const CHAPTER_LIST_TTL_MS = 3 * 60_000;
