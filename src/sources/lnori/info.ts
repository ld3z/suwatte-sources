import { ContentRating, SourceInfo } from "@suwatte/toolchain";
import { BASE_URL } from "./constants";

export const info: SourceInfo = {
  id: "en.ldez.lnori",
  name: "LNORI",
  version: 1.4,
  website: BASE_URL,
  languages: ["en"],
  rating: ContentRating.SUGGESTIVE,
  thumbnail: "lnori.jxl",
};
