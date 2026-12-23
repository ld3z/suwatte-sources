import { HttpClient as Client } from "@suwatte/toolchain";
import { isCloudflareError } from "../../shared/cloudflare";
import { GRAPHQL_PATH } from "./constants";
import { GraphQLResponse } from "./types";

const MAX_ATTEMPTS = 3;
/** Cookie the site sets on page visits; chapter reads need it as a header. */
const ACCESS_COOKIE = "mhub_access";
const RATE_LIMIT_DELAY_MS = 1_500;

/** Waits if the runtime provides timers; otherwise resolves immediately. */
function wait(ms: number): Promise<void> {
  const setTimer = (globalThis as any).setTimeout;
  return typeof setTimer === "function"
    ? new Promise((resolve) => setTimer(resolve, ms))
    : Promise.resolve();
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The API answers chapter reads without an access token with a rate-limit error. */
function isRateLimited(error: unknown): boolean {
  return /rate limit/i.test(messageOf(error));
}

function isRetryable(error: unknown): boolean {
  // A Cloudflare challenge needs the reader to solve it in the verification
  // webview, so surface it at once and let the app open that page once,
  // instead of firing more challenged requests.
  if (isCloudflareError(error)) return false;
  return isRateLimited(error) || /HTTP 429|HTTP 5\d\d/i.test(messageOf(error));
}

/**
 * GraphQL client for MangaHub.
 *
 * The site protects chapter reads with an access token: the `mhub_access`
 * cookie it sets on any page visit must be echoed as `x-mhub-access`, or
 * `chapter` answers "API rate limit excessed". The token is fetched lazily and
 * refreshed when a request is rate-limited.
 */
export class MangaHubSession {
  private access?: Promise<string | undefined>;

  constructor(private readonly client: Client) {}

  query<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    return this.run<T>(query, variables, 0);
  }

  private async run<T>(
    query: string,
    variables: Record<string, unknown>,
    attempt: number
  ): Promise<T> {
    try {
      return await this.send<T>(query, variables);
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS - 1 || !isRetryable(error)) throw error;
      const rateLimited = isRateLimited(error);
      // A stale token is reported as a rate limit, so drop it to re-read it.
      if (rateLimited) this.access = undefined;
      await wait(rateLimited ? RATE_LIMIT_DELAY_MS * (attempt + 1) : 800 * (attempt + 1));
      return this.run<T>(query, variables, attempt + 1);
    }
  }

  private async send<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const access = await this.accessToken();
    const response = await this.client.post(
      GRAPHQL_PATH,
      { query, variables },
      access ? { headers: { "x-mhub-access": access } } : undefined
    );
    if (!response.ok) {
      throw new Error(`MangaHub request failed (HTTP ${response.status}).`);
    }
    const body = await response.json<GraphQLResponse<T>>();
    if (body.errors?.length) {
      const messages = body.errors.map((error) => error.message).join("; ");
      throw new Error(`MangaHub API error: ${messages}`);
    }
    if (!body.data) {
      throw new Error("MangaHub API returned no data.");
    }
    return body.data;
  }

  /** Reads the access cookie, retrying on the next call if this read fails. */
  private accessToken(): Promise<string | undefined> {
    this.access ??= this.loadAccessToken().catch((error: unknown) => {
      this.access = undefined;
      throw error;
    });
    return this.access;
  }

  private async loadAccessToken(): Promise<string | undefined> {
    // Ask like a browser navigation: the cookie is set on the HTML page, not
    // on the JSON API responses.
    const response = await this.client.get("/", {
      headers: { Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
    });
    const cookie = response.headers.get("set-cookie") ?? "";
    return cookie.match(/(?:^|[,\s])mhub_access=([^;,\s]+)/)?.[1];
  }
}
