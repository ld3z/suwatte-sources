import {
  LabeledOption,
  UIForm,
  UIPicker,
  UISelect,
  UIToggle,
  UIWebViewButton,
} from "@suwatte/toolchain";

import {
  BASE_URL,
  COUNTRY_OPTIONS,
  GENRES,
  PREF_ALLOW_ADULT,
  PREF_ALLOW_UNKNOWN,
  PREF_COUNTRY,
  PREF_DENY_ECCHI,
  PREF_EXCLUDE_GENRES,
  PREF_GENRES,
  VALID_COUNTRIES,
} from "./constants";

export interface Preferences {
  genres: string[];
  excludeGenres: string[];
  country: string;
  allowAdult: boolean;
  allowUnknown: boolean;
  denyEcchi: boolean;
}

const GENRE_IDS = new Set(GENRES.map((genre) => genre.id));
/** Pickers need a non-empty id; `ANY` means no country filter. */
const ANY = "ANY";

function selectedIds(value: unknown): string[] {
  const ids = Array.isArray(value)
    ? value
    : value && typeof value === "object"
      ? (value as { include?: unknown }).include
      : undefined;
  return Array.isArray(ids)
    ? ids.filter((id): id is string => typeof id === "string" && GENRE_IDS.has(id))
    : [];
}

export async function loadPreferences(): Promise<Preferences> {
  const [genres, excludeGenres, country, allowAdult, allowUnknown, denyEcchi] = await Promise.all([
    ObjectStore.stringArray(PREF_GENRES),
    ObjectStore.stringArray(PREF_EXCLUDE_GENRES),
    ObjectStore.string(PREF_COUNTRY),
    ObjectStore.boolean(PREF_ALLOW_ADULT),
    ObjectStore.boolean(PREF_ALLOW_UNKNOWN),
    ObjectStore.boolean(PREF_DENY_ECCHI),
  ]);

  // The API has no Taiwan origin; the site groups it under "Other".
  const origin = country === "TW" ? "OTHER" : country;
  return {
    genres: selectedIds(genres),
    excludeGenres: selectedIds(excludeGenres),
    country: origin && VALID_COUNTRIES.has(origin) ? origin : "",
    allowAdult: allowAdult ?? false,
    allowUnknown: allowUnknown ?? false,
    denyEcchi: denyEcchi ?? false,
  };
}

/** Shares the search filters with the runner settings. */
export function buildSettingsForm(prefs: Preferences, verifyUrl: string = BASE_URL): UIForm {
  const countryOptions: LabeledOption[] = [{ id: ANY, title: "Any" }, ...COUNTRY_OPTIONS];

  return {
    sections: [
      {
        header: "Verification",
        footer:
          "Chapter pages are protected by a captcha. Solve it once in the browser and the site lets the source read chapters again for a while.",
        views: [
          UIWebViewButton({
            title: "Verify in Browser",
            url: { url: verifyUrl },
          }),
        ],
      },
      {
        header: "Browse Filters",
        footer:
          "The origin setting applies to browse feeds. Search filters can override it.",
        views: [
          UIPicker({
            id: PREF_COUNTRY,
            title: "Origin",
            options: countryOptions,
            defaultValue: ANY,
            currentValue: prefs.country || ANY,
          }),
        ],
      },
      {
        header: "Genres",
        footer: "Include genres to narrow the catalog, or exclude genres to hide them from search and browse feeds.",
        views: [
          UISelect({
            id: PREF_GENRES,
            title: "Include Genres",
            options: GENRES,
            exclude: false,
            defaultValue: { include: [], exclude: [] },
            currentValue: { include: prefs.genres, exclude: [] },
          }),
          UISelect({
            id: PREF_EXCLUDE_GENRES,
            title: "Exclude Genres",
            options: GENRES,
            exclude: false,
            defaultValue: { include: [], exclude: [] },
            currentValue: { include: prefs.excludeGenres, exclude: [] },
          }),
        ],
      },
      {
        header: "Content Visibility",
        views: [
          UIToggle({
            id: PREF_ALLOW_ADULT,
            title: "Include Adult",
            defaultValue: false,
            currentValue: prefs.allowAdult,
          }),
          UIToggle({
            id: PREF_ALLOW_UNKNOWN,
            title: "Include Unknown",
            defaultValue: false,
            currentValue: prefs.allowUnknown,
          }),
          UIToggle({
            id: PREF_DENY_ECCHI,
            title: "Hide Ecchi",
            defaultValue: false,
            currentValue: prefs.denyEcchi,
          }),
        ],
      },
    ],
  };
}

/** Saves each submitted value that has the expected type; others are ignored. */
export async function savePreferences(data: Record<string, unknown>): Promise<void> {
  const string = (key: string): string | undefined =>
    typeof data[key] === "string" ? (data[key] as string) : undefined;
  const boolean = (key: string): boolean | undefined =>
    typeof data[key] === "boolean" ? (data[key] as boolean) : undefined;
  const country = string(PREF_COUNTRY);
  const updates: [string, unknown][] = [
    [PREF_GENRES, selectedIds(data[PREF_GENRES])],
    [PREF_EXCLUDE_GENRES, selectedIds(data[PREF_EXCLUDE_GENRES])],
    [PREF_COUNTRY, country !== undefined && VALID_COUNTRIES.has(country) ? country : country === ANY || country === "" ? "" : undefined],
    [PREF_ALLOW_ADULT, boolean(PREF_ALLOW_ADULT)],
    [PREF_ALLOW_UNKNOWN, boolean(PREF_ALLOW_UNKNOWN)],
    [PREF_DENY_ECCHI, boolean(PREF_DENY_ECCHI)],
  ];

  for (const [key, value] of updates) {
    if (value !== undefined) await ObjectStore.set(key, value);
  }
}
