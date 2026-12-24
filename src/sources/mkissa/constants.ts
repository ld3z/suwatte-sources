import { LabeledOption } from "@suwatte/toolchain";

export const BASE_URL = "https://mkissa.to";
export const API_BASE = "https://api.mkissa.net";
/** Cover files. The site origin serves the app shell for these paths. */
export const COVER_ORIGIN = "https://aln.youtube-anime.com";
/** Chapter pages. The cover host only redirects here, and this host requires the site referer. */
export const PAGE_ORIGIN = "https://ytimgf.youtube-anime.com";
export const BUILD_ID = 194;

export const API_HASH = {
  browse:
    "b276e1bd49b2f9718dc8429035fc2f0a979e6027c561c6dd6605cd751a904331",
  popular:
    "c947693e2a04dfa9074df5ec01c6c5209fc9f9556f3e5d420dbca97f9d1b6d98",
  detail:
    "a015ad6b39d554548a68c658557761d880ed1907ceb5adfd93fc2ba9bb4b6370",
  tags:
    "cda3063b249be5ee6f30d3942cedd7e22739be3e09a24eb9ec9dc703246b9656",
  community:
    "445e9bee7decbefb88df367d543174704a4dd5ee1259642d61e95baaa637d5b3",
} as const;

export const PAGE_SIZE = 26;
export const POPULAR_SIZE = 20;
/** `queryTags` caps each page at 100 and serves the catalogue in view order. */
export const TAG_PAGE_SIZE = 100;
export const TAG_MAX_PAGES = 10;
export const TAG_OPTIONS_KEY = "options:tags";
/**
 * Most chapter dates come from one bulk range query. The fallback per-chapter
 * lookup is throttled by the API to roughly three calls per five seconds.
 */
export const CHAPTER_DATE_BATCH = 3;
export const CHAPTER_DATE_DELAY_MS = 5_500;
/** Upload groups requested for one chapter; reader pages are grouped per edge. */
export const CHAPTER_EDGE_LIMIT = 10;

/** Settings keys; these hold defaults for browse feeds and search. */
export const PREF_GENRES = "mkissa.genres";
export const PREF_EXCLUDE_GENRES = "mkissa.excludeGenres";
export const PREF_TAGS = "mkissa.tags";
export const PREF_EXCLUDE_TAGS = "mkissa.excludeTags";
export const PREF_COUNTRY = "mkissa.country";
export const PREF_ALLOW_ADULT = "mkissa.allowAdult";
export const PREF_ALLOW_UNKNOWN = "mkissa.allowUnknown";
export const PREF_DENY_ECCHI = "mkissa.denyEcchi";
/** Last chapter that hit the site's captcha, opened from the settings form. */
export const PREF_CAPTCHA_URL = "mkissa.captchaUrl";

export type FeedKind = "latest" | "popular" | "top" | "community";

export interface FeedDefinition {
  id: FeedKind;
  title: string;
  sortBy?: string;
}

export const FEEDS: FeedDefinition[] = [
  { id: "latest", title: "Latest Updates" },
  { id: "popular", title: "Popular Manga" },
  { id: "top", title: "Top Rated", sortBy: "Top" },
  { id: "community", title: "Community Picks" },
];

export const SORT_OPTIONS: LabeledOption[] = [
  { id: "Popular", title: "Popular" },
  { id: "Top", title: "Top Rated" },
  { id: "Latest_Update", title: "Latest Updates" },
  { id: "Release_Year", title: "Release Year" },
  { id: "Name_ASC", title: "Name (A-Z)" },
  { id: "Name_DESC", title: "Name (Z-A)" },
];

