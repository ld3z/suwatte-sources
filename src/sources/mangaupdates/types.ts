import type { BuiltinListType } from "./constants";

export type ApiResponseV1 = {
  status?: string;
  reason?: string;
  context?: Record<string, any>;
};

export type TimeV1 = {
  timestamp?: number;
  as_rfc3339?: string;
  as_string?: string;
};

export type UserProfile = {
  user_id?: number;
  id?: number;
  username?: string;
};

export type MuList = {
  list_id: number;
  title: string;
  description?: string;
  type?: BuiltinListType | string;
  icon?: string;
  custom?: boolean;
  options?: {
    public?: boolean;
    show_rating?: boolean;
    show_status?: boolean;
    show_per_page?: number;
    show_latest_chapter?: boolean;
  };
};

export type ListSeriesRef = {
  id: number;
  url?: string;
  title?: string;
};

export type ListSeriesStatus = {
  volume?: number;
  chapter?: number;
  increment_volume?: number;
  increment_chapter?: number;
};

export type ListsSeriesModel = {
  series: ListSeriesRef;
  list_id?: number;
  list_type?: string;
  list_icon?: string;
  status?: ListSeriesStatus;
  priority?: number;
  time_added?: TimeV1;
};

export type ListsSeriesModelUpdate = {
  series: { id: number; title?: string };
  list_id?: number;
  status?: ListSeriesStatus;
  priority?: number;
};

export type SeriesImage = {
  url?: { original?: string; thumb?: string };
  height?: number;
  width?: number;
};

export type SeriesSummary = {
  series_id: number;
  title: string;
  url?: string;
  description?: string;
  image?: SeriesImage;
  type?: string;
  year?: string;
  bayesian_rating?: number;
  rating_votes?: number;
  genres?: { genre: string }[];
  latest_chapter?: number;
  last_updated?: TimeV1;
  associated?: { title: string }[];
  status?: string;
  completed?: boolean;
  licensed?: boolean;
  authors?: { name: string; type?: string }[];
};

export type SeriesSearchResponse = {
  total_hits?: number;
  page?: number;
  per_page?: number;
  results?: {
    record: SeriesSummary;
    hit_title?: string;
    metadata?: { user_rating?: number };
  }[];
};

export type ListsSearchResponse = {
  total_hits?: number;
  page?: number;
  per_page?: number;
  list?: MuList;
  results?: {
    record: ListsSeriesModel;
    metadata?: {
      series?: SeriesSummary;
      user_rating?: number;
    };
  }[];
};

export type SeriesRating = {
  rating: number;
  last_updated?: TimeV1;
};

export type SearchBody = {
  search?: string;
  page: number;
  perpage: number;
  orderby?: string;
  type?: string[];
  filters?: string[];
};
