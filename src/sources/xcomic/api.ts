import { HttpClient as Client } from "@suwatte/toolchain";

import { GraphQLResponse } from "./types";

export async function query<T>(
  client: Client,
  document: string,
  variables: Record<string, unknown>,
  acceptLanguage: string
): Promise<T> {
  const response = await client.post(
    "/query/",
    { query: document, variables },
    { headers: { "Accept-Language": acceptLanguage || "en" } }
  );
  if (!response.ok) {
    throw new Error(`xComic rejected the request (HTTP ${response.status}).`);
  }

  const body = await response.json<GraphQLResponse<T>>();
  if (body.errors?.length) {
    throw new Error(body.errors.map((error) => error.message).join("\n"));
  }
  if (!body.data) {
    throw new Error("xComic returned no data.");
  }
  return body.data;
}
