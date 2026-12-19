import { LabeledOption } from "@suwatte/toolchain";
import { BunkobonLang } from "./types";

export const BASE_URL = "https://bunkobon.moe";
export const PAGE_LIMIT = 40;

export const ALL_LANGUAGES = "all";

/** Site languages exposed as dedicated catalog variants. */
export const LANGUAGES: { code: string; name: BunkobonLang; title: string }[] = [
  { code: "en", name: "en", title: "English" },
  { code: "ja", name: "jp", title: "Japanese" },
];

export const PREF_COLLECTION = "pref_collection";
export const DEFAULT_COLLECTION = "all";

export const COLLECTION_OPTIONS: LabeledOption[] = [
  { id: "all", title: "All Collections" },
  { id: "en", title: "Official English" },
  { id: "ut", title: "Unofficial Translations" },
  { id: "jp", title: "Japanese (日本語)" },
];

export const ENGLISH_COLLECTION_OPTIONS: LabeledOption[] = [
  { id: "en", title: "Official English" },
  { id: "ut", title: "Unofficial Translations" },
];

export const SORT_OPTIONS: LabeledOption[] = [
  { id: "popular", title: "Popular" },
  { id: "trending", title: "Trending" },
  { id: "newest", title: "Newest" },
  { id: "oldest", title: "Oldest" },
  { id: "az", title: "A–Z" },
];

export const GENRE_OPTIONS: LabeledOption[] = [
  { id: "action", title: "Action" },
  { id: "adventure", title: "Adventure" },
  { id: "boys love", title: "Boys Love" },
  { id: "comedy", title: "Comedy" },
  { id: "drama", title: "Drama" },
  { id: "ecchi", title: "Ecchi" },
  { id: "fantasy", title: "Fantasy" },
  { id: "girls love", title: "Girls Love" },
  { id: "hentai", title: "Hentai" },
  { id: "horror", title: "Horror" },
  { id: "mystery", title: "Mystery" },
  { id: "romance", title: "Romance" },
  { id: "sci-fi", title: "Sci-Fi" },
  { id: "slice of life", title: "Slice of Life" },
  { id: "supernatural", title: "Supernatural" },
  { id: "thriller", title: "Thriller" },
];

export interface FeedDefinition {
  id: string;
  title: string;
  kind: "recent" | "catalog";
  sort?: "popular" | "trending" | "newest" | "oldest" | "az";
}

export const FEEDS: FeedDefinition[] = [
  { id: "recent", title: "Recently Uploaded", kind: "recent" },
  { id: "popular", title: "Popular", kind: "catalog", sort: "popular" },
  { id: "trending", title: "Trending", kind: "catalog", sort: "trending" },
  { id: "newest", title: "Newest Series", kind: "catalog", sort: "newest" },
];
