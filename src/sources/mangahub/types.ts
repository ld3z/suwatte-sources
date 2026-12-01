export interface Genre {
  id: number;
  slug: string;
  title: string;
  count: number;
  group: string;
}

export interface MangaItem {
  id: number;
  rank?: number;
  title: string;
  slug: string;
  status?: string;
  image?: string;
  latestChapter?: number;
  genres?: string;
  author?: string;
  isSafe?: boolean;
  isLicensed?: boolean;
  createdDate?: string;
  updatedDate?: string;
  /** Only present on the compact update feeds. */
  chapters?: SimpleChapter[];
}

export interface SimpleChapter {
  number: number;
  title: string;
  date?: string;
}

export interface MangaDetail extends MangaItem {
  mainSlug?: string;
  alternativeTitle?: string;
  artist?: string;
  description?: string;
  isWebtoon?: boolean;
  isYaoi?: boolean;
  isPorn?: boolean;
  isSoftPorn?: boolean;
  isSafe?: boolean;
}

export interface ChapterManga {
  title: string;
  slug: string;
  mainSlug?: string;
  description?: string;
  isWebtoon?: boolean;
  isYaoi?: boolean;
  isPorn?: boolean;
  isSoftPorn?: boolean;
}

export interface ChapterDetail {
  id: number;
  mangaID: number;
  number: number;
  title: string;
  slug: string;
  date?: string;
  pages: string;
  s?: string | null;
  manga?: ChapterManga;
}

export interface MangaList {
  rows: MangaItem[];
  count: number;
}

export interface GraphQLResponse<T> {
  data?: T;
  errors?: { message: string }[];
}

export interface PagePayload {
  p?: string;
  i?: string[] | Record<string, string>;
}
