export const BASE_URL = "https://novelping.com";

export const USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

export interface LabeledOption {
  id: string;
  title: string;
}

export interface FeedDefinition {
  id: string;
  title: string;
  path: string;
}

export const FEEDS: FeedDefinition[] = [
  { id: "hot", title: "Hot Novels", path: "/sort/hot" },
  { id: "updates", title: "Latest Releases", path: "/sort/updates" },
  { id: "popular", title: "Most Popular", path: "/sort/popular" },
  { id: "complete", title: "Completed Novels", path: "/sort/complete" },
];

export const SORT_OPTIONS: LabeledOption[] = [
  { id: "POPULAR", title: "Popular This Week" },
  { id: "ALL_TIME", title: "Most Viewed" },
  { id: "LASTEST", title: "Last Updated" },
  { id: "NEW", title: "Recently Added" },
  { id: "RATING", title: "Top Rated" },
  { id: "CHAPTERS", title: "Most Chapters" },
];

export const GENRE_OPTIONS: LabeledOption[] = [
  { id: "ACTION", title: "Action" },
  { id: "ADULT", title: "Adult" },
  { id: "ADVENTURE", title: "Adventure" },
  { id: "COMEDY", title: "Comedy" },
  { id: "DRAMA", title: "Drama" },
  { id: "EASTERN", title: "Eastern" },
  { id: "ECCHI", title: "Ecchi" },
  { id: "FAN-FICTION", title: "Fan-fiction" },
  { id: "FANTASY", title: "Fantasy" },
  { id: "GAME", title: "Game" },
  { id: "GENDER BENDER", title: "Gender bender" },
  { id: "GENERAL", title: "General" },
  { id: "HAREM", title: "Harem" },
  { id: "HISTORICAL", title: "Historical" },
  { id: "HORROR", title: "Horror" },
  { id: "ISEKAI", title: "Isekai" },
  { id: "JOSEI", title: "Josei" },
  { id: "LGBT+", title: "Lgbt+" },
  { id: "LITRPG", title: "Litrpg" },
  { id: "MAGIC", title: "Magic" },
  { id: "MAGICAL REALISM", title: "Magical realism" },
  { id: "MARTIAL ARTS", title: "Martial arts" },
  { id: "MATURE", title: "Mature" },
  { id: "MECHA", title: "Mecha" },
  { id: "MILITARY", title: "Military" },
  { id: "MOVIES", title: "Movies" },
  { id: "MYSTERY", title: "Mystery" },
  { id: "PSYCHOLOGICAL", title: "Psychological" },
  { id: "REALISTIC", title: "Realistic" },
  { id: "REINCARNATION", title: "Reincarnation" },
  { id: "ROMANCE", title: "Romance" },
  { id: "SCHOOL LIFE", title: "School life" },
  { id: "SCI-FI", title: "Sci-fi" },
  { id: "SEINEN", title: "Seinen" },
  { id: "SHOUJO", title: "Shoujo" },
  { id: "SHOUJO AI", title: "Shoujo ai" },
  { id: "SHOUNEN", title: "Shounen" },
  { id: "SHOUNEN AI", title: "Shounen ai" },
  { id: "SLICE OF LIFE", title: "Slice of life" },
  { id: "SMUT", title: "Smut" },
  { id: "SPORTS", title: "Sports" },
  { id: "SUPERNATURAL", title: "Supernatural" },
  { id: "SYSTEM", title: "System" },
  { id: "THRILLER", title: "Thriller" },
  { id: "TRAGEDY", title: "Tragedy" },
  { id: "URBAN", title: "Urban" },
  { id: "WUXIA", title: "Wuxia" },
  { id: "XIANXIA", title: "Xianxia" },
  { id: "XUANHUAN", title: "Xuanhuan" },
  { id: "YAOI", title: "Yaoi" },
  { id: "YURI", title: "Yuri" },
];

export const GENRE_MODE_OPTIONS: LabeledOption[] = [
  { id: "AND", title: "Match All" },
  { id: "OR", title: "Match Any" },
];

export const STATUS_OPTIONS: LabeledOption[] = [
  { id: "all", title: "All" },
  { id: "ongoing", title: "Ongoing" },
  { id: "completed", title: "Completed" },
];

export const LANGUAGE_OPTIONS: LabeledOption[] = [
  { id: "ALL", title: "All" },
  { id: "EN", title: "English" },
  { id: "CN", title: "Chinese" },
  { id: "JP", title: "Japanese" },
  { id: "KR", title: "Korean" },
];
