import { LabeledOption } from "@suwatte/toolchain";

export const BASE_URL = "https://xcomic.me";
export const ALL_LANGUAGES = "all";

/** Same library, other hostnames. A blocked network can switch in settings. */
export const MIRRORS: LabeledOption[] = [
  { id: "https://xcomic.me", title: "xcomic.me" },
  { id: "https://xcomic.net", title: "xcomic.net" },
  { id: "https://yona.to", title: "yona.to" },
  { id: "https://comik.to", title: "comik.to" },
];

export const PAGE_SIZE = 36;
/** The deduplicated chapter list answers up to this many rows at once. */
export const CHAPTER_PAGE_SIZE = 1000;
/** Every upload, capped by the server at 600 no matter what is asked for. */
export const CHAPTER_FULL_PAGE_SIZE = 600;
export const LATEST_UPLOADS_SIZE = 20;
export const RECENTLY_ADDED_SIZE = 36;

export const DEFAULT_SORT = "field_score";

export const PREF_MIRROR = "xcomic.mirror";
export const PREF_RATINGS = "xcomic.ratings";
export const PREF_TYPES = "xcomic.types";
export const PREF_GENRES = "xcomic.genres";
export const PREF_EXCLUDE_GENRES = "xcomic.exclude-genres";
export const PREF_FORMATS = "xcomic.formats";
export const PREF_EXCLUDE_FORMATS = "xcomic.exclude-formats";
/** Legacy key retained so older clients can still import it; it no longer limits results. */
export const PREF_LANGUAGES = "xcomic.languages";
export const PREF_MERGE = "xcomic.merge";
export const PREF_DEDUPE = "xcomic.dedupe";
export const PREF_SHOW_TEAM = "xcomic.show-team";

export interface FeedDefinition {
  id: string;
  title: string;
  /** Browse sort. Cursor feeds leave this unset and use their own query. */
  sort?: string;
  kind?: "latest" | "recent";
}

export const FEEDS: FeedDefinition[] = [
  { id: "latest", title: "Latest Uploads", kind: "latest" },
  { id: "recent", title: "Recently Added", kind: "recent" },
  { id: "score", title: "Highest Rated", sort: "field_score" },
  { id: "follows", title: "Most Follows", sort: "field_follow" },
  { id: "chapters", title: "Most Chapters", sort: "field_chapter" },
];

export const SORT_OPTIONS: LabeledOption[] = [
  { id: "field_score", title: "Rating Score" },
  { id: "field_update", title: "Latest Update" },
  { id: "field_create", title: "Recently Added" },
  { id: "field_name_asc", title: "Name A-Z" },
  { id: "field_name_desc", title: "Name Z-A" },
  { id: "field_chapter", title: "Most Chapters" },
  { id: "field_follow", title: "Most Follows" },
  { id: "field_review", title: "Most Reviews" },
  { id: "field_comment", title: "Most Comments" },
];

function options(pairs: [string, string][]): LabeledOption[] {
  return pairs.map(([id, title]) => ({ id, title }));
}

export const TYPE_OPTIONS = options([
  ["cartoon", "Cartoon"],
  ["imageset", "Imageset"],
  ["manga", "Manga"],
  ["manhua", "Manhua"],
  ["manhwa", "Manhwa"],
  ["oel", "OEL"],
  ["other", "Other"],
  ["western", "Western"],
]);

export const CONTENT_RATING_OPTIONS = options([
  ["safe", "Safe"],
  ["suggestive", "Suggestive"],
  ["erotica", "Erotica"],
  ["pornographic", "Pornographic"],
]);

export const DEFAULT_RATINGS = CONTENT_RATING_OPTIONS.map((option) => option.id);
export const DEFAULT_TYPES = TYPE_OPTIONS.map((option) => option.id);
export const DEMOGRAPHIC_OPTIONS = options([
  ["shounen", "Shounen(B)"],
  ["shoujo", "Shoujo(G)"],
  ["seinen", "Seinen(M)"],
  ["josei", "Josei(W)"],
  ["kodomo", "Kodomo(Kid)"],
  ["silver_golden", "Silver & Golden"],
  ["non_human", "Non-human"],
  ["male_oriented", "Male Oriented"],
  ["female_oriented", "Female Oriented"],
  ["male_demographic_with_female_author", "Male Demographic with Female Author"],
  ["male_demographic_with_female_lead", "Male Demographic with Female Lead"],
  ["female_demographic_with_male_lead", "Female Demographic with Male Lead"],
]);

