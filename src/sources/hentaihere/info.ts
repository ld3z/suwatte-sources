import { ContentRating, SourceInfo } from "@suwatte/toolchain";
import { HOME_URL } from "./constants";

export const info: SourceInfo = {
  id: "en.ldez.hentaihere",
  name: "HentaiHere",
  version: 1.0,
  website: HOME_URL,
  languages: ["en"],
  rating: ContentRating.MATURE,
  thumbnail: "hentaihere.jxl",
};
