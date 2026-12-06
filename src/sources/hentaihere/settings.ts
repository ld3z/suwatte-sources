import { UIForm, UIPicker, UISelect, UITextField } from "@suwatte/toolchain";

import {
  PREF_EXCLUDED_TYPES,
  PREF_HIDDEN_TAGS,
  PREF_HIDDEN_TAG_PRESETS,
  PREF_IMAGE_FORMAT,
  PREF_SHOW_TAGS,
  PREF_SHOW_TAG_PRESETS,
  PREF_TITLE_DISPLAY,
  COMMON_TAG_OPTIONS,
  IMAGE_FORMAT_OPTIONS,
  TITLE_DISPLAY_OPTIONS,
  TitleDisplay,
  TYPE_OPTIONS,
  normalizeType,
} from "./constants";

export interface Preferences {
  /** Lowercased tag terms excluded from feeds and searches. */
  hiddenTags: string[];
  customHiddenTags: string[];
  hiddenTagPresets: string[];
  /** Lowercased tag terms that must all match feeds and searches. */
  showTags: string[];
  customShowTags: string[];
  showTagPresets: string[];
  excludedTypes: string[];
  titleDisplay: TitleDisplay;
  imageFormat: "webp" | "avif";
}

export function normalizeHiddenTag(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^[-+]+/, "")
    .replace(/^tag:\s*/i, "")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^"|"$/g, "");
  return cleaned;
}

export function parseHiddenTags(value: string | null | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of (value ?? "").split(",")) {
    const tag = normalizeHiddenTag(part);
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      out.push(tag);
    }
  }
  return out;
}

function parseTitleDisplay(value: string | null | undefined): TitleDisplay {
  return value === "clean" ? "clean" : "full";
}

function combineTags(...lists: string[][]): string[] {
  return [...new Set(lists.flat().map(normalizeHiddenTag).filter(Boolean))];
}

function selectedTagPresets(raw: unknown): string[] {
  if (!raw || typeof raw !== "object") return [];
  const include = (raw as { include?: unknown }).include;
  if (!Array.isArray(include)) return [];
  const valid = new Set(COMMON_TAG_OPTIONS.map((option) => option.id));
  return include.filter((value): value is string =>
    typeof value === "string" && valid.has(value)
  );
}

export async function loadPreferences(): Promise<Preferences> {
  const [hiddenTags, showTags, hiddenTagPresets, showTagPresets, excludedTypes, titleDisplay, imageFormat] = await Promise.all([
    ObjectStore.string(PREF_HIDDEN_TAGS),
    ObjectStore.string(PREF_SHOW_TAGS),
    ObjectStore.stringArray(PREF_HIDDEN_TAG_PRESETS),
    ObjectStore.stringArray(PREF_SHOW_TAG_PRESETS),
    ObjectStore.stringArray(PREF_EXCLUDED_TYPES),
    ObjectStore.string(PREF_TITLE_DISPLAY),
    ObjectStore.string(PREF_IMAGE_FORMAT),
  ]);
  const customHiddenTags = parseHiddenTags(hiddenTags);
  const customShowTags = parseHiddenTags(showTags);
  const selectedHiddenTags = (hiddenTagPresets ?? []).filter((tag) =>
    COMMON_TAG_OPTIONS.some((option) => option.id === tag)
  );
  const selectedShowTags = (showTagPresets ?? []).filter((tag) =>
    COMMON_TAG_OPTIONS.some((option) => option.id === tag)
  );
  return {
    hiddenTags: combineTags(customHiddenTags, selectedHiddenTags),
    customHiddenTags,
    hiddenTagPresets: selectedHiddenTags,
    showTags: combineTags(customShowTags, selectedShowTags),
    customShowTags,
    showTagPresets: selectedShowTags,
    excludedTypes: (excludedTypes ?? [])
      .map(normalizeType)
      .filter((t): t is string => !!t),
    titleDisplay: parseTitleDisplay(titleDisplay),
    imageFormat: imageFormat === "avif" ? "avif" : "webp",
  };
}

