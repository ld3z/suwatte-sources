import { UIForm, UIPicker, UISelect, UIToggle } from "@suwatte/toolchain";

import {
  CONTENT_RATING_OPTIONS,
  DEFAULT_RATINGS,
  DEFAULT_TYPES,
  FORMAT_OPTIONS,
  GENRE_OPTIONS,
  MIRRORS,
  PREF_DEDUPE,
  PREF_EXCLUDE_GENRES,
  PREF_EXCLUDE_FORMATS,
  PREF_FORMATS,
  PREF_MERGE,
  PREF_MIRROR,
  PREF_GENRES,
  PREF_RATINGS,
  PREF_SHOW_TEAM,
  PREF_TYPES,
  TYPE_OPTIONS,
  resolveMirror,
} from "./constants";
import { included } from "./search";

export interface Preferences {
  mirror: string;
  ratings: string[];
  types: string[];
  genres: string[];
  excludedGenres: string[];
  formats: string[];
  excludedFormats: string[];
  mergeEditions: boolean;
  deduplicateChapters: boolean;
  showTeam: boolean;
}

export async function loadPreferences(): Promise<Preferences> {
  const [mirror, ratings, types, genres, excludedGenres, formats, excludedFormats, merge, dedupe, showTeam] = await Promise.all([
    ObjectStore.string(PREF_MIRROR),
    ObjectStore.stringArray(PREF_RATINGS),
    ObjectStore.stringArray(PREF_TYPES),
    ObjectStore.stringArray(PREF_GENRES),
    ObjectStore.stringArray(PREF_EXCLUDE_GENRES),
    ObjectStore.stringArray(PREF_FORMATS),
    ObjectStore.stringArray(PREF_EXCLUDE_FORMATS),
    ObjectStore.boolean(PREF_MERGE),
    ObjectStore.boolean(PREF_DEDUPE),
    ObjectStore.boolean(PREF_SHOW_TEAM),
  ]);

  return {
    mirror: resolveMirror(mirror),
    ratings: ratings?.length ? ratings : DEFAULT_RATINGS,
    types: types?.length ? types : DEFAULT_TYPES,
    genres: genres ?? [],
    excludedGenres: excludedGenres ?? [],
    formats: formats ?? [],
    excludedFormats: excludedFormats ?? [],
    mergeEditions: merge ?? true,
    deduplicateChapters: dedupe ?? true,
    showTeam: showTeam ?? true,
  };
}

