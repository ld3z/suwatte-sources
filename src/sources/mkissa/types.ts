export type DatePart = {
  year?: number;
  month?: number;
  date?: number;
  hour?: number;
  minute?: number;
  second?: number;
  day?: number;
};

export type Thumbnail = {
  u: string;
  sm?: number | null;
  md?: number | null;
  ts?: number | null;
};

export type Manga = {
  _id: string;
  name?: string | null;
  englishName?: string | null;
  nativeName?: string | null;
  thumbnail?: string | null;
  tbObj?: Thumbnail | null;
  description?: string | null;
  authors?: string[] | null;
  genres?: string[] | null;
  tags?: string[] | null;
  status?: string | null;
  altNames?: string[] | null;
  averageScore?: number | null;
  score?: number | null;
  type?: string | null;
  countryOfOrigin?: string | null;
  magazine?: string | null;
  season?: { quarter?: string; year?: number } | null;
  airedStart?: DatePart | null;
  lastChapterInfo?: { sub?: { chapterString?: string; notes?: string } } | null;
  lastChapterDate?: { sub?: DatePart } | null;
  availableChapters?: { sub?: number; raw?: number } | null;
  availableChaptersDetail?: { sub?: string[]; raw?: string[] } | null;
  isAdult?: boolean | null;
  banner?: string | null;
};

export type MangaList = {
  pageInfo?: { total?: number } | null;
  edges?: Manga[] | null;
};

/** Entry from the `queryTags` persisted query. */
export type TagEntry = {
  slug?: string | null;
  name?: string | null;
  tagType?: string | null;
  mangaCount?: number | null;
};

export type PopularCard = {
  _id: string;
  name?: string | null;
  englishName?: string | null;
  nativeName?: string | null;
  thumbnail?: string | null;
  tbObj?: Thumbnail | null;
  score?: number | null;
  airedStart?: DatePart | null;
  lastChapterDate?: { sub?: DatePart } | null;
  availableChapters?: { sub?: number; raw?: number } | null;
};

export type PopularEntry = {
  anyCard?: PopularCard | null;
  card?: PopularCard | null;
};

export type CommunityEdge = {
  format?: string | null;
  card?: {
    _id?: string;
    title?: string;
    name?: string;
    englishName?: string;
    thumbnail?: string;
    cover?: string;
    tbObj?: Thumbnail | null;
  } | null;
};

export type CommunityRail = {
  edges?: CommunityEdge[] | null;
};

export type ChapterPageImage = {
  num?: number;
  url: string;
};

export type ChapterPageGroup = {
  streamerId?: string | null;
  pictureUrls?: ChapterPageImage[] | null;
  pictureUrlHead?: string | null;
  notes?: string | null;
  sourceName?: string | null;
  priority?: number | null;
};

/** `chaptersForRead` returns one edge per scanlation group, each with its own upload time. */
export type ChapterDateEdge = {
  uploadDate?: DatePart | null;
  chapterAiredDateString?: string | null;
};

export type ChapterDateConnection = {
  edges?: ChapterDateEdge[] | null;
} | null;
