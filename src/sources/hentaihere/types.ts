export type TagNamespace =
  | "category"
  | "content"
  | "artist"
  | "parody"
  | "character"
  | "group";

export interface ParsedTagEntry {
  name: string;
  namespace: TagNamespace;
  slug: string;
  id?: string;
}

export interface ParsedCard {
  id: string;
  title: string;
  coverImage?: string;
  webUrl?: string;
  /** Numeric tag IDs from the `data-tags` attribute or tag chips. */
  tagIds: string[];
  type?: string;
  artist?: string;
  pages?: number;
  views?: number;
  rating?: number;
}

export interface ParsedListingResult {
  items: ParsedCard[];
  total?: number;
  hasNextPage: boolean;
}

export interface ParsedChapter {
  id: string;
  number: number;
  title: string;
  readPath: string;
  addedText?: string;
}

export interface ParsedDetail {
  id: string;
  title: string;
  alternateTitles: string[];
  coverImage: string;
  webUrl: string;
  type?: string;
  status?: string;
  released?: string;
  tags: ParsedTagEntry[];
  artists: ParsedTagEntry[];
  rating?: number;
  ratingCount?: number;
  views?: number;
  rank?: string;
  updatedText?: string;
  chapters: ParsedChapter[];
  /** Video entries have episodes instead of readable image pages. */
  video?: boolean;
}

export interface ReaderData {
  images: string[];
  avif?: string[];
  title?: string;
  chapterUrl?: string;
}
