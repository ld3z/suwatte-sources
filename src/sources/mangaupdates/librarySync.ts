import { SourceError } from "@suwatte/toolchain";
import type {
  LibrarySyncEntry,
  LibrarySyncFieldOutcome,
  LibrarySyncLookupResult,
  LibrarySyncPullRequest,
  LibrarySyncPullResult,
  LibrarySyncPushOutcome,
  LibrarySyncPushRequest,
  LibrarySyncPushResult,
  LibrarySyncStatusObservation,
} from "@suwatte/toolchain";

import type { MangaUpdatesApi } from "./api";
import { MAX_IDS_PER_PULL, MAX_LIST_PAGES, LIST_PAGE_SIZE } from "./constants";
import {
  listSeriesToItem,
  listTypeForStatus,
  seriesIdOf,
  statusEvidence,
  statusForList,
  toItem,
} from "./parsers";
import type { ListsSeriesModel, MuList, SeriesSummary } from "./types";

export const LIBRARY_SYNC_CAPABILITIES = {
  pullScopes: ["account", "library", "ids"] as const,
  /** MangaUpdates list entries cannot be created privately, so no create writes. */
  writes: ["status", "progress"] as const,
  maxIDsPerPull: MAX_IDS_PER_PULL,
};

function isUnavailable(error: unknown): boolean {
  return (
    error instanceof SourceError &&
    (error.kind === "rateLimited" || error.kind === "unavailable")
  );
}

function observationOf(list?: MuList): LibrarySyncStatusObservation | undefined {
  const value = statusForList(list);
  const evidence = statusEvidence(list?.list_id);
  if (value === undefined && !list?.title && !evidence) return undefined;
  return {
    ...(value !== undefined ? { value } : {}),
    ...(list?.title ? { label: list.title } : {}),
    ...(evidence ? { evidence } : {}),
  };
}

export class MangaUpdatesLibrarySync {
  constructor(
    private readonly api: MangaUpdatesApi,
    private readonly identity: () => Promise<string>
  ) {}

  async pull(request: LibrarySyncPullRequest): Promise<LibrarySyncPullResult> {
    const libraryIdentity = await this.identity();
    switch (request.scope) {
      case "account":
        return { scope: "account", libraryIdentity };
      case "library":
        return {
          scope: "library",
          libraryIdentity,
          ...(await this.pullLibrary()),
        };
      case "ids":
        return {
          scope: "ids",
          libraryIdentity,
          results: await this.pullIds(request.ids),
        };
    }
  }

  async push(request: LibrarySyncPushRequest): Promise<LibrarySyncPushResult> {
    if ((await this.identity()) !== request.expectedLibraryIdentity) {
      return {
        outcomes: request.changes.map((change) => ({
          kind: change.kind,
          canonicalID: change.canonicalID,
          result: "unconfirmed",
        })),
      };
    }

    const lists = await this.api.lists().catch(() => [] as MuList[]);
    const outcomes: LibrarySyncPushOutcome[] = [];

    for (const change of request.changes) {
      if (change.kind === "create") {
        outcomes.push({
          kind: "create",
          canonicalID: change.canonicalID,
          result: "unsupported",
        });
        continue;
      }

      const id = seriesIdOf(change.canonicalID);
      if (id === null) {
        outcomes.push({
          kind: "update",
          canonicalID: change.canonicalID,
          result: "unconfirmed",
        });
        continue;
      }

      try {
        outcomes.push(await this.applyUpdate(change, id, lists));
      } catch (error) {
        if (error instanceof SourceError && error.kind === "authRequired") throw error;
        outcomes.push({
          kind: "update",
          canonicalID: change.canonicalID,
          result: "unconfirmed",
        });
      }
    }

    return { outcomes };
  }

  /** Reads one series' membership; used by both progress sync and tracker forms. */
  async entryOf(
    id: number
  ): Promise<{ record: ListsSeriesModel; entry: LibrarySyncEntry } | null> {
    const record = await this.api.getListSeries(id);
    if (!record) return null;
    const list: MuList | undefined = record.list_type
      ? { list_id: record.list_id ?? 0, title: record.list_type, type: record.list_type }
      : (await this.api.lists().catch(() => [] as MuList[]))
          .find((l) => l.list_id === record.list_id);
    return { record, entry: this.toEntry(record, undefined, list) };
  }

  // ================================ Pull ====================================

  private async pullLibrary(): Promise<{
    complete: boolean;
    entries: LibrarySyncEntry[];
  }> {
    const lists = await this.api.lists();
    const byId = new Map(lists.map((list) => [list.list_id, list]));
    const collected = new Map<string, { entry: LibrarySyncEntry; standard: boolean }>();
    let complete = true;

    for (const list of lists) {
      let finished = false;
      for (let page = 1; page <= MAX_LIST_PAGES; page++) {
        let response;
        try {
          response = await this.api.searchList(list.list_id, page);
        } catch {
          complete = false;
          break;
        }
        const rows = response.results ?? [];
        const perPage = response.per_page ?? LIST_PAGE_SIZE;
        const total = response.total_hits ?? 0;

        for (const row of rows) {
          const id = row.record.series.id;
          if (!Number.isSafeInteger(id) || id <= 0) continue;
          const key = String(id);
          const entry = this.toEntry(row.record, row.metadata?.series, list);
          const isStandard = !list.custom && statusForList(list) !== undefined;
          const existing = collected.get(key);
          if (!existing || (isStandard && !existing.standard)) {
            collected.set(key, { entry, standard: isStandard });
          }
        }

        if (rows.length === 0 || rows.length < perPage || page * perPage >= total) {
          finished = true;
          break;
        }
      }
      if (!finished) complete = false;
    }

    return {
      complete,
      entries: [...collected.values()].map((row) => row.entry),
    };
  }

