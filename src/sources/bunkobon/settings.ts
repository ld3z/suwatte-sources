import { UIForm, UIPicker } from "@suwatte/toolchain";

import {
  ALL_LANGUAGES,
  COLLECTION_OPTIONS,
  DEFAULT_COLLECTION,
  ENGLISH_COLLECTION_OPTIONS,
  PREF_COLLECTION,
} from "./constants";
import { BunkobonCollection } from "./types";
import { normalizeCollection } from "./utils";

export interface Preferences {
  collection: BunkobonCollection;
}

/** Clamps a collection value to what the active language variant permits. */
export function clampCollectionForVariant(
  value: unknown,
  variantLanguage: BunkobonCollection
): BunkobonCollection {
  if (variantLanguage === "jp") return "jp";
  if (variantLanguage === "en") {
    return value === "ut" ? "ut" : "en";
  }
  return normalizeCollection(value ?? DEFAULT_COLLECTION);
}

export async function loadPreferences(
  variantLanguage: BunkobonCollection
): Promise<Preferences> {
  if (variantLanguage === "jp") {
    return { collection: "jp" };
  }
  const stored = await ObjectStore.string(PREF_COLLECTION);
  return {
    collection: clampCollectionForVariant(stored, variantLanguage),
  };
}

export function buildSettingsForm(
  prefs: Preferences,
  variantLanguage: BunkobonCollection
): UIForm | null {
  if (variantLanguage === "jp") {
    return null;
  }

  const isAll = variantLanguage === ALL_LANGUAGES;
  return {
    sections: [
      {
        header: "Catalog Preferences",
        footer: isAll
          ? "Chooses which Bunkobon collection to show on home feeds and in search by default. The Collection search filter overrides this for a single search."
          : "Chooses whether to browse Official English or Unofficial Translations by default. The Edition search filter overrides this for a single search.",
        views: [
          UIPicker({
            id: PREF_COLLECTION,
            title: isAll ? "Default Collection" : "Default Edition",
            options: isAll ? COLLECTION_OPTIONS : ENGLISH_COLLECTION_OPTIONS,
            defaultValue: isAll ? DEFAULT_COLLECTION : "en",
            currentValue: prefs.collection,
          }),
        ],
      },
    ],
  };
}

export async function savePreferences(
  data: Record<string, unknown>,
  variantLanguage: BunkobonCollection
): Promise<void> {
  if (variantLanguage === "jp") return;
  if (typeof data[PREF_COLLECTION] === "string") {
    await ObjectStore.set(
      PREF_COLLECTION,
      clampCollectionForVariant(data[PREF_COLLECTION], variantLanguage)
    );
  }
}
