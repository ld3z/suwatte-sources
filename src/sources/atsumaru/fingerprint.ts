/**
 * Request identities used by the shipped Android app (`moe.atsu` 1.0.64).
 *
 * The app deliberately uses two different user agents:
 * - JSON API calls get `AtsuAndroid/<app version> (<device>; Android <release>)`.
 *   An OkHttp interceptor sets it on every request made with the AtsuApi client.
 * - Chapter/cover image bytes are fetched by Tachiyomi's HTTP page loader with
 *   the configurable "default user agent", whose shipped value is a real
 *   Chrome-for-Android browser UA. In Suwatte we route image requests through
 *   the source HttpClient (see getConfiguration().useClientForImageRequests) so
 *   they use the same network path as the API instead of the generic loader.
 *
 * The app builds its API UA from the actual device, so we pick one per source
 * instance from a set of real devices: consistent for a session, different per
 * install.
 */

const APP_VERSION = "1.0.64";

type DeviceProfile = {
  manufacturer: string;
  model: string;
  release: string;
};

const DEVICES: DeviceProfile[] = [
  { manufacturer: "Google", model: "Pixel 9", release: "16" },
  { manufacturer: "samsung", model: "SM-S931B", release: "16" },
  { manufacturer: "OnePlus", model: "CPH2653", release: "15" },
  { manufacturer: "motorola", model: "moto g84 5G", release: "14" },
];

const device = DEVICES[Math.floor(Math.random() * DEVICES.length)];

/** The UA the app appends to its API requests. */
export const APP_USER_AGENT =
  `AtsuAndroid/${APP_VERSION} (${device.manufacturer} ${device.model}; Android ${device.release})`;

/** The app's default UA for image requests (Chrome for Android). */
export const IMAGE_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36";

/**
 * Headers for JSON API requests. The app's AtsuApi GETs set only the User-Agent
 * explicitly; everything else is added by OkHttp itself, so we don't advertise
 * browser-only client hints on these calls.
 */
export function appHeaders(): Record<string, string> {
  return { "User-Agent": APP_USER_AGENT };
}
