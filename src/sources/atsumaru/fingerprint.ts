import { VERIFY_USER_AGENT } from "../../shared/cloudflare";

/**
 * Request identity for atsu.moe.
 *
 * The shipped Android app (`moe.atsu`) sends `AtsuAndroid/<version> (...)`
 * on its JSON API calls, but Cloudflare now rejects that UA with a hard 403
 * "Sorry, you have been blocked" page. That is not a solvable challenge, so
 * Suwatte's verification webview gets stuck showing the block page forever.
 * Browser UAs reach the exact same API endpoints, so we use the webview's own
 * User-Agent for every request. One UA for both API and image calls also
 * ensures any `cf_clearance` cookie solves once and applies everywhere.
 */

export const APP_USER_AGENT = VERIFY_USER_AGENT;
export const IMAGE_USER_AGENT = VERIFY_USER_AGENT;

export function appHeaders(): Record<string, string> {
  return { "User-Agent": APP_USER_AGENT };
}
