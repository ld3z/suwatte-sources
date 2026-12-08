export type ContentRatingId = "safe" | "suggestive" | "erotica" | "pornographic";

/** A chapter reference attached to a title in catalogue responses. */
export interface LatestRef {
  id?: string;
  label?: string | null;
  date?: string | null;
}

/**
 * One catalogue title. Scores are out of 10; ids are the site's nine-character
 * `w`-prefixed slugs (for example `wq9cz10r0`).
 */
export interface TitleItem {
  id: string;
  title: string;
  altTitle?: string | null;
  native?: string | null;
  /** Cover file name, served by `/api/cover/{id}/{file}`. */
  cover?: string | null;
  status?: string | null;
  year?: number | null;
  rating?: number | null;
  follows?: number | null;
  authors?: string[] | null;
  artists?: string[] | null;
  originalLanguage?: string | null;
  demographic?: string | null;
  chapters?: number | null;
  publisher?: string | null;
  updatedAt?: string | null;
  addedAt?: string | null;
  tagNames?: string[] | null;
  adult?: boolean | null;
  suggestive?: boolean | null;
  editions?: Record<string, string> | null;
  latest?: LatestRef | null;
}

export interface PagedResponse {
  items: TitleItem[];
  total?: number | null;
  /** Zero-based page index returned by the API. */
  page?: number;
  /** Total number of pages. */
  pages?: number;
}

export interface FactsResponse {
  facts?: Record<
    string,
    {
      latest?: LatestRef;
      rating?: number | null;
    }
  >;
}

/** A release in `/api/chapters/{mangaId}`. */
export interface ChapterEntry {
  id: string;
  /** Usually a decimal string such as `"231.1"`; oneshots can omit it. */
  number?: string | number | null;
  title?: string | null;
  volume?: string | number | null;
  pages?: number | null;
  date?: string | number | null;
  groups?: string[] | null;
  /** Other uploads of the same chapter, one per group. */
  also?: string[] | null;
  external?: string | null;
  added?: string | number | null;
  feedDate?: string | number | null;
  addedAt?: string | number | null;
  createdAt?: string | number | null;
  updatedAt?: string | number | null;
  publishedAt?: string | number | null;
  releaseDate?: string | number | null;
  uploadedAt?: string | number | null;
  at?: string | number | null;
}

export interface ChaptersResponse {
  chapters: ChapterEntry[];
  groups?: unknown[];
  numbersReset?: boolean;
}

export interface Tag {
  id: string;
  name: string;
  group: string;
}

export interface TagsResponse {
  tags: Tag[];
}

/** A refused reader request, e.g. a reading limit. */
export interface ReaderLimit {
  code?: string;
  error?: string;
  reason?: string;
  retryAfterSec?: number;
}
