import { LabeledOption, UIForm, UISelect, UIToggle } from "@suwatte/toolchain";

import { PREF_EXCLUDE_GENRES, PREF_GENRES, PREF_HIDE_NSFW, PREF_HIDE_YAOI } from "./constants";

export interface Preferences {
  /** Genre slugs applied when a search doesn't pick any genres. */
  genres: string[];
  excludeGenres: string[];
  hideNSFW: boolean;
  hideYaoi: boolean;
}

function selectedIds(value: unknown, side: "include" | "exclude" = "include"): string[] {
  const ids = Array.isArray(value)
    ? value
    : value && typeof value === "object"
      ? (value as Record<string, unknown>)[side]
      : undefined;
  return Array.isArray(ids)
    ? ids.filter((id): id is string => typeof id === "string" && id.length > 0)
    : [];
}

export async function loadPreferences(): Promise<Preferences> {
  const [genres, excludeGenres, hideNSFW, hideYaoi] = await Promise.all([
    ObjectStore.stringArray(PREF_GENRES),
    ObjectStore.stringArray(PREF_EXCLUDE_GENRES),
    ObjectStore.boolean(PREF_HIDE_NSFW),
    ObjectStore.boolean(PREF_HIDE_YAOI),
  ]);

  return {
    genres: genres ?? [],
    excludeGenres: excludeGenres ?? [],
    hideNSFW: hideNSFW ?? true,
    hideYaoi: hideYaoi ?? true,
  };
}

export function buildSettingsForm(prefs: Preferences, genres: LabeledOption[]): UIForm {
  return {
    sections: [
      {
        header: "Genres",
        footer:
          "Choose included and excluded genres here. These defaults apply to search and directory feeds; search filters can override them.",
        views: [
          UISelect({
            id: PREF_GENRES,
            title: "Include Genres",
            options: genres,
            exclude: false,
            defaultValue: { include: [], exclude: [] },
            currentValue: { include: prefs.genres, exclude: [] },
          }),
          UISelect({
            id: PREF_EXCLUDE_GENRES,
            title: "Exclude Genres",
            options: genres,
            exclude: false,
            defaultValue: { include: [], exclude: [] },
            currentValue: { include: prefs.excludeGenres, exclude: [] },
          }),
        ],
      },
      {
        header: "Content Visibility",
        footer: "Selecting an adult genre shows adult results regardless of the hide toggles.",
        views: [
          UIToggle({
            id: PREF_HIDE_NSFW,
            title: "Hide NSFW",
            defaultValue: true,
            currentValue: prefs.hideNSFW,
          }),
          UIToggle({
            id: PREF_HIDE_YAOI,
            title: "Hide Yaoi",
            defaultValue: true,
            currentValue: prefs.hideYaoi,
          }),
        ],
      },
    ],
  };
}

/** Saves each submitted value that has the expected type; others are ignored. */
export async function savePreferences(data: Record<string, unknown>): Promise<void> {
  const genres = selectedIds(data[PREF_GENRES]);
  const updates: [string, unknown][] = [
    [PREF_GENRES, genres],
    [
      PREF_EXCLUDE_GENRES,
      selectedIds(data[PREF_EXCLUDE_GENRES]),
    ],
    [PREF_HIDE_NSFW, typeof data[PREF_HIDE_NSFW] === "boolean" ? data[PREF_HIDE_NSFW] : undefined],
    [PREF_HIDE_YAOI, typeof data[PREF_HIDE_YAOI] === "boolean" ? data[PREF_HIDE_YAOI] : undefined],
  ];

  for (const [key, value] of updates) {
    if (value !== undefined) await ObjectStore.set(key, value);
  }
}
