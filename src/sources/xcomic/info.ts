import { ContentRating, SourceInfo, SourceVariant } from "@suwatte/toolchain";
import { ALL_LANGUAGES, BASE_URL, LANGUAGE_OPTIONS } from "./constants";

const languages = LANGUAGE_OPTIONS.filter((option) => option.id !== "_t");

export const info: SourceInfo = {
  id: "all.ldez.xcomic",
  name: "xComic",
  version: 1.3,
  website: BASE_URL,
  languages: languages.map((option) => option.id),
  rating: ContentRating.MATURE,
  thumbnail: "xcomic.jxl",
};

export interface XComicArgs {
  language: string;
}

/** One all-languages source followed by a variant for each translated language. */
export const variants: SourceVariant[] = [
  {
    id: info.id,
    name: "xComic (All)",
    languages: info.languages,
    args: { language: ALL_LANGUAGES },
  },
  ...languages.map((language) => ({
    id: `${language.id}.ldez.xcomic`,
    name: `xComic (${language.title})`,
    languages: [language.id],
    args: { language: language.id },
  })),
];