export const STATUS_OPTIONS = options([
  ["releasing", "Releasing"],
  ["completed", "Completed"],
  ["hiatus", "Hiatus"],
  ["cancelled", "Cancelled"],
  ["upcoming", "Upcoming"],
  ["unknown", "Unknown"],
]);

export const GENRE_MODE_OPTIONS = options([
  ["and", "Match all"],
  ["or", "Match any"],
]);

/** Empty means no chapter-count constraint. `any` is the picker id for that. */
export const CHAPTER_COUNT_OPTIONS = options([
  ["any", "Any"],
  ["0", "0"],
  ["1", "1+"],
  ["10", "10+"],
  ["20", "20+"],
  ["30", "30+"],
  ["40", "40+"],
  ["50", "50+"],
  ["60", "60+"],
  ["70", "70+"],
  ["80", "80+"],
  ["90", "90+"],
  ["100", "100+"],
  ["200", "200+"],
  ["300", "300+"],
  ["1-9", "1~9"],
  ["10-19", "10~19"],
  ["20-29", "20~29"],
  ["30-39", "30~39"],
  ["40-49", "40~49"],
  ["50-59", "50~59"],
  ["60-69", "60~69"],
  ["70-79", "70~79"],
  ["80-89", "80~89"],
  ["90-99", "90~99"],
  ["100-199", "100~199"],
  ["200-299", "200~299"],
]);

export const GENRE_OPTIONS = options([
  ["action", "Action"],
  ["adult", "Adult"],
  ["adventure", "Adventure"],
  ["age_gap", "Age Gap"],
  ["aliens", "Aliens"],
  ["animals", "Animals"],
  ["art_by_ai", "Art-by-AI"],
  ["bara", "Bara"],
  ["beasts", "Beasts"],
  ["blackmail", "Blackmail"],
  ["bloody", "Bloody"],
  ["bodyswap", "Bodyswap"],
  ["boys", "Boys"],
  ["boys_love", "Boys Love"],
  ["brocon_siscon", "Brocon Siscon"],
  ["cars", "Cars"],
  ["cheating_infidelity", "Cheating/Infidelity"],
  ["childhood_friends", "Childhood Friends"],
  ["college_life", "College life"],
  ["comedy", "Comedy"],
  ["comic", "Comic"],
  ["contest_winning", "Contest winning"],
  ["cooking", "Cooking"],
  ["crime", "Crime"],
  ["crossdressing", "Crossdressing"],
  ["cultivation", "Cultivation"],
  ["death_game", "Death Game"],
  ["degeneratemc", "Degeneratemc"],
  ["delinquents", "Delinquents"],
  ["dementia", "Dementia"],
  ["demons", "Demons"],
  ["drama", "Drama"],
  ["dungeons", "Dungeons"],
  ["ecchi", "Ecchi"],
  ["emperors_daughter", "Emperor's Daughter"],
  ["fantasy", "Fantasy"],
  ["female_protagonists", "Female-protagonists"],
  ["fetish", "Fetish"],
  ["futa", "Futa"],
  ["game", "Game"],
  ["genderswap", "Genderswap"],
  ["ghosts", "Ghosts"],
  ["girls", "Girls"],
  ["girls_love", "Girls Love"],
  ["gore", "Gore"],
  ["gyaru", "Gyaru"],
  ["harem", "Harem"],
  ["harlequin", "Harlequin"],
  ["hentai", "Hentai"],
  ["historical", "Historical"],
  ["horror", "Horror"],
  ["incest", "Incest"],
  ["isekai", "Isekai"],
  ["kids", "Kids"],
  ["loli", "Loli"],
  ["mafia", "Mafia"],
  ["magic", "Magic"],
  ["magical_girls", "Magical Girls"],
  ["mahjong", "Mahjong"],
  ["male_protagonists", "Male-protagonists"],
  ["martial_arts", "Martial Arts"],
  ["master_servant", "Master-Servant"],
  ["mature", "Mature"],
  ["mecha", "Mecha"],
  ["medical", "Medical"],
  ["milf", "Milf"],
  ["military", "Military"],
  ["monster_girls", "Monster Girls"],
  ["monsters", "Monsters"],
  ["music", "Music"],
  ["mystery", "Mystery"],
  ["netorare_ntr", "Netorare/NTR"],
  ["netori", "Netori"],
  ["ninja", "Ninja"],
  ["office_workers", "Office Workers"],
  ["omegaverse", "Omegaverse"],
  ["parody", "Parody"],
  ["philosophical", "Philosophical"],
  ["police", "Police"],
  ["post_apocalyptic", "Post-Apocalyptic"],
  ["psychological", "Psychological"],
  ["regression", "Regression"],
  ["reincarnation", "Reincarnation"],
  ["revenge", "Revenge"],
  ["reverse_harem", "Reverse Harem"],
  ["reverse_isekai", "Reverse Isekai"],
  ["romance", "Romance"],
  ["royal_family", "Royal family"],
  ["royalty", "Royalty"],
  ["samurai", "Samurai"],
  ["school_life", "School Life"],
  ["sci_fi", "Sci-Fi"],
  ["sexual_violence", "Sexual Violence"],
  ["shota", "Shota"],
  ["shoujo_ai", "Shoujo ai"],
  ["shounen_ai", "Shounen ai"],
  ["showbiz", "Showbiz"],
  ["slice_of_life", "Slice of Life"],
  ["sm_bdsm_sub_dom", "SM/BDSM/SUB-DOM"],
  ["smut", "Smut"],
  ["space", "Space"],
  ["sports", "Sports"],
  ["spy", "Spy"],
  ["step_family", "Step-family"],
  ["story_by_ai", "Story-by-AI"],
  ["super_power", "Super Power"],
  ["superhero", "Superhero"],
  ["supernatural", "Supernatural"],
  ["survival", "Survival"],
  ["suspense", "Suspense"],
  ["teacher_student", "Teacher-Student"],
  ["thriller", "Thriller"],
  ["time_travel", "Time Travel"],
  ["tower_climbing", "Tower Climbing"],
  ["traditional_games", "Traditional Games"],
  ["tragedy", "Tragedy"],
  ["transmigration", "Transmigration"],
  ["vampires", "Vampires"],
  ["video_games", "Video Games"],
  ["villainess", "Villainess"],
  ["violence", "Violence"],
  ["virtual_reality", "Virtual Reality"],
  ["wuxia", "Wuxia"],
  ["xianxia", "Xianxia"],
  ["xuanhuan", "Xuanhuan"],
  ["yakuzas", "Yakuzas"],
  ["youkai", "Youkai"],
  ["zombies", "Zombies"],
]);

