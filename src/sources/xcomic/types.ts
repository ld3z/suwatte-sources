export interface NamedNode {
  data?: { name?: string | null } | null;
}

export interface ComicData {
  id: string;
  name?: string | null;
  titleId?: string | null;
  subName?: string | null;
  altNames?: string[] | null;
  urlPath?: string | null;
  urlCover?: string | null;
  remoteCoverUrl?: string | null;
  originalLanguage?: string | null;
  translatedLanguage?: string | null;
  originalStatus?: string | null;
  uploadStatus?: string | null;
  readDirection?: string | null;
  type?: string | null;
  demographics?: string[] | null;
  contentRating?: string | null;
  genres?: string[] | null;
  authorNodes?: NamedNode[] | null;
  artistNodes?: NamedNode[] | null;
  publisherNodes?: NamedNode[] | null;
  tagNodes?: NamedNode[] | null;
  originalPubFrom?: { y?: number | null } | null;
  originalPubTill?: { y?: number | null } | null;
  summary?: { html?: string | null } | null;
  extraInfo?: { text?: string | null } | null;
  chapterNode_up_to?: { data?: { dname?: string | null } | null } | null;
  score_val?: number | string | null;
  follows?: number | null;
  comments_total?: number | null;
  chaps_normal?: number | null;
  views?: { field?: string | null; count?: number | null }[] | null;
  chapterPublishedAt?: number | string | null;
  dbStatus?: string | null;
  isPublic?: boolean | null;
  work?: WorkNode | null;
}

export interface WorkData {
  authors?: string[] | null;
  artists?: string[] | null;
  description?: string | null;
  format_ids?: string[] | null;
  isMerged?: boolean | null;
  mergedTo?: string | null;
  trackingSites?: TrackingSites | null;
}

export interface WorkNode {
  data?: WorkData | null;
  comicNodes?: ComicNode[] | null;
}

export interface ComicNode {
  data: ComicData;
}

/** A work plus the editions (scanlation sources) the catalogue files under it. */
export interface TitleNode {
  data: ComicData;
  comicNodes?: ComicNode[] | null;
}

export interface ChapterData {
  id: string;
  serial?: number | null;
  chaNum?: number | string | null;
  volNum?: number | string | null;
  dname?: string | null;
  title?: string | null;
  urlPath?: string | null;
  dateCreate?: number | string | null;
  dateModify?: number | string | null;
  datePublic?: number | string | null;
  srcName?: string | null;
  srcTitle?: string | null;
  dbStatus?: string | null;
  comicNode?: ComicNode | null;
}

export interface TrackingSites {
  anilist?: string | number | null;
  myanimelist?: string | number | null;
  mangaupdates?: string | number | null;
  kitsu?: string | number | null;
  animeplanet?: string | number | null;
  shikimori?: string | number | null;
  mangabaka?: string | number | null;
}

export interface GraphQLResponse<T> {
  data?: T;
  errors?: { message: string }[];
}

export interface BrowseResponse {
  get_title_browse_items?: TitleNode[] | null;
}

export interface LatestUploadsResponse {
  get_title_latestUploads?: {
    before?: number | null;
    items?: { chapters?: { data: ChapterData }[] | null }[] | null;
  } | null;
}

export interface RecentlyAddedResponse {
  get_comic_recentlyAdded?: {
    before?: number | null;
    items?: ComicNode[] | null;
  } | null;
}

export interface ComicNodeResponse {
  get_comicNode?: ComicNode | null;
}

export interface TitleNodeResponse {
  get_title_titleNode?: {
    data?: {
      isMerged?: boolean | null;
      mergedTo?: string | null;
      trackingSites?: TrackingSites | null;
    } | null;
    comicNodes?: ComicNode[] | null;
  } | null;
}

export interface ChapterListPage {
  paging?: { next?: number | null; total?: number | null } | null;
  items?: { data: ChapterData }[] | null;
}

export interface ChapterListResponse {
  get_comic_chapterList_uniqList?: ChapterListPage | null;
  get_comic_chapterList_fullList?: ChapterListPage | null;
}

export interface ChapterPagesResponse {
  get_chapterNode?: {
    data?: {
      imageUrls?: string[] | null;
      comicNode?: ComicNode | null;
    } | null;
  } | null;
}

export interface BrowseSelect {
  where: "browse";
  page: number;
  size: number;
  sortby: string;
  word: string;
  incOLangs: string[];
  incTLangs: string[];
  incGenres: string[];
  excGenres: string[];
  incGenresMode: string;
  excGenresMode: string;
  incTypes: string[];
  incDemographics: string[];
  incContentRatings: string[];
  releaseYearMin: number | null;
  releaseYearMax: number | null;
  origStatus: string[];
  chapCount: string;
}
