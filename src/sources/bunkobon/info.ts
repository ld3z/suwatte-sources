import { ContentRating, SourceInfo, SourceVariant } from "@suwatte/toolchain";
import { ALL_LANGUAGES, BASE_URL, LANGUAGES } from "./constants";
import { BunkobonCollection } from "./types";

export const info: SourceInfo = {
  id: "all.ldez.bunkobon",
  name: "Bunkobon",
  version: 1.0,
  website: BASE_URL,
  languages: LANGUAGES.map((l) => l.code),
  rating: ContentRating.MATURE,
  thumbnail: "bunkobon.jxl",
  // Download-first EPUB acquisitions (AcquisitionFormat.EPUB, added in toolchain 1.1.0)
  // require Suwatte 7.2.1+; older versions cannot read chapters without getChapterText.
  minSupportedAppVersion: "7.2.1",
};

export interface BunkobonArgs {
  /** Bunkobon collection scope (`en`, `jp`), or `"all"`. */
  language: BunkobonCollection;
}

/** One artifact per site language, plus one spanning all languages. */
export const variants: SourceVariant[] = [
  {
    id: info.id,
    name: "Bunkobon (All)",
    languages: info.languages,
    args: { language: ALL_LANGUAGES },
  },
  ...LANGUAGES.map((l) => ({
    id: `${l.code}.ldez.bunkobon`,
    name: `Bunkobon (${l.title})`,
    languages: [l.code],
    args: { language: l.name },
  })),
];
