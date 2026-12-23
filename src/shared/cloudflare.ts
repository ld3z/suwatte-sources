/**
 * Shared helpers for sources that sit behind Cloudflare.
 *
 * When a response is a challenge, Suwatte's HttpClient raises
 * `CloudflareError` with the client's `cloudflareResolutionURL`, and the app
 * solves it in an in-app webview whose cookies are shared with HttpClient.
 * `cf_clearance` is bound to the User-Agent, so sources must send the
 * webview's UA for a solve to apply to their own requests.
 */
import type { HttpClientConfig } from "@suwatte/toolchain";

/** User-Agent matching Suwatte's in-app verification webview. */
export const VERIFY_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

/** True when HttpClient raised a Cloudflare challenge for a response. */
export function isCloudflareError(error: unknown): boolean {
  return (
    (typeof CloudflareError !== "undefined" && error instanceof CloudflareError) ||
    (error as { name?: string } | null)?.name === "CloudflareError" ||
    (error instanceof Error && /cloudflare/i.test(error.message))
  );
}

/**
 * Rethrows Cloudflare challenges untouched so the app can open its
 * verification webview, and returns quietly for every other error so the
 * caller can keep handling it.
 */
export function rethrowCloudflare(error: unknown): void {
  if (isCloudflareError(error)) throw error;
}

/**
 * HttpClient config for a Cloudflare-protected origin: points the app's
 * verification webview at the site and sends the webview's User-Agent, so one
 * solve clears every request. The webview UA always wins over `headers`.
 */
export function cloudflareClientConfig(
  homeUrl: string,
  config: HttpClientConfig = {}
): HttpClientConfig {
  return {
    ...config,
    cloudflareResolutionURL: homeUrl,
    headers: {
      ...config.headers,
      "User-Agent": VERIFY_USER_AGENT,
    },
  };
}
