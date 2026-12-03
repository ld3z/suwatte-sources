import {
  LabeledOption,
  UIForm,
  UIPicker,
  UISelect,
  UIToggle,
} from "@suwatte/toolchain";

import {
  PREF_GENRES,
  PREF_HIDE_NSFW,
  PREF_HIDE_YAOI,
  PREF_SORT,
  PREF_STATUS,
  SORT_OPTIONS,
  SORT_RELEVANCE,
  STATUS_OPTIONS,
  VALID_SORTS,
  VALID_STATUSES,
} from "./constants";

export interface Preferences {
  /** Genre slugs applied when a search doesn't pick any genres. */
  genres: string[];
  /** Status filter applied when a search doesn't pick one; empty means any. */
  status: string;
  sort: string;
  hideNSFW: boolean;
  hideYaoi: boolean;
}

/** Only the `include` side of a select is used; the site has no exclusion filter. */
function selectedIds(value: unknown): string[] {
  const ids = Array.isArray(value)
    ? value
    : value && typeof value === "object"
      ? (value as { include?: unknown }).include
      : undefined;
  return Array.isArray(ids)
    ? ids.filter((id): id is string => typeof id === "string" && id.length > 0)
    : [];
}

export async function loadPreferences(): Promise<Preferences> {
  const [genres, status, sort, hideNSFW, hideYaoi] = await Promise.all([
    ObjectStore.stringArray(PREF_GENRES),
    ObjectStore.string(PREF_STATUS),
    ObjectStore.string(PREF_SORT),
    ObjectStore.boolean(PREF_HIDE_NSFW),
    ObjectStore.boolean(PREF_HIDE_YAOI),
  ]);

  return {
    genres: genres ?? [],
    status: status && VALID_STATUSES.has(status.toUpperCase()) ? status.toUpperCase() : "",
    sort: sort && VALID_SORTS.has(sort) ? sort : SORT_RELEVANCE,
    hideNSFW: hideNSFW ?? true,
    hideYaoi: hideYaoi ?? true,
  };
}

/** Pickers need a non-empty id; `ANY` means no status filter. */
const ANY = "ANY";
const STATUS_PICKER_OPTIONS: LabeledOption[] = [
  { id: ANY, title: "Any" },
  ...STATUS_OPTIONS,
];

export function buildSettingsForm(prefs: Preferences, genres: LabeledOption[]): UIForm {
  return {
    sections: [
      {
        header: "Search Defaults",
        footer:
          "Applied to search and the directory feeds. Filters picked in a search override these defaults. Selecting an adult genre shows adult results regardless of the hide toggles.",
        views: [
          UISelect({
            id: PREF_GENRES,
            title: "Genres",
            options: genres,
            exclude: false,
            defaultValue: { include: [], exclude: [] },
            currentValue: { include: prefs.genres, exclude: [] },
          }),
          UIPicker({
            id: PREF_STATUS,
            title: "Status",
            options: STATUS_PICKER_OPTIONS,
            defaultValue: ANY,
            currentValue: prefs.status || ANY,
          }),
          UIPicker({
            id: PREF_SORT,
            title: "Default Sort",
            options: SORT_OPTIONS,
            defaultValue: SORT_RELEVANCE,
            currentValue: prefs.sort,
          }),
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
  const status = typeof data[PREF_STATUS] === "string" ? (data[PREF_STATUS] as string) : undefined;
  const sort = typeof data[PREF_SORT] === "string" ? (data[PREF_SORT] as string) : undefined;
  const normalizedStatus = status?.toUpperCase();
  const normalizedSort = sort?.toUpperCase();
  const updates: [string, unknown][] = [
    [PREF_GENRES, genres],
    [PREF_STATUS, normalizedStatus !== undefined && VALID_STATUSES.has(normalizedStatus) ? normalizedStatus : normalizedStatus === ANY || normalizedStatus === "" ? "" : undefined],
    [PREF_SORT, normalizedSort !== undefined && VALID_SORTS.has(normalizedSort) ? normalizedSort : undefined],
    [PREF_HIDE_NSFW, typeof data[PREF_HIDE_NSFW] === "boolean" ? data[PREF_HIDE_NSFW] : undefined],
    [PREF_HIDE_YAOI, typeof data[PREF_HIDE_YAOI] === "boolean" ? data[PREF_HIDE_YAOI] : undefined],
  ];

  for (const [key, value] of updates) {
    if (value !== undefined) await ObjectStore.set(key, value);
  }
}