/** Formats travel through the same genre filter the site uses for them. */
export const FORMAT_OPTIONS = options([
  ["1_koma", "1-Koma"],
  ["2_koma", "2-koma"],
  ["3_koma", "3-koma"],
  ["4_koma", "4-Koma"],
  ["adaptation", "Adaptation"],
  ["anthology", "Anthology"],
  ["artbook", "Artbook"],
  ["award_winning", "Award Winning"],
  ["doujinshi", "Doujinshi"],
  ["fan_colored", "Fan Colored"],
  ["fanbook", "Fanbook"],
  ["fanwork", "Fanwork"],
  ["full_color", "Full Color"],
  ["guidebook", "Guidebook"],
  ["illustbook", "Illustbook"],
  ["illustration_book", "Illustration Book"],
  ["japanese_novel", "Japanese Novel"],
  ["light_novel", "Light Novel"],
  ["long_strip", "Long Strip"],
  ["longstrip", "Longstrip"],
  ["novels", "Novels"],
  ["official_colored", "Official Colored"],
  ["oneshot", "Oneshot"],
  ["original_doujinshi", "Original Doujinshi"],
  ["partially_colored", "Partially Colored"],
  ["partially_colored_webtoon", "Partially Colored Webtoon"],
  ["web_comic", "Web Comic"],
  ["web_novel", "Web Novel"],
  ["webtoon", "Webtoon"],
]);

export const LANGUAGE_OPTIONS = options([
  ["en", "English"],
  ["fr", "French"],
  ["pt", "Portuguese"],
  ["pt_br", "Portuguese (BR)"],
  ["es", "Spanish"],
  ["es_419", "Spanish (LA)"],
  ["ko", "Korean"],
  ["ja", "Japanese"],
  ["id", "Indonesian"],
  ["zh", "Chinese"],
  ["ru", "Russian"],
  ["ar", "Arabic"],
  ["bg", "Bulgarian"],
  ["de", "German"],
  ["el", "Greek"],
  ["hi", "Hindi"],
  ["it", "Italian"],
  ["pl", "Polish"],
  ["th", "Thai"],
  ["tr", "Turkish"],
  ["uk", "Ukrainian"],
  ["vi", "Vietnamese"],
  ["_t", "Other"],
]);

export function resolveMirror(value: string | null | undefined): string {
  return MIRRORS.some((mirror) => mirror.id === value) ? value! : BASE_URL;
}
