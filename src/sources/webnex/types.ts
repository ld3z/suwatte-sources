import { ContentRatingId } from "./constants";

export interface ParsedCard {
  id: string;
  href: string;
  title: string;
  cover?: string;
  kind?: string;
  latestChapter?: string;
  updatedAt?: string;
}

export interface ParsedListing {
  items: ParsedCard[];
  total?: number;
  page?: number;
  totalPages?: number;
  hasNextPage: boolean;
}

export interface ParsedChapterUpload {
  slug: string;
  group?: string;
  date?: Date;
  isPrimary: boolean;
}

export interface ParsedChapterRow {
  number: number;
  title?: string;
  uploads: ParsedChapterUpload[];
}

export interface ParsedDetail {
  id: string;
  title: string;
  canonicalUrl: string;
  cover?: string;
  artworks: string[];
  additionalTitles: string[];
  authors: string[];
  artists: string[];
  studios: string[];
  summary?: string;
  status?: string;
  kind?: string;
  year?: string;
  language?: string;
  demographic?: string;
  contentRating?: ContentRatingId;
  score?: number;
  views?: number;
  chapterCount?: number;
  genres: string[];
  themes: string[];
  formats: string[];
  tags: string[];
  groups: string[];
  endpoints: Record<string, string>;
  links: { title: string; url: string }[];
}

export interface ParsedSeriesPage {
  detail: ParsedDetail;
  chapters: ParsedChapterRow[];
  totalChapterPages: number;
}

export type WebnexDeepLink =
  | { kind: "series"; id: string }
  | { kind: "chapter"; contentId: string; chapterId: string };

export interface BrowseQueryParam {
  key: string;
  value: string;
}
