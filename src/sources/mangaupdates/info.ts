import { ContentRating, SourceInfo } from "@suwatte/toolchain";

import { SITE_URL } from "./constants";

export const info: SourceInfo = {
  id: "ldez.mangaupdates",
  name: "MangaUpdates",
  version: 1.0,
  website: SITE_URL,
  languages: ["en"],
  rating: ContentRating.SUGGESTIVE,
  thumbnail: "mangaupdates.jxl",
};
