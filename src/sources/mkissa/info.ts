import { ContentRating, SourceInfo } from "@suwatte/toolchain";
import { BASE_URL } from "./constants";

export const info: SourceInfo = {
  id: "en.ldez.mkissa",
  name: "MKissa",
  version: 1.4,
  website: `${BASE_URL}/manga`,
  languages: ["en"],
  rating: ContentRating.MATURE,
  thumbnail: "mkissa.jxl",
};
