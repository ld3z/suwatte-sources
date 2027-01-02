import {
  UIButton,
  UIForm,
  UIPicker,
  UIWebViewButton,
  UIText,
  UITextField,
  UIStepper,
  appSupports,
} from "@suwatte/toolchain";

import type { MangaUpdatesApi } from "./api";
import {
  BUILTIN_LIST_TYPES,
  FORM_ACCOUNT_INFO,
  FORM_CHAPTER,
  FORM_LOGOUT,
  FORM_PASSWORD,
  FORM_SCORE,
  FORM_STATUS,
  FORM_USERNAME,
  FORM_VOLUME,
  SITE_URL,
  STATUS_OPTIONS,
} from "./constants";
import { listTypeForStatus, statusForList } from "./parsers";
import type { MuList } from "./types";

export interface Credentials {
  username: string;
  password: string;
}

export interface TrackFormValues {
  status: string;
  chapter: number;
  volume: number;
  score: number | null;
}

function field(data: Record<string, unknown>, key: string): string {
  return typeof data[key] === "string" ? (data[key] as string).trim() : "";
}

/** Both fields blank signs out; one blank field is a validation error. */
export function readCredentials(data: Record<string, unknown>): Credentials | null {
  const username = field(data, FORM_USERNAME);
  const password = typeof data[FORM_PASSWORD] === "string"
    ? (data[FORM_PASSWORD] as string)
    : "";
  if (!username && !password.trim()) return null;
  if (!username || !password) {
    throw new Error("Enter both your MangaUpdates username and password.");
  }
  return { username, password };
}

export function isSettingsForm(data: Record<string, unknown>): boolean {
  return FORM_USERNAME in data || FORM_PASSWORD in data;
}

export function isTrackForm(data: Record<string, unknown>): boolean {
  return (
    FORM_STATUS in data ||
    FORM_CHAPTER in data ||
    FORM_VOLUME in data ||
    FORM_SCORE in data
  );
}

export async function buildSettingsForm(
  username?: string,
  signedIn = false
): Promise<UIForm> {
  const views: UIForm["sections"][number]["views"] = [
    UITextField({
      id: FORM_USERNAME,
      title: "Username",
      placeholder: "MangaUpdates username",
      currentValue: username ?? "",
      defaultValue: "",
    }),
    UITextField({
      id: FORM_PASSWORD,
      title: "Password",
      placeholder: "MangaUpdates password",
      isSecure: true,
      currentValue: "",
      defaultValue: "",
    }),
  ];

  if (signedIn && (await appSupports("formText"))) {
    views.push(
      UIText({
        id: FORM_ACCOUNT_INFO,
        title: "Signed in",
        text: username || "MangaUpdates account",
      })
    );
  }

  if (signedIn && (await appSupports("formButton"))) {
    views.push(
      UIButton({
        id: FORM_LOGOUT,
        title: "Log Out",
        role: "destructive",
        confirmation: "Sign out of MangaUpdates?",
      })
    );
  }

  views.push(
    UIWebViewButton({
      title: "Open MangaUpdates",
      url: { url: `${SITE_URL}/` },
    })
  );

  return {
    sections: [
      {
        header: "Account",
        footer:
          "Sign in with your MangaUpdates credentials to sync reading lists and chapter progress. Clear both fields and save to sign out. Credentials are replaced with a session token stored in the app's secure storage.",
        views,
      },
    ],
  };
}

/** Builds the tracker form for a canonical MangaUpdates series id. */
export async function buildTrackEntryForm(
  api: MangaUpdatesApi,
  seriesId: number
): Promise<UIForm> {
  const [lists, entry, rating] = await Promise.all([
    api.lists().catch(() => [] as MuList[]),
    api.getListSeries(seriesId).catch(() => null),
    api.getUserRating(seriesId).catch(() => null),
  ]);

  const currentList = lists.find((l) => l.list_id === entry?.list_id);
  const builtins = BUILTIN_LIST_TYPES.map((type) =>
    lists.find((l) => l.type === type)
  );
  const options = [
    { id: "none", title: "Not Tracked" },
    ...STATUS_OPTIONS.map((option, index) => ({
      id: option.id,
      title: builtins[index]?.title ?? option.title,
    })),
  ];

  const currentStatus = statusForList(currentList);
  const listType = currentStatus !== undefined
    ? listTypeForStatus(currentStatus)
    : "none";

  return {
    sections: [
      {
        header: "MangaUpdates",
        footer:
          "Chapters and volumes are absolute reading positions. MangaUpdates keeps one position per series and cannot store unread chapters.",
        views: [
          UIPicker({
            id: FORM_STATUS,
            title: "List",
            currentValue: listType ?? "none",
            defaultValue: "none",
            options,
          }),
          UIStepper({
            id: FORM_CHAPTER,
            title: "Chapter",
            currentValue: entry?.status?.chapter ?? 0,
            defaultValue: 0,
            lowerBound: 0,
            step: 1,
          }),
          UIStepper({
            id: FORM_VOLUME,
            title: "Volume",
            currentValue: entry?.status?.volume ?? 0,
            defaultValue: 0,
            lowerBound: 0,
            step: 1,
          }),
          UIStepper({
            id: FORM_SCORE,
            title: "Your Rating (0-10)",
            currentValue: rating?.rating ?? 0,
            defaultValue: 0,
            lowerBound: 0,
            upperBound: 10,
            step: 1,
          }),
        ],
      },
    ],
  };
}

function nonNegativeInt(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

export function readTrackForm(data: Record<string, unknown>): TrackFormValues {
  const rawStatus = field(data, FORM_STATUS);
  const status = rawStatus === "none" ? "" : rawStatus;
  const rawScore = Number(data[FORM_SCORE]);
  return {
    status,
    chapter: nonNegativeInt(data[FORM_CHAPTER]),
    volume: nonNegativeInt(data[FORM_VOLUME]),
    score:
      data[FORM_SCORE] !== undefined && Number.isFinite(rawScore) && rawScore >= 0
        ? Math.min(10, rawScore)
        : null,
  };
}
