import { BASE_URL } from "./constants";
import { BunkobonCollection, BunkobonLang } from "./types";

const VALID_LANGS = new Set<string>(["en", "ut", "jp"]);
const VALID_COLLECTIONS = new Set<string>(["all", "en", "ut", "jp"]);

export function isBunkobonLang(value: unknown): value is BunkobonLang {
  return typeof value === "string" && VALID_LANGS.has(value);
}

export function normalizeCollection(value: unknown): BunkobonCollection {
  return typeof value === "string" && VALID_COLLECTIONS.has(value)
    ? (value as BunkobonCollection)
    : "all";
}

export function encodeContentId(lang: BunkobonLang, seriesId: number): string {
  return `${lang}:${seriesId}`;
}

export function decodeContentId(
  contentId: string
): { lang: BunkobonLang; id: number } | null {
  const prefixed = contentId.trim().match(/^(en|ut|jp):(\d+)$/i);
  if (prefixed) {
    return {
      lang: prefixed[1].toLowerCase() as BunkobonLang,
      id: Number(prefixed[2]),
    };
  }

  const numeric = contentId.trim().match(/^(\d+)$/);
  if (numeric) {
    return { lang: "en", id: Number(numeric[1]) };
  }

  return null;
}

export function seriesCoverUrl(seriesId: number): string {
  return `${BASE_URL}/data/official/covers/${seriesId}.webp`;
}

export function bookCoverUrl(bookId: number): string {
  return `${BASE_URL}/data/official/books/covers/${bookId}.webp`;
}

export function seriesWebUrl(seriesId: number, lang: BunkobonLang): string {
  return `${BASE_URL}/series/${seriesId}/${lang}`;
}

export function bookWebUrl(bookId: number, lang: BunkobonLang): string {
  return `${BASE_URL}/book/${bookId}/${lang}`;
}

export function epubDownloadUrl(bookId: number, lang: BunkobonLang): string {
  return `${BASE_URL}/api/reader-epub?id=${bookId}&lang=${lang}&download=1`;
}

export function langToIso(lang: BunkobonLang): string {
  return lang === "jp" ? "ja" : "en";
}

export function collectionLabel(lang: BunkobonLang): string {
  switch (lang) {
    case "en":
      return "Official EN";
    case "ut":
      return "Unofficial TL";
    case "jp":
      return "Japanese";
  }
}

/** Parses RanobeDB compact dates (YYYYMMDD), ignoring sentinel/invalid values. */
export function parseCompactDate(value?: number | null): Date | undefined {
  if (typeof value !== "number" || !Number.isInteger(value)) return undefined;
  if (value < 19000101 || value > 21001231) return undefined;

  const year = Math.floor(value / 10000);
  const month = Math.floor((value % 10000) / 100);
  const day = value % 100;
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;

  const date = new Date(Date.UTC(year, month - 1, day));
  return isNaN(date.getTime()) ? undefined : date;
}

export function buildQueryString(
  entries: [string, string | number | undefined | null][]
): string {
  return entries
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`
    )
    .join("&");
}

export function selectedIds(value: unknown): string[] {
  return (value as { include?: string[] } | undefined)?.include ?? [];
}

export function nonEmpty<T>(values: T[]): T[] | undefined {
  return values.length > 0 ? values : undefined;
}

const UPPERCASE_WORDS = new Set(["ai", "bd", "bl", "gl", "op", "pov", "rpg", "sf", "vr"]);

export function formatFacetLabel(raw: string): string {
  return raw
    .split(" ")
    .map((word) => {
      if (word.includes("-")) {
        return word
          .split("-")
          .map((part) => capitalizeWord(part))
          .join("-");
      }
      return capitalizeWord(word);
    })
    .join(" ");
}

function capitalizeWord(word: string): string {
  if (!word) return word;
  const lower = word.toLowerCase();
  if (UPPERCASE_WORDS.has(lower)) return lower.toUpperCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/** Produces a safe EPUB filename for a volume title. */
export function sanitizeEpubFileName(title: string, fallbackId: number): string {
  const cleaned = title
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.+$/, "")
    .slice(0, 140)
    .trim();
  const base = cleaned || `bunkobon-${fallbackId}`;
  return base.toLowerCase().endsWith(".epub") ? base : `${base}.epub`;
}
