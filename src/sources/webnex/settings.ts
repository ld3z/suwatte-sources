import {
  LabeledOption,
  UIForm,
  UIPicker,
  UISection,
  UISelect,
  UIWebViewButton,
} from "@suwatte/toolchain";

import {
  CHAPTER_MODE_OPTIONS,
  ChapterMode,
  CONTENT_RATING_OPTIONS,
  CONTENT_RATING_ORDER,
  ContentRatingId,
  DEFAULT_MAX_RATING,
  FEED_OPTIONS,
  GENRE_OPTIONS,
  HOME_URL,
  KIND_OPTIONS,
  PREF_CHAPTER_MODE,
  PREF_HIDDEN_FEEDS,
  PREF_HIDDEN_GENRES,
  PREF_HIDDEN_KINDS,
  PREF_MAX_RATING,
} from "./constants";

export interface Preferences {
  maxRating: ContentRatingId;
  hiddenKinds: string[];
  hiddenGenres: string[];
  hiddenFeeds: string[];
  chapterMode: ChapterMode;
}

const VALID_RATINGS = new Set<string>(CONTENT_RATING_ORDER);
const VALID_KINDS = new Set(KIND_OPTIONS.map(({ id }) => id));
const VALID_GENRES = new Set(GENRE_OPTIONS.map(({ id }) => id));
const VALID_FEEDS = new Set(FEED_OPTIONS.map(({ id }) => id));

function validList(value: string[] | null, allowed: Set<string>): string[] {
  return [...new Set((value ?? []).filter((id) => allowed.has(id)))];
}

export async function isSafeModeEnabled(): Promise<boolean> {
  try {
    return (await Application.getContentIntent()).isSafeModeEnabled === true;
  } catch {
    return false;
  }
}

export function effectiveMaxRating(
  prefs: Preferences,
  safeMode: boolean
): ContentRatingId {
  return safeMode ? "safe" : prefs.maxRating;
}

export function preferenceCookies(
  prefs: Preferences,
  safeMode: boolean
): { name: string; value: string }[] {
  const cookies: { name: string; value: string }[] = [
    { name: "content-rating", value: effectiveMaxRating(prefs, safeMode) },
  ];
  if (prefs.hiddenKinds.length > 0) {
    cookies.push({
      name: "hide-types",
      value: encodeURIComponent(prefs.hiddenKinds.join(",")),
    });
  }
  if (prefs.hiddenGenres.length > 0) {
    cookies.push({
      name: "hide-genres",
      value: encodeURIComponent(JSON.stringify(prefs.hiddenGenres)),
    });
  }
  return cookies;
}

export async function loadPreferences(): Promise<Preferences> {
  const [maxRating, hiddenKinds, hiddenGenres, hiddenFeeds, chapterMode] =
    await Promise.all([
      ObjectStore.string(PREF_MAX_RATING),
      ObjectStore.stringArray(PREF_HIDDEN_KINDS),
      ObjectStore.stringArray(PREF_HIDDEN_GENRES),
      ObjectStore.stringArray(PREF_HIDDEN_FEEDS),
      ObjectStore.string(PREF_CHAPTER_MODE),
    ]);

  return {
    maxRating:
      maxRating && VALID_RATINGS.has(maxRating)
        ? (maxRating as ContentRatingId)
        : DEFAULT_MAX_RATING,
    hiddenKinds: validList(hiddenKinds, VALID_KINDS),
    hiddenGenres: validList(hiddenGenres, VALID_GENRES),
    hiddenFeeds: validList(hiddenFeeds, VALID_FEEDS),
    chapterMode: chapterMode === "best" ? "best" : "all",
  };
}

export function buildSettingsForm(
  prefs: Preferences,
  safeMode: boolean
): UIForm {
  const ratingOptions: LabeledOption[] = safeMode
    ? CONTENT_RATING_OPTIONS.filter(({ id }) => id === "safe")
    : CONTENT_RATING_OPTIONS;

  const browseSection: UISection = {
    header: "Browse Settings",
    footer: safeMode
      ? "Safe Mode is enabled in Suwatte, so only Safe titles are shown."
      : "Applies to home feeds and search. Hidden types and genres are filtered server-side by Webnex.",
    views: [
      UIPicker({
        id: PREF_MAX_RATING,
        title: "Maximum Content Rating",
        options: ratingOptions,
        defaultValue: safeMode ? "safe" : DEFAULT_MAX_RATING,
        currentValue: effectiveMaxRating(prefs, safeMode),
      }),
      UISelect({
        id: PREF_HIDDEN_KINDS,
        title: "Hidden Types",
        options: KIND_OPTIONS,
        exclude: false,
        defaultValue: { include: [], exclude: [] },
        currentValue: { include: prefs.hiddenKinds, exclude: [] },
      }),
      UISelect({
        id: PREF_HIDDEN_GENRES,
        title: "Hidden Genres",
        options: GENRE_OPTIONS,
        exclude: false,
        defaultValue: { include: [], exclude: [] },
        currentValue: { include: prefs.hiddenGenres, exclude: [] },
      }),
    ],
  };

  return {
    sections: [
      {
        header: "Reading",
        footer:
          "Choose whether to display every scanlation group's upload for each chapter or only Webnex's default best source.",
        views: [
          UIPicker({
            id: PREF_CHAPTER_MODE,
            title: "Chapter Uploads",
            options: CHAPTER_MODE_OPTIONS,
            defaultValue: "all",
            currentValue: prefs.chapterMode,
          }),
          UIWebViewButton({
            title: "Open Webnex",
            url: { url: HOME_URL },
          }),
        ],
      },
      browseSection,
      {
        header: "Home Page",
        views: [
          UISelect({
            id: PREF_HIDDEN_FEEDS,
            title: "Hidden Feeds",
            options: FEED_OPTIONS,
            exclude: false,
            defaultValue: { include: [], exclude: [] },
            currentValue: { include: prefs.hiddenFeeds, exclude: [] },
          }),
        ],
      },
    ],
  };
}

export async function savePreferences(
  data: Record<string, unknown>
): Promise<void> {
  const maxRating = data[PREF_MAX_RATING];
  if (typeof maxRating === "string" && VALID_RATINGS.has(maxRating)) {
    await ObjectStore.set(PREF_MAX_RATING, maxRating);
  }

  const chapterMode = data[PREF_CHAPTER_MODE];
  if (chapterMode === "all" || chapterMode === "best") {
    await ObjectStore.set(PREF_CHAPTER_MODE, chapterMode);
  }

  const listKeys: [string, Set<string>][] = [
    [PREF_HIDDEN_KINDS, VALID_KINDS],
    [PREF_HIDDEN_GENRES, VALID_GENRES],
    [PREF_HIDDEN_FEEDS, VALID_FEEDS],
  ];
  for (const [key, allowed] of listKeys) {
    const value = data[key] as { include?: unknown } | undefined;
    if (value && typeof value === "object" && Array.isArray(value.include)) {
      const cleaned = value.include.filter(
        (id): id is string => typeof id === "string" && allowed.has(id)
      );
      await ObjectStore.set(key, [...new Set(cleaned)]);
    }
  }
}