export function buildSettingsForm(prefs: Preferences): UIForm {
  return {
    sections: [
      {
        header: "Content",
        footer:
          "Include Tags requires every selected tag. Exclude Tags removes any matching tag. Add more tags with the text fields; custom entries can use namespaces such as category:adult, parody:touhou or artist:name.",
        views: [
          UISelect({
            id: PREF_HIDDEN_TAG_PRESETS,
            title: "Exclude Tags",
            options: COMMON_TAG_OPTIONS,
            exclude: false,
            defaultValue: { include: [], exclude: [] },
            currentValue: { include: prefs.hiddenTagPresets, exclude: [] },
          }),
          UITextField({
            id: PREF_HIDDEN_TAGS,
            title: "Additional Exclude Tags",
            placeholder: "Comma-separated, e.g. guro, category:scat",
            defaultValue: "",
            currentValue: prefs.customHiddenTags.join(", "),
          }),
          UISelect({
            id: PREF_SHOW_TAG_PRESETS,
            title: "Include Tags",
            options: COMMON_TAG_OPTIONS,
            exclude: false,
            defaultValue: { include: [], exclude: [] },
            currentValue: { include: prefs.showTagPresets, exclude: [] },
          }),
          UITextField({
            id: PREF_SHOW_TAGS,
            title: "Additional Include Tags",
            placeholder: "Comma-separated, e.g. full color, parody:touhou",
            defaultValue: "",
            currentValue: prefs.customShowTags.join(", "),
          }),
          UISelect({
            id: PREF_EXCLUDED_TYPES,
            title: "Excluded Types",
            options: TYPE_OPTIONS,
            exclude: false,
            defaultValue: { include: [], exclude: [] },
            currentValue: {
              include: prefs.excludedTypes,
              exclude: [],
            },
          }),
          UIPicker({
            id: PREF_TITLE_DISPLAY,
            title: "Title Display",
            options: TITLE_DISPLAY_OPTIONS,
            defaultValue: "full",
            currentValue: prefs.titleDisplay,
          }),
        ],
      },
      {
        header: "Reader",
        footer:
          "AVIF pages can use less data. HentaiHere supplies WebP fallback pages when AVIF is unavailable.",
        views: [
          UIPicker({
            id: PREF_IMAGE_FORMAT,
            title: "Image Format",
            options: IMAGE_FORMAT_OPTIONS,
            defaultValue: "webp",
            currentValue: prefs.imageFormat,
          }),
        ],
      },
    ],
  };
}

export async function savePreferences(
  data: Record<string, unknown>
): Promise<void> {
  if (typeof data[PREF_HIDDEN_TAGS] === "string") {
    await ObjectStore.set(PREF_HIDDEN_TAGS, data[PREF_HIDDEN_TAGS]);
  }
  if (typeof data[PREF_SHOW_TAGS] === "string") {
    await ObjectStore.set(PREF_SHOW_TAGS, data[PREF_SHOW_TAGS]);
  }
  if (PREF_HIDDEN_TAG_PRESETS in data) {
    await ObjectStore.set(
      PREF_HIDDEN_TAG_PRESETS,
      selectedTagPresets(data[PREF_HIDDEN_TAG_PRESETS])
    );
  }
  if (PREF_SHOW_TAG_PRESETS in data) {
    await ObjectStore.set(
      PREF_SHOW_TAG_PRESETS,
      selectedTagPresets(data[PREF_SHOW_TAG_PRESETS])
    );
  }
  const excluded = data[PREF_EXCLUDED_TYPES] as
    | { include?: string[] }
    | undefined;
  if (excluded && Array.isArray(excluded.include)) {
    await ObjectStore.set(
      PREF_EXCLUDED_TYPES,
      excluded.include.map(normalizeType).filter((t): t is string => !!t)
    );
  }
  const titleDisplay = data[PREF_TITLE_DISPLAY];
  if (titleDisplay === "full" || titleDisplay === "clean") {
    await ObjectStore.set(PREF_TITLE_DISPLAY, titleDisplay);
  }
  const imageFormat = data[PREF_IMAGE_FORMAT];
  if (imageFormat === "webp" || imageFormat === "avif") {
    await ObjectStore.set(PREF_IMAGE_FORMAT, imageFormat);
  }
}