export const GENRES: LabeledOption[] = [
  { id: "4 Koma", title: "4 Koma" },
  { id: "Action", title: "Action" },
  { id: "Adventure", title: "Adventure" },
  { id: "Cars", title: "Cars" },
  { id: "Comedy", title: "Comedy" },
  { id: "Dementia", title: "Dementia" },
  { id: "Demons", title: "Demons" },
  { id: "Doujinshi", title: "Doujinshi" },
  { id: "Drama", title: "Drama" },
  { id: "Ecchi", title: "Ecchi" },
  { id: "Fantasy", title: "Fantasy" },
  { id: "Game", title: "Game" },
  { id: "Gender Bender", title: "Gender Bender" },
  { id: "Harem", title: "Harem" },
  { id: "Historical", title: "Historical" },
  { id: "Horror", title: "Horror" },
  { id: "Josei", title: "Josei" },
  { id: "Kids", title: "Kids" },
  { id: "Magic", title: "Magic" },
  { id: "Martial Arts", title: "Martial Arts" },
  { id: "Mecha", title: "Mecha" },
  { id: "Military", title: "Military" },
  { id: "Music", title: "Music" },
  { id: "Mystery", title: "Mystery" },
  { id: "Parody", title: "Parody" },
  { id: "Police", title: "Police" },
  { id: "Psychological", title: "Psychological" },
  { id: "Romance", title: "Romance" },
  { id: "Samurai", title: "Samurai" },
  { id: "School", title: "School" },
  { id: "Sci-Fi", title: "Sci-Fi" },
  { id: "Seinen", title: "Seinen" },
  { id: "Shoujo", title: "Shoujo" },
  { id: "Shoujo Ai", title: "Shoujo Ai" },
  { id: "Shounen", title: "Shounen" },
  { id: "Shounen Ai", title: "Shounen Ai" },
  { id: "Slice of Life", title: "Slice of Life" },
  { id: "Space", title: "Space" },
  { id: "Sports", title: "Sports" },
  { id: "Super Power", title: "Super Power" },
  { id: "Supernatural", title: "Supernatural" },
  { id: "Thriller", title: "Thriller" },
  { id: "Vampire", title: "Vampire" },
  { id: "Yaoi", title: "Yaoi" },
  { id: "Yuri", title: "Yuri" },
  { id: "Suspense", title: "Suspense" },
  { id: "Tragedy", title: "Tragedy" },
  { id: "Webtoons", title: "Webtoons" },
  { id: "Youkai", title: "Youkai" },
  { id: "Adult", title: "Adult" },
  { id: "Cooking", title: "Cooking" },
  { id: "Post Apocalyptic", title: "Post Apocalyptic" },
  { id: "Gyaru", title: "Gyaru" },
  { id: "Crossdressing", title: "Crossdressing" },
  { id: "Monster Girls", title: "Monster Girls" },
  { id: "Reincarnation", title: "Reincarnation" },
  { id: "Zombies", title: "Zombies" },
  { id: "Mature", title: "Mature" },
  { id: "One Shot", title: "One Shot" },
  { id: "Reverse Harem", title: "Reverse Harem" },
  { id: "Manhwa", title: "Manhwa" },
  { id: "Manhua", title: "Manhua" },
  { id: "Isekai", title: "Isekai" },
  { id: "Medical", title: "Medical" },
];

export const COUNTRY_OPTIONS: LabeledOption[] = [
  { id: "JP", title: "Japan" },
  { id: "KR", title: "Korea" },
  { id: "CN", title: "China" },
  { id: "OTHER", title: "Other" },
];

export const VALID_SORTS = new Set(SORT_OPTIONS.map((option) => option.id));
export const VALID_COUNTRIES = new Set(COUNTRY_OPTIONS.map((option) => option.id));

/** Popular tag slugs used when the live tag vocabulary cannot be loaded. */
export const FALLBACK_TAG_OPTIONS: LabeledOption[] = [
  { id: "theme:full_color", title: "Full Color" },
  { id: "theme:school_life", title: "School Life" },
  { id: "theme:web_comic", title: "Web Comic" },
  { id: "theme:boys_love", title: "Boys' Love" },
  { id: "theme:long_strip", title: "Long Strip" },
  { id: "theme:adaptation", title: "Adaptation" },
  { id: "theme:female_protagonist", title: "Female Protagonist" },
  { id: "theme:male_protagonist", title: "Male Protagonist" },
  { id: "theme:school", title: "School" },
  { id: "theme:girls_love", title: "Girls' Love" },
  { id: "theme:webtoon", title: "Webtoon" },
  { id: "theme:monsters", title: "Monsters" },
  { id: "theme:seinen", title: "Seinen" },
  { id: "theme:shoujo", title: "Shoujo" },
  { id: "theme:shounen", title: "Shounen" },
  { id: "theme:josei", title: "Josei" },
  { id: "theme:time_travel", title: "Time Travel" },
  { id: "theme:tragedy", title: "Tragedy" },
  { id: "theme:magic", title: "Magic" },
  { id: "theme:age_gap", title: "Age Gap" },
  { id: "theme:crime", title: "Crime" },
  { id: "theme:revenge", title: "Revenge" },
  { id: "theme:super_power", title: "Super Power" },
  { id: "theme:martial_arts", title: "Martial Arts" },
  { id: "theme:royalty", title: "Royalty" },
  { id: "theme:4_koma", title: "4-Koma" },
  { id: "theme:demons", title: "Demons" },
  { id: "theme:genderswap", title: "Genderswap" },
  { id: "theme:villainess", title: "Villainess" },
  { id: "theme:yandere", title: "Yandere" },
  { id: "theme:reincarnation", title: "Reincarnation" },
  { id: "theme:isekai", title: "Isekai" },
  { id: "theme:loli", title: "Loli" },
  { id: "format:full_color", title: "Full Color" },
];
