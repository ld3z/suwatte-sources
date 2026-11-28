import { BASE_URL } from "./constants";

/**
 * Header sets that mimic a real, up-to-date browser instead of an HTTP client.
 *
 * Each profile keeps its UA and client hints in sync (same engine, version and
 * platform), and a profile is picked once per source instance. That way the
 * requests still look like one consistent browser for the whole session, while
 * different installs don't all share the exact same header fingerprint.
 */
type BrowserProfile = {
  userAgent: string;
  clientHints: Record<string, string>;
};

// Current stable Chrome/Edge major version, used in both the UA and hints.
const CHROME_VERSION = "159";

function chromiumHints(brand: string, platform: string): Record<string, string> {
  return {
    "Sec-CH-UA": `"Not)A;Brand";v="8", "Chromium";v="${CHROME_VERSION}", "${brand}";v="${CHROME_VERSION}"`,
    "Sec-CH-UA-Mobile": "?0",
    "Sec-CH-UA-Platform": `"${platform}"`,
  };
}

const PROFILES: BrowserProfile[] = [
  {
    userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_VERSION}.0.0.0 Safari/537.36`,
    clientHints: chromiumHints("Google Chrome", "Windows"),
  },
  {
    userAgent: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_VERSION}.0.0.0 Safari/537.36`,
    clientHints: chromiumHints("Google Chrome", "macOS"),
  },
  {
    userAgent: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_VERSION}.0.0.0 Safari/537.36`,
    clientHints: chromiumHints("Google Chrome", "Linux"),
  },
  {
    userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_VERSION}.0.0.0 Safari/537.36 Edg/${CHROME_VERSION}.0.0.0`,
    clientHints: chromiumHints("Microsoft Edge", "Windows"),
  },
];

/** The primary UA, exported for callers that only need the browser identity. */
export const USER_AGENT = PROFILES[0].userAgent;

/**
 * Headers for API requests. `Content-Type` is intentionally absent (browsers
 * don't send it on GETs), and the fetch-style Sec-Fetch values, referer and
 * client hints match what the site's own front-end sends.
 */
export function browserHeaders(referer = `${BASE_URL}/`): Record<string, string> {
  const profile = PROFILES[Math.floor(Math.random() * PROFILES.length)];
  return {
    "User-Agent": profile.userAgent,
    Accept: "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    Referer: referer,
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin",
    Priority: "u=1, i",
    ...profile.clientHints,
  };
}
