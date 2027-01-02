import { SourceError } from "@suwatte/toolchain";
import type { HttpClient } from "@suwatte/toolchain";

import {
  FIVE_SECOND_DELAY_MS,
  LIST_PAGE_SIZE,
  REQUEST_TIMEOUT_MS,
} from "./constants";
import type {
  ApiResponseV1,
  ListsSearchResponse,
  ListsSeriesModel,
  ListsSeriesModelUpdate,
  MuList,
  SearchBody,
  SeriesRating,
  SeriesSearchResponse,
  SeriesSummary,
  UserProfile,
} from "./types";

const AUTH_MESSAGE =
  "Sign in to your MangaUpdates account in Source Settings to sync progress.";

/** Wait when the runtime provides timers; otherwise resolve immediately. */
function wait(ms: number): Promise<void> {
  const setTimer = (globalThis as any).setTimeout;
  return typeof setTimer === "function"
    ? new Promise((resolve) => setTimer(resolve, ms))
    : Promise.resolve();
}

function statusOf(error: unknown): number | undefined {
  const response = (error as any)?.response;
  return typeof response?.status === "number" ? response.status : undefined;
}

function retryAfterOf(error: unknown): number | undefined {
  const header = (error as any)?.response?.headers?.get?.("retry-after");
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

/**
 * Client for the MangaUpdates v1 JSON API.
 *
 * Public catalog endpoints need no credentials. List reads and writes use the
 * `session_token` from PUT /account/login as `Authorization: Bearer <token>`.
 * The API enforces a five second delay between updates to the same list item,
 * answering 412 when a write arrives too soon.
 */
export class MangaUpdatesApi {
  constructor(
    private readonly client: HttpClient,
    private readonly getToken: () => Promise<string | null>,
    private readonly onInvalidToken?: () => Promise<void>
  ) {}

  // ============================== Authentication ==============================

  async login(username: string, password: string): Promise<string> {
    let response;
    try {
      response = await this.client.put(
        "/account/login",
        { username, password },
        { timeout: REQUEST_TIMEOUT_MS }
      );
    } catch (error) {
      if (statusOf(error) === 401) {
        throw new Error("Invalid MangaUpdates username or password.");
      }
      throw error;
    }

    const body = (await response.json()) as ApiResponseV1;
    const token = body.context?.session_token ?? body.context?.token;
    if (
      typeof body.status === "string" &&
      body.status.toLowerCase() !== "success" &&
      body.status.toLowerCase() !== "ok"
    ) {
      throw new Error(body.reason || "MangaUpdates sign-in failed.");
    }
    if (typeof token !== "string" || !token) {
      throw new Error(body.reason || "MangaUpdates did not return a session token.");
    }
    return token;
  }

  async profile(): Promise<UserProfile> {
    return this.get<UserProfile>("/account/profile");
  }

  // ================================= Lists ==================================

  async lists(): Promise<MuList[]> {
    const data = await this.get<MuList[]>("/lists");
    return Array.isArray(data) ? data : [];
  }

  async searchList(
    listId: number,
    page: number,
    perpage = LIST_PAGE_SIZE
  ): Promise<ListsSearchResponse> {
    return this.post<ListsSearchResponse>(`/lists/${listId}/search`, {
      page,
      perpage,
    });
  }

  /** Returns null when the series is not on any of the account's lists. */
  async getListSeries(seriesId: number): Promise<ListsSeriesModel | null> {
    try {
      return await this.get<ListsSeriesModel>(`/lists/series/${seriesId}`);
    } catch (error) {
      if (statusOf(error) === 404) return null;
      throw error;
    }
  }

  async addListSeries(entries: ListsSeriesModelUpdate[]): Promise<void> {
    await this.post("/lists/series", entries);
  }

  /** Moving to another `list_id` replaces the existing list membership. */
  async updateListSeries(entries: ListsSeriesModelUpdate[]): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await this.post<ApiResponseV1>(
          "/lists/series/update",
          entries
        );
        const updates = response.context?.updates;
        if (Array.isArray(updates) && updates.length === 0) {
          throw new Error("MangaUpdates did not save the list change.");
        }
        return;
      } catch (error) {
        if (statusOf(error) !== 412 || attempt >= 1) throw error;
        await wait(retryAfterOf(error) !== undefined
          ? Math.max(1, retryAfterOf(error)!) * 1000
          : FIVE_SECOND_DELAY_MS);
      }
    }
  }

  async deleteListSeries(seriesIds: number[]): Promise<void> {
    await this.post("/lists/series/delete", seriesIds);
  }

  // ================================ Series ==================================

  /** Public catalog search; no account required. */
  async searchSeries(body: SearchBody): Promise<SeriesSearchResponse> {
    return this.post<SeriesSearchResponse>("/series/search", body, false);
  }

  /** Public series details. */
  async getSeries(seriesId: number): Promise<SeriesSummary> {
    return this.get<SeriesSummary>(`/series/${seriesId}`, false);
  }

  async getUserRating(seriesId: number): Promise<SeriesRating | null> {
    try {
      return await this.get<SeriesRating>(`/series/${seriesId}/rating`);
    } catch (error) {
      if (statusOf(error) === 404) return null;
      throw error;
    }
  }

  async setUserRating(seriesId: number, rating: number): Promise<void> {
    await this.put(`/series/${seriesId}/rating`, { rating });
  }

  async deleteUserRating(seriesId: number): Promise<void> {
    await this.delete(`/series/${seriesId}/rating`);
  }

  // ================================ Helpers =================================

  private async authHeaders(): Promise<Record<string, string>> {
    const token = await this.getToken();
    if (!token) throw new SourceError("authRequired", AUTH_MESSAGE);
    return { Authorization: `Bearer ${token}` };
  }

  private async get<T>(path: string, auth = true): Promise<T> {
    return this.request<T>("GET", path, undefined, auth);
  }

  private async post<T>(path: string, body: unknown, auth = true): Promise<T> {
    return this.request<T>("POST", path, body, auth);
  }

  private async put<T>(path: string, body: unknown, auth = true): Promise<T> {
    return this.request<T>("PUT", path, body, auth);
  }

  private async delete<T>(path: string, auth = true): Promise<T> {
    return this.request<T>("DELETE", path, undefined, auth);
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    auth = true
  ): Promise<T> {
    const headers = auth ? await this.authHeaders() : {};
    try {
      const response = await this.client.request({
        url: path,
        method,
        body: body as any,
        headers,
        timeout: REQUEST_TIMEOUT_MS,
      });
      const text = await response.text();
      if (!text) return undefined as T;
      const payload = JSON.parse(text);
      if (payload && payload.status === "exception") {
        throw new Error(payload.reason || "MangaUpdates API error.");
      }
      return payload as T;
    } catch (error) {
      throw await this.translateError(error);
    }
  }

  private async translateError(error: unknown): Promise<unknown> {
    if (error instanceof SourceError) return error;
    const status = statusOf(error);
    if (status === 401) {
      await this.onInvalidToken?.();
      return new SourceError("authRequired", AUTH_MESSAGE);
    }
    if (status === 429) {
      return new SourceError("rateLimited", undefined, {
        retryAfter: retryAfterOf(error),
      });
    }
    if (status === 503) {
      return new SourceError("unavailable", "MangaUpdates is busy. Try again later.", {
        retryAfter: retryAfterOf(error),
      });
    }
    return error;
  }
}
