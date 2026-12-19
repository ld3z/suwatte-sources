import { UIForm, UIToggle } from "@suwatte/toolchain";

import { PREF_SHOW_ILLUSTRATIONS } from "./constants";

export async function loadShowIllustrations(): Promise<boolean> {
  return (await ObjectStore.boolean(PREF_SHOW_ILLUSTRATIONS)) ?? true;
}

export async function buildSettingsForm(): Promise<UIForm> {
  return {
    sections: [
      {
        header: "Reader",
        footer:
          "Includes color inserts and illustrations in volumes. Turn this off for text-only reading or if LNORI's image server (img.lnori.com) is unreachable.",
        views: [
          UIToggle({
            id: PREF_SHOW_ILLUSTRATIONS,
            title: "Show Illustrations",
            defaultValue: true,
            currentValue: await loadShowIllustrations(),
          }),
        ],
      },
    ],
  };
}

export async function savePreferences(data: Record<string, unknown>): Promise<void> {
  if (typeof data[PREF_SHOW_ILLUSTRATIONS] === "boolean") {
    await ObjectStore.set(PREF_SHOW_ILLUSTRATIONS, data[PREF_SHOW_ILLUSTRATIONS]);
  }
}