export function buildSettingsForm(prefs: Preferences): UIForm {
  return {
    sections: [
      {
        header: "Site",
        footer: "Every mirror serves the same library. Switch if one of them is unreachable.",
        views: [
          UIPicker({
            id: PREF_MIRROR,
            title: "Mirror",
            options: MIRRORS,
            defaultValue: MIRRORS[0].id,
            currentValue: prefs.mirror,
          }),
        ],
      },
      {
        header: "Library",
        footer:
          "These defaults apply to home feeds and searches when their filters are left empty. Safe Mode still hides adult titles.",
        views: [
          UISelect({
            id: PREF_RATINGS,
            title: "Content Ratings",
            options: CONTENT_RATING_OPTIONS,
            exclude: false,
            defaultValue: { include: DEFAULT_RATINGS, exclude: [] },
            currentValue: { include: prefs.ratings, exclude: [] },
          }),
          UISelect({
            id: PREF_TYPES,
            title: "Content Types",
            options: TYPE_OPTIONS,
            exclude: false,
            defaultValue: { include: DEFAULT_TYPES, exclude: [] },
            currentValue: { include: prefs.types, exclude: [] },
          }),
        ],
      },
      {
        header: "Genres",
        footer: "Include genres to narrow the catalog, or exclude genres to hide them from search and home feeds.",
        views: [
          UISelect({
            id: PREF_GENRES,
            title: "Include Genres",
            options: GENRE_OPTIONS,
            exclude: false,
            defaultValue: { include: [], exclude: [] },
            currentValue: { include: prefs.genres, exclude: [] },
          }),
          UISelect({
            id: PREF_EXCLUDE_GENRES,
            title: "Exclude Genres",
            options: GENRE_OPTIONS,
            exclude: false,
            defaultValue: { include: [], exclude: [] },
            currentValue: { include: prefs.excludedGenres, exclude: [] },
          }),
        ],
      },
      {
        header: "Formats",
        footer: "Formats describe publication style, such as webtoon or doujinshi. Include or exclude them independently of content type.",
        views: [
          UISelect({
            id: PREF_FORMATS,
            title: "Include Formats",
            options: FORMAT_OPTIONS,
            exclude: false,
            defaultValue: { include: [], exclude: [] },
            currentValue: { include: prefs.formats, exclude: [] },
          }),
          UISelect({
            id: PREF_EXCLUDE_FORMATS,
            title: "Exclude Formats",
            options: FORMAT_OPTIONS,
            exclude: false,
            defaultValue: { include: [], exclude: [] },
            currentValue: { include: prefs.excludedFormats, exclude: [] },
          }),
        ],
      },
      {
        header: "Chapters",
        footer:
          "A title on the site is the work. Each translation team is a separate edition. Merging lists those editions under the one you opened, and names the team on each chapter.",
        views: [
          UIToggle({
            id: PREF_MERGE,
            title: "Merge Editions",
            defaultValue: true,
            currentValue: prefs.mergeEditions,
          }),
          UIToggle({
            id: PREF_DEDUPE,
            title: "Deduplicate Chapter List",
            defaultValue: true,
            currentValue: prefs.deduplicateChapters,
          }),
          UIToggle({
            id: PREF_SHOW_TEAM,
            title: "Show Team In Title",
            defaultValue: true,
            currentValue: prefs.showTeam,
          }),
        ],
      },
    ],
  };
}

export async function savePreferences(data: Record<string, unknown>): Promise<void> {
  const ratings = included(data[PREF_RATINGS]);
  const types = included(data[PREF_TYPES]);
  const genres = included(data[PREF_GENRES]);
  const excludedGenres = included(data[PREF_EXCLUDE_GENRES]);
  const formats = included(data[PREF_FORMATS]);
  const excludedFormats = included(data[PREF_EXCLUDE_FORMATS]);
  const updates: [string, unknown][] = [
    [PREF_MIRROR, typeof data[PREF_MIRROR] === "string" ? data[PREF_MIRROR] : undefined],
    [PREF_RATINGS, ratings.length ? ratings : undefined],
    [PREF_TYPES, types.length ? types : undefined],
    [PREF_GENRES, PREF_GENRES in data ? genres : undefined],
    [PREF_EXCLUDE_GENRES, PREF_EXCLUDE_GENRES in data ? excludedGenres : undefined],
    [PREF_FORMATS, PREF_FORMATS in data ? formats : undefined],
    [PREF_EXCLUDE_FORMATS, PREF_EXCLUDE_FORMATS in data ? excludedFormats : undefined],
    [PREF_MERGE, typeof data[PREF_MERGE] === "boolean" ? data[PREF_MERGE] : undefined],
    [PREF_DEDUPE, typeof data[PREF_DEDUPE] === "boolean" ? data[PREF_DEDUPE] : undefined],
    [PREF_SHOW_TEAM, typeof data[PREF_SHOW_TEAM] === "boolean" ? data[PREF_SHOW_TEAM] : undefined],
  ];

  for (const [key, value] of updates) {
    if (value !== undefined) await ObjectStore.set(key, value);
  }
}

/** `Accept-Language` uses hyphens where the site's own codes use underscores. */
export function acceptLanguage(languages: string[]): string {
  const header = languages
    .map((code) => code.trim().replace(/_/g, "-"))
    .filter((code) => code && code !== "-t")
    .join(",");
  return header || "en";
}