  private async pullIds(
    ids: readonly string[]
  ): Promise<Extract<LibrarySyncPullResult, { scope: "ids" }>["results"]> {
    const lists = await this.api.lists().catch(() => [] as MuList[]);
    const results: LibrarySyncLookupResult[] = [];

    for (const requestedID of ids) {
      const id = seriesIdOf(requestedID);
      if (id === null) {
        results.push({ requestedID, state: "unresolved" });
        continue;
      }

      const [record, series] = await Promise.all([
        this.api.getListSeries(id).catch((error) => {
          if (isUnavailable(error)) throw error;
          return null;
        }),
        this.api.getSeries(id).catch((error) => {
          if (isUnavailable(error)) throw error;
          return null;
        }),
      ]);

      if (!series) {
        results.push({ requestedID, state: "unresolved" });
      } else if (record) {
        const list = lists.find((l) => l.list_id === record.list_id);
        results.push({
          requestedID,
          state: "present",
          entry: this.toEntry(record, series, list),
        });
      } else {
        results.push({ requestedID, state: "absent", item: toItem(series) });
      }
    }

    return results;
  }

  private toEntry(
    record: ListsSeriesModel,
    series?: SeriesSummary,
    list?: MuList
  ): LibrarySyncEntry {
    const chapter = record.status?.chapter;
    const otherTitles = series?.associated
      ?.map((a) => a.title)
      .filter((title) => title.length > 0);
    const observation = observationOf(list);
    return {
      item: listSeriesToItem(record, series),
      ...(observation ? { status: observation } : {}),
      ...(typeof chapter === "number" && Number.isFinite(chapter) && chapter >= 0
        ? { chapter }
        : {}),
      ...(otherTitles?.length ? { otherTitles } : {}),
    };
  }

  // ================================ Push ====================================

  private async applyUpdate(
    change: Extract<LibrarySyncPushRequest["changes"][number], { kind: "update" }>,
    id: number,
    lists: MuList[]
  ): Promise<Extract<LibrarySyncPushResult["outcomes"][number], { kind: "update" }>> {
    const current = await this.api.getListSeries(id);
    if (!current) {
      return { kind: "update", canonicalID: change.canonicalID, result: "missing" };
    }

    const currentList = lists.find((l) => l.list_id === current.list_id);
    const currentChapter = current.status?.chapter ?? 0;
    const currentVolume = current.status?.volume ?? 0;
    const statusEvidenceNow = statusEvidence(current.list_id);

    let statusOutcome: LibrarySyncFieldOutcome<LibrarySyncStatusObservation> | undefined;
    let targetListId = current.list_id ?? 0;

    if (change.status) {
      if (statusEvidenceNow !== change.status.ifObserved) {
        statusOutcome = { result: "conflict" };
      } else {
        const targetType = listTypeForStatus(change.status.value);
        const targetList = targetType
          ? lists.find((l) => l.type === targetType)
          : undefined;
        if (!targetList) {
          statusOutcome = { result: "unsupported" };
        } else if (targetList.list_id === current.list_id) {
          statusOutcome = {
            result: "unchanged",
            value: observationOf(currentList) ?? { value: change.status.value },
          };
        } else {
          try {
            await this.api.updateListSeries([
              {
                list_id: targetList.list_id,
                series: { id },
                status: { chapter: currentChapter, volume: currentVolume },
              },
            ]);
            targetListId = targetList.list_id;
            statusOutcome = {
              result: "applied",
              value: observationOf(targetList) ?? { value: change.status.value },
            };
          } catch (error) {
            if (error instanceof SourceError && error.kind === "authRequired") throw error;
            statusOutcome = { result: "unconfirmed" };
          }
        }
      }
    }

    let progressOutcome: LibrarySyncFieldOutcome<number> | undefined;
    if (change.progress) {
      if (currentChapter !== change.progress.observedChapter) {
        progressOutcome = { result: "conflict" };
      } else if (change.progress.atLeast <= currentChapter) {
        progressOutcome = { result: "unchanged", value: currentChapter };
      } else {
        try {
          await this.api.updateListSeries([
            {
              list_id: targetListId,
              series: { id },
              status: { chapter: change.progress.atLeast, volume: currentVolume },
            },
          ]);
          progressOutcome = { result: "applied", value: change.progress.atLeast };
        } catch (error) {
          if (error instanceof SourceError && error.kind === "authRequired") throw error;
          progressOutcome = { result: "unconfirmed" };
        }
      }
    }

    return {
      kind: "update",
      canonicalID: change.canonicalID,
      result: "fields",
      ...(statusOutcome ? { status: statusOutcome } : {}),
      ...(progressOutcome ? { progress: progressOutcome } : {}),
    };
  }
}
