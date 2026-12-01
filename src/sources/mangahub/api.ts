import { HttpClient as Client } from "@suwatte/toolchain";
import { GRAPHQL_PATH } from "./constants";
import { GraphQLResponse } from "./types";

const MAX_ATTEMPTS = 3;

/** Waits if the runtime provides timers; otherwise resolves immediately. */
function wait(ms: number): Promise<void> {
  const setTimer = (globalThis as any).setTimeout;
  return typeof setTimer === "function"
    ? new Promise((resolve) => setTimer(resolve, ms))
    : Promise.resolve();
}

function isRetryable(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name ?? "";
  const message = error instanceof Error ? error.message : "";
  return (
    name === "CloudflareError" ||
    /cloudflare|HTTP 403|HTTP 429|HTTP 5\d\d/i.test(message)
  );
}

async function send<T>(
  client: Client,
  query: string,
  variables: Record<string, unknown>
): Promise<T> {
  const response = await client.post(GRAPHQL_PATH, { query, variables });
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

/** Sends a parameterized GraphQL request, retrying transient site challenges. */
export async function graphql<T>(
  client: Client,
  query: string,
  variables: Record<string, unknown> = {}
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send<T>(client, query, variables);
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS - 1 || !isRetryable(error)) throw error;
      await wait(800 * (attempt + 1));
    }
  }
}
