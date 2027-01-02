import {
  Content,
  ContentRating,
  ContentStatus,
  Item,
  TrackStatus,
} from "@suwatte/toolchain";
import type { LibrarySyncStatus } from "@suwatte/toolchain";

import {
  LIST_TYPE_TO_STATUS,
  SITE_URL,
  STATUS_TO_LIST_TYPE,
} from "./constants";
import type {
  BuiltinListType,
} from "./constants";
import type { ListsSeriesModel, MuList, SeriesSummary, TimeV1 } from "./types";

/** MangaUpdates has no placeholder cover in its API; use the site emblem. */
const FALLBACK_COVER = `${SITE_URL}/images/manga-updates.svg`;

export function seriesIdOf(value: string): number | null {
  const match = String(value ?? "").trim().match(/^(?:mu:|track:|mangaupdates:)?(\d{1,15})$/i);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function httpUrl(value?: string): string | undefined {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value)) return undefined;
  return value;
}

export function dateFrom(time?: TimeV1): Date | undefined {
  if (!time) return undefined;
  if (time.as_rfc3339) {
    const date = new Date(time.as_rfc3339);
    if (!Number.isNaN(date.getTime())) return date;
  }
  if (typeof time.timestamp === "number" && Number.isFinite(time.timestamp)) {
    return new Date(time.timestamp * 1000);
  }
  return undefined;
}

/** Maps a MangaUpdates list to a Suwatte track status, when the list is one of the five built-in lists. */
export function statusForList(list?: MuList | null): LibrarySyncStatus | undefined {
  if (!list) return undefined;
  if (list.type && LIST_TYPE_TO_STATUS[list.type] !== undefined) {
    return LIST_TYPE_TO_STATUS[list.type];
  }
  const title = (list.title ?? "").toLowerCase();
  if (title.includes("reading")) return TrackStatus.READING;
  if (title.includes("wish")) return TrackStatus.PLANNING;
  if (title.includes("complet")) return TrackStatus.COMPLETED;
  if (title.includes("hold")) return TrackStatus.PAUSED;
  if (title.includes("drop") || title.includes("unfinish")) return TrackStatus.DROPPED;
  return undefined;
}

export function listTypeForStatus(status: TrackStatus): BuiltinListType | undefined {
  return STATUS_TO_LIST_TYPE[status];
}

/**
 * Opaque evidence for the observed status field. At push time the source
 * re-reads the list membership and compares its current list id to this value.
 */
export function statusEvidence(listId?: number): string | undefined {
  return typeof listId === "number" && Number.isFinite(listId)
    ? `mu-list:${listId}`
    : undefined;
}

export function listIdFromEvidence(evidence?: string): number | null {
  const id = evidence?.match(/^mu-list:(\d+)$/)?.[1];
  return id ? Number(id) : null;
}

export function coverOf(series?: SeriesSummary): string {
  return (
    httpUrl(series?.image?.url?.thumb) ??
    httpUrl(series?.image?.url?.original) ??
    FALLBACK_COVER
  );
}

export function webUrlOf(seriesId: number, url?: string): string {
  return httpUrl(url) ?? `${SITE_URL}/series.html?id=${seriesId}`;
}

export function ratingOf(series?: SeriesSummary): ContentRating {
  const genres = (series?.genres ?? []).map((g) => g.genre.toLowerCase());
  return genres.some((g) => /hentai|erotica|adult/.test(g))
    ? ContentRating.MATURE
    : ContentRating.SUGGESTIVE;
}

export function contentStatusOf(status?: string, completed?: boolean): ContentStatus {
  if (completed === true) return ContentStatus.COMPLETED;
  switch ((status ?? "").toLowerCase()) {
    case "completed":
      return ContentStatus.COMPLETED;
    case "cancelled":
      return ContentStatus.CANCELLED;
    case "hiatus":
      return ContentStatus.HIATUS;
    case "ongoing":
      return ContentStatus.ONGOING;
    default:
      return ContentStatus.UNKNOWN;
  }
}

export function toItem(series: SeriesSummary): Item {
  const id = String(series.series_id);
  return {
    id,
    title: series.title || `Series ${id}`,
    subtitle: series.type || undefined,
    coverImage: coverOf(series),
    webUrl: webUrlOf(series.series_id, series.url),
    rating: ratingOf(series),
  };
}

export function listSeriesToItem(record: ListsSeriesModel, series?: SeriesSummary): Item {
  const id = series?.series_id ?? record.series.id;
  return {
    id: String(id),
    title: series?.title || record.series.title || `Series ${id}`,
    subtitle: series?.type || undefined,
    coverImage: coverOf(series),
    webUrl: webUrlOf(id, series?.url ?? record.series.url),
    rating: ratingOf(series),
  };
}

function nonEmpty<T>(values?: T[]): T[] | undefined {
  return values && values.length > 0 ? values : undefined;
}

export function toContent(series: SeriesSummary, trackStatus?: TrackStatus): Content {
  const id = series.series_id;
  const scores = typeof series.bayesian_rating === "number"
    ? [{ title: "MangaUpdates", value: series.bayesian_rating, maximum: 10, url: webUrlOf(id, series.url) }]
    : undefined;

  const details: Record<string, string> = {
    ...(series.type ? { Type: series.type } : {}),
    ...(series.year ? { Year: series.year } : {}),
    ...(series.completed !== undefined ? { "Scanlation Completed": series.completed ? "Yes" : "No" } : {}),
  };

  return {
    title: series.title || `Series ${id}`,
    coverImage: coverOf(series),
    webUrl: webUrlOf(id, series.url),
    rating: ratingOf(series),
    status: contentStatusOf(series.status, series.completed),
    summary: series.description,
    additionalTitles: nonEmpty(series.associated?.map((a) => a.title).filter((t) => t.length > 0)),
    ...(Object.keys(details).length > 0 ? { additionalDetails: details } : {}),
    scores: nonEmpty(scores),
    statistics: {
      rating: series.bayesian_rating,
    },
    genres: nonEmpty(
      series.genres
        ?.map((g) => ({ id: g.genre.toLowerCase(), title: g.genre }))
        .filter((g) => g.title.length > 0)
    ),
    credits: nonEmpty(
      series.authors
        ?.map((a) => ({ name: a.name, role: a.type }))
        .filter((a) => a.name.length > 0)
    ),
    endpoints: { mangaupdates: String(id) },
    ...(trackStatus !== undefined ? { trackStatus } : {}),
  };
}
