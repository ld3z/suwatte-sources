import { Chapter } from "@suwatte/toolchain";

/**
 * Normalizes a chapter list: drops entries without an id and duplicate ids,
 * orders newest first (unknown numbers last, newest date first on ties) and
 * reassigns sequential indices.
 */
export function normalizeChapters(chapters: Chapter[]): Chapter[] {
  const seen = new Set<string>();
  const unique = chapters.filter((chapter) => {
    if (!chapter.id || seen.has(chapter.id)) return false;
    seen.add(chapter.id);
    return true;
  });

  unique.sort((a, b) => {
    const aNumber = a.number < 0 ? Number.NEGATIVE_INFINITY : a.number;
    const bNumber = b.number < 0 ? Number.NEGATIVE_INFINITY : b.number;
    if (bNumber !== aNumber) return bNumber - aNumber;
    return (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0);
  });

  unique.forEach((chapter, index) => {
    chapter.index = index;
  });
  return unique;
}
