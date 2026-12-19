export type BunkobonLang = "en" | "ut" | "jp";
export type BunkobonCollection = "all" | BunkobonLang;

export interface BunkobonCatalogItem {
  path: string;
  cat: BunkobonLang;
  lang: BunkobonLang;
  title: string;
  ranobedbId: number;
  date?: string;
  genres?: string[];
  tags?: string[];
}

export interface BunkobonCatalogResponse {
  items: BunkobonCatalogItem[];
  total: number;
  catalogTotal?: number;
  limit: number;
  offset: number;
  facets?: {
    genres?: [string, number][];
    tags?: [string, number][];
  };
}

export interface BunkobonRecentUpload {
  book_id: number;
  series_id: number;
  filename?: string;
  uploaded_at?: string;
  lang: BunkobonLang;
  volume?: string;
  title?: string;
}

export interface BunkobonRecentResponse {
  version?: number;
  uploads?: Record<string, BunkobonRecentUpload>;
}

export interface BunkobonTitleEntry {
  title: string;
  romaji?: string | null;
  lang?: string | null;
  official?: boolean;
}

export interface BunkobonPublisher {
  id: number;
  name: string;
  romaji?: string | null;
  publisher_type?: string | null;
  lang?: string | null;
}

export interface BunkobonStaff {
  role_type?: string | null;
  name: string;
  romaji?: string | null;
  staff_id?: number;
  lang?: string | null;
}

export interface BunkobonTag {
  id: number;
  name: string;
  ttype?: "genre" | "tag" | string;
}

export interface BunkobonBookSummary {
  id: number;
  title?: string | null;
  title_orig?: string | null;
  romaji?: string | null;
  romaji_orig?: string | null;
  image_id?: number | null;
  lang?: string | null;
  c_release_date?: number | null;
  c_release_dates?: Record<string, number> | null;
  sort_order?: number | null;
  book_type?: string | null;
}

export interface BunkobonSeriesResponse {
  id: number;
  lang?: BunkobonLang;
  publication_status?: string | null;
  romaji?: string | null;
  romaji_orig?: string | null;
  title?: string | null;
  title_orig?: string | null;
  description?: string | null;
  aliases?: string | null;
  start_date?: number | null;
  end_date?: number | null;
  c_start_date?: number | null;
  c_end_date?: number | null;
  web_novel?: string | null;
  website?: string | null;
  anilist_id?: number | null;
  mal_id?: number | null;
  rating?: {
    score?: number | null;
    count?: number | null;
  } | null;
  book_description?: {
    description?: string | null;
    description_ja?: string | null;
  } | null;
  titles?: BunkobonTitleEntry[];
  publishers?: BunkobonPublisher[];
  staff?: BunkobonStaff[];
  tags?: BunkobonTag[];
  books?: BunkobonBookSummary[];
  availableLanguages?: BunkobonLang[];
}

export interface BunkobonBookResponse {
  id: number;
  lang?: BunkobonLang;
  title?: string | null;
  hasEpubMapping?: boolean;
  series?: {
    id: number;
    lang?: BunkobonLang;
  };
}
