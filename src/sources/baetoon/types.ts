export interface ApiResponse<T> {
  status?: string;
  code?: number;
  data: T;
}

export interface Pagination {
  total: number;
  page: number;
  totalPages: number;
  limit?: number;
}

export interface TitleSummary {
  id: string;
  slug: string;
  title: string;
  seriesHref: string;
  cover?: string;
  coverNormal?: string;
  coverSmall?: string;
  fallback?: string;
  latestChapter?: string;
  latestChapterNum?: number;
  latestChapterUrl?: string;
  chapterHref?: string;
  tags?: string[];
  author?: string;
  synopsis?: string;
  status?: string;
  views?: number;
  rating?: number;
  timeText?: string;
}

export interface ChapterSource {
  id: string;
  title?: string;
  href: string;
  datetime?: string;
  timeText?: string;
  pagesCount?: number;
  sourceName?: string;
  lang?: string;
}

export interface ChapterEntry extends ChapterSource {
  number: string;
  sources?: ChapterSource[];
}

export interface SeriesDetail {
  id: string;
  slug: string;
  title: string;
  alternativeNames?: string[];
  coverNormal?: string;
  coverSmall?: string;
  fallback?: string;
  author?: string;
  artist?: string;
  tags?: string[];
  keywords?: string[];
  type?: string;
  status?: string;
  released?: string;
  adultContent?: boolean;
  subscriptions?: number;
  views?: number;
  rating?: number;
  description?: string;
  chapters?: ChapterEntry[];
  recommendations?: TitleSummary[];
}

export interface ChapterDetail {
  id: string;
  number: string;
  title?: string;
  seriesId?: string;
  seriesSlug?: string;
  seriesTitle?: string;
  seriesHref?: string;
  seriesCover?: string;
  sourceName?: string;
  lang?: string;
  createdAt?: string;
  pages: string[];
}

export interface GenreEntry {
  name: string;
  slug: string;
  count?: number;
}

export interface HomeData {
  hotToday?: TitleSummary[];
  latestUpdates?: TitleSummary[];
  recentAdded?: TitleSummary[];
  sidebarHot?: {
    weekly?: TitleSummary[];
    monthly?: TitleSummary[];
    allTime?: TitleSummary[];
  };
  popularGenres?: GenreEntry[];
}
