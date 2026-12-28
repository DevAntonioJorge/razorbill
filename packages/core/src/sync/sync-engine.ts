import { err, ok } from "@razorbill/protocol";
import type { ChangeEntry, NoteId, RelativeNotePath, Result } from "@razorbill/protocol";

import type { AbortedError, CoreError, FsError } from "../errors.ts";
import { getNoteBasename, getNoteDirectory } from "../path.ts";
import type {
  Clock,
  DeviceState,
  FileSystemAdapter,
  MetaStore,
  NoteMeta,
  SyncTransport,
} from "../ports.ts";
import { threeWayMerge } from "./three-way-merge.ts";

export type MergeMode = "three-way" | "lww";

export interface SyncEngineOptions {
  readonly fs: FileSystemAdapter;
  readonly meta: MetaStore;
  readonly transport: SyncTransport;
  readonly clock: Clock;
  readonly serverUrl?: string;
  readonly deviceId?: string;
  readonly generateNoteId?: () => NoteId;
  readonly pageLimit?: number;
  readonly maxConflictRetries?: number;
  readonly mergeMode?: MergeMode;
}

export interface SyncSummary {
  readonly pulled: number;
  readonly pushed: number;
  readonly deleted: number;
  readonly merged: number;
  readonly conflicts: number;
  readonly conflictCopies: readonly RelativeNotePath[];
  readonly cursor: number;
}

interface SyncCounters {
  pulled: number;
  pushed: number;
  deleted: number;
  merged: number;
  conflicts: number;
  readonly conflictCopies: RelativeNotePath[];
}

const DEFAULT_SERVER_URL = "in-memory";
const DEFAULT_PAGE_LIMIT = 500;
const DEFAULT_MAX_CONFLICT_RETRIES = 3;
const DEFAULT_MERGE_MODE: MergeMode = "three-way";

const createAbortedError = (): AbortedError => ({
  _tag: "AbortedError",
  message: "Sync operation aborted",
});

const defaultGenerateNoteId = (): NoteId => {
  const randomUuid = globalThis.crypto?.randomUUID?.bind(globalThis.crypto);
  if (randomUuid) {
    return randomUuid();
  }
  return `note-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

const pad2 = (value: number): string => String(value).padStart(2, "0");

const formatUtcTimestamp = (timestampMs: number): string => {
  const date = new Date(timestampMs);
  const year = String(date.getUTCFullYear()).padStart(4, "0");
  const month = pad2(date.getUTCMonth() + 1);
  const day = pad2(date.getUTCDate());
  const hours = pad2(date.getUTCHours());
  const minutes = pad2(date.getUTCMinutes());
  return `${year}-${month}-${day} ${hours}${minutes}`;
};

const sanitizeDevicePrefix = (deviceId: string): string => {
  const cleaned = deviceId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 8);
  return cleaned.length > 0 ? cleaned : "device";
};

export const formatConflictCopyPath = (
  originalPath: RelativeNotePath,
  timestampMs: number,
  deviceId: string,
  existingPaths: ReadonlySet<string>,
): RelativeNotePath => {
  const dir = getNoteDirectory(originalPath);
  const baseName = getNoteBasename(originalPath);
  const stamp = formatUtcTimestamp(timestampMs);
  const prefix = sanitizeDevicePrefix(deviceId);
  const stem = `${baseName} (conflict ${stamp} ${prefix})`;

  const makePath = (suffix: string): RelativeNotePath =>
    dir.length > 0 ? `${dir}/${stem}${suffix}.md` : `${stem}${suffix}.md`;

  const first = makePath("");
  if (!existingPaths.has(first)) {
    return first;
  }

  let attempt = 2;
  while (existingPaths.has(makePath(` ${String(attempt)}`))) {
    attempt += 1;
  }
  return makePath(` ${String(attempt)}`);
};

const compareNoteIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const hasLocalPathChange = (meta: NoteMeta): boolean =>
  meta.lastSyncedPath !== undefined && meta.lastSyncedPath !== meta.path;

const hasLocalContentChange = (meta: NoteMeta): boolean =>
  !meta.deleted && meta.lastLocalHash !== meta.lastSyncedHash;

const isPendingDelete = (meta: NoteMeta): boolean =>
  meta.deleted && meta.lastSyncedRev > 0 && meta.lastSyncedHash !== null;

const isPendingPut = (meta: NoteMeta): boolean =>
  !meta.deleted &&
  (meta.lastSyncedRev === 0 || hasLocalContentChange(meta) || hasLocalPathChange(meta));

const isDirty = (meta: NoteMeta): boolean => isPendingDelete(meta) || isPendingPut(meta);

const conflictBaseField = (meta: NoteMeta): { readonly conflictBaseSnapshot?: string | null } =>
  meta.conflictBaseSnapshot !== undefined
    ? { conflictBaseSnapshot: meta.conflictBaseSnapshot }
    : {};

const isMissingFileError = (error: FsError): boolean => {
  if (
    typeof error.cause === "object" &&
    error.cause !== null &&
    "code" in error.cause &&
    error.cause.code === "ENOENT"
  ) {
    return true;
  }
  return /not found|enoent/i.test(error.message);
};

export class SyncEngine {
  readonly #fs: FileSystemAdapter;
  readonly #meta: MetaStore;
  readonly #transport: SyncTransport;
  readonly #clock: Clock;
  readonly #serverUrl: string;
  readonly #deviceId: string;
  readonly #generateNoteId: () => NoteId;
  readonly #pageLimit: number;
  readonly #maxConflictRetries: number;
  readonly #mergeMode: MergeMode;

  constructor(options: SyncEngineOptions) {
    this.#fs = options.fs;
    this.#meta = options.meta;
    this.#transport = options.transport;
    this.#clock = options.clock;
    this.#serverUrl = options.serverUrl ?? DEFAULT_SERVER_URL;
    this.#deviceId = options.deviceId ?? "device-local";
    this.#generateNoteId = options.generateNoteId ?? defaultGenerateNoteId;
    this.#pageLimit = Math.max(
      1,
      Math.min(500, Math.floor(options.pageLimit ?? DEFAULT_PAGE_LIMIT)),
    );
    this.#maxConflictRetries = Math.max(
      0,
      Math.floor(options.maxConflictRetries ?? DEFAULT_MAX_CONFLICT_RETRIES),
    );
    this.#mergeMode = options.mergeMode ?? DEFAULT_MERGE_MODE;
  }

  async renameNote(
    noteId: NoteId,
    to: RelativeNotePath,
    signal?: AbortSignal,
  ): Promise<Result<void, CoreError>> {
    if (signal?.aborted) {
      return err(createAbortedError());
    }

    const existing = await this.#meta.getNoteMeta(noteId);
    if (!existing || existing.deleted) {
      return err({
        _tag: "NotFoundError",
        target: noteId,
        message: `Tracked note "${noteId}" not found`,
      });
    }

    if (existing.path === to) {
      return ok(undefined);
    }

    const moveResult = await this.#fs.move(existing.path, to, signal);
    if (!moveResult.ok) {
      return moveResult;
    }

    const nextMeta: NoteMeta =
      existing.lastSyncedRev > 0
        ? {
            ...existing,
            path: to,
            lastSyncedPath: existing.lastSyncedPath ?? existing.path,
          }
        : {
            ...existing,
            path: to,
          };
    await this.#meta.saveNoteMeta(nextMeta);
    return ok(undefined);
  }

  async sync(signal?: AbortSignal): Promise<Result<SyncSummary, CoreError>> {
    if (signal?.aborted) {
      return err(createAbortedError());
    }

    const counters: SyncCounters = {
      pulled: 0,
      pushed: 0,
      deleted: 0,
      merged: 0,
      conflicts: 0,
      conflictCopies: [],
    };

    const deviceState = await this.#ensureDeviceState();

    // Step 1: Scan local Vault files and reconcile NoteMeta with disk state.
    const scanResult = await this.#scanLocalChanges(signal);
    if (!scanResult.ok) {
      return scanResult;
    }

    // Step 2: Pull remote changes page by page (pull-first).
    const pullResult = await this.#pullAll(deviceState, counters, signal);
    if (!pullResult.ok) {
      return pullResult;
    }

    // Step 3: Push all pending local creates, edits, renames, Conflict Copies, and Tombstones.
    const pushResult = await this.#pushAll(pullResult.value, counters, signal);
    if (!pushResult.ok) {
      return pushResult;
    }

    return ok({
      pulled: counters.pulled,
      pushed: counters.pushed,
      deleted: counters.deleted,
      merged: counters.merged,
      conflicts: counters.conflicts,
      conflictCopies: counters.conflictCopies,
      cursor: pushResult.value.lastCursor,
    });
  }

  async #ensureDeviceState(): Promise<DeviceState> {
    const existing = await this.#meta.getDeviceState();
    if (existing) {
      return existing;
    }
    const created: DeviceState = {
      serverUrl: this.#serverUrl,
      deviceId: this.#deviceId,
      lastCursor: 0,
    };
    await this.#meta.saveDeviceState(created);
    return created;
  }

  async #scanLocalChanges(signal?: AbortSignal): Promise<Result<void, CoreError>> {
    const listResult = await this.#fs.list(signal);
    if (!listResult.ok) {
      return listResult;
    }

    const diskPaths = new Set<RelativeNotePath>(listResult.value);
    const allMeta = await this.#meta.listNoteMeta();
    const activeByPath = new Map<RelativeNotePath, NoteMeta>();

    for (const meta of allMeta) {
      if (meta.deleted) {
        continue;
      }

      if (!diskPaths.has(meta.path)) {
        if (meta.lastSyncedRev === 0) {
          // Never synced to server; drop local metadata without emitting a Tombstone.
          await this.#meta.deleteNoteMeta(meta.noteId);
        } else {
          // Mark as pending Tombstone (keeping lastSyncedHash non-null until DELETE succeeds).
          await this.#meta.saveNoteMeta({
            ...meta,
            deleted: true,
            lastLocalHash: null,
          });
        }
        continue;
      }

      activeByPath.set(meta.path, meta);

      const readResult = await this.#fs.read(meta.path, signal);
      if (!readResult.ok) {
        return readResult;
      }

      const currentHash = await this.#fs.hash(readResult.value);
      if (currentHash !== meta.lastLocalHash) {
        await this.#meta.saveNoteMeta({
          ...meta,
          lastLocalHash: currentHash,
        });
      }
    }

    for (const path of listResult.value) {
      if (signal?.aborted) {
        return err(createAbortedError());
      }
      if (activeByPath.has(path)) {
        continue;
      }

      const readResult = await this.#fs.read(path, signal);
      if (!readResult.ok) {
        return readResult;
      }

      const contentHash = await this.#fs.hash(readResult.value);
      const noteId = this.#generateNoteId();
      await this.#meta.saveNoteMeta({
        noteId,
        path,
        lastSyncedRev: 0,
        lastSyncedHash: null,
        lastLocalHash: contentHash,
        deleted: false,
        baseSnapshot: null,
      });
    }

    return ok(undefined);
  }

  async #pullAll(
    deviceState: DeviceState,
    counters: SyncCounters,
    signal?: AbortSignal,
  ): Promise<Result<DeviceState, CoreError>> {
    let currentState = deviceState;

    while (true) {
      if (signal?.aborted) {
        return err(createAbortedError());
      }

      const pageResult = await this.#transport.getChanges(
        currentState.lastCursor,
        this.#pageLimit,
        signal,
      );
      if (!pageResult.ok) {
        return pageResult;
      }

      const page = pageResult.value;
      for (const change of page.changes) {
        if (signal?.aborted) {
          return err(createAbortedError());
        }

        const applyResult = await this.#applyRemoteChange(change, counters, signal);
        if (!applyResult.ok) {
          // Do NOT advance lastCursor if any FS write failed or aborted mid-page.
          return applyResult;
        }
      }

      const prevCursor = currentState.lastCursor;
      const nextCursor = Math.max(prevCursor, page.cursor);
      if (nextCursor > prevCursor) {
        // Persist cursor only after the entire pulled page is committed to disk and MetaStore.
        currentState = {
          serverUrl: currentState.serverUrl,
          deviceId: currentState.deviceId,
          lastCursor: nextCursor,
        };
        await this.#meta.saveDeviceState(currentState);
      }

      if (!page.hasMore || page.changes.length === 0 || nextCursor <= prevCursor) {
        break;
      }
    }

    return ok(currentState);
  }

  async #applyRemoteChange(
    change: ChangeEntry,
    counters: SyncCounters,
    signal?: AbortSignal,
  ): Promise<Result<void, CoreError>> {
    const existing = await this.#meta.getNoteMeta(change.noteId);
    if (existing && change.rev <= existing.lastSyncedRev) {
      return ok(undefined);
    }

    counters.pulled += 1;

    if (!existing) {
      return this.#applyNewRemoteNote(change, counters, signal);
    }

    const localEditedContent = hasLocalContentChange(existing);
    const localEditedPath = hasLocalPathChange(existing);
    const localDeleted = existing.deleted;

    if (change.deleted) {
      return this.#applyRemoteTombstone(
        existing,
        change,
        localEditedContent,
        localDeleted,
        counters,
        signal,
      );
    }

    const remoteContent = change.content ?? "";
    const remoteHash = change.contentHash ?? (await this.#fs.hash(remoteContent));

    if (localDeleted) {
      // Remote edit wins over local delete so edits are not silently lost.
      const displaceResult = await this.#displacePathOwnerIfNeeded(
        change.noteId,
        change.path,
        remoteHash,
        counters,
        signal,
      );
      if (!displaceResult.ok) {
        return displaceResult;
      }

      const writeResult = await this.#fs.write(change.path, remoteContent, signal);
      if (!writeResult.ok) {
        return writeResult;
      }

      await this.#meta.saveNoteMeta({
        noteId: change.noteId,
        path: change.path,
        lastSyncedPath: change.path,
        lastSyncedRev: change.rev,
        lastSyncedHash: remoteHash,
        lastLocalHash: remoteHash,
        deleted: false,
        baseSnapshot: remoteContent,
        ...conflictBaseField(existing),
      });
      return ok(undefined);
    }

    if (!localEditedContent) {
      const targetPath = localEditedPath ? existing.path : change.path;
      const displaceResult = await this.#displacePathOwnerIfNeeded(
        change.noteId,
        targetPath,
        remoteHash,
        counters,
        signal,
      );
      if (!displaceResult.ok) {
        return displaceResult;
      }

      const writeResult = await this.#fs.write(targetPath, remoteContent, signal);
      if (!writeResult.ok) {
        return writeResult;
      }

      if (!localEditedPath && existing.path !== change.path) {
        const deleteResult = await this.#deleteIfUnclaimed(existing.path, change.noteId, signal);
        if (!deleteResult.ok) {
          return deleteResult;
        }
      }

      await this.#meta.saveNoteMeta({
        noteId: change.noteId,
        path: targetPath,
        lastSyncedPath: change.path,
        lastSyncedRev: change.rev,
        lastSyncedHash: remoteHash,
        lastLocalHash: remoteHash,
        deleted: false,
        baseSnapshot: remoteContent,
        ...conflictBaseField(existing),
      });
      return ok(undefined);
    }

    // Concurrent edit on both local and remote.
    const readResult = await this.#fs.read(existing.path, signal);
    if (!readResult.ok) {
      return readResult;
    }
    const localContent = readResult.value;
    const localHash = await this.#fs.hash(localContent);

    if (localHash === remoteHash) {
      // Convergent identical edit.
      const targetPath = localEditedPath ? existing.path : change.path;
      if (!localEditedPath && existing.path !== change.path) {
        const displaceResult = await this.#displacePathOwnerIfNeeded(
          change.noteId,
          change.path,
          remoteHash,
          counters,
          signal,
        );
        if (!displaceResult.ok) {
          return displaceResult;
        }
        const moveResult = await this.#fs.move(existing.path, change.path, signal);
        if (!moveResult.ok) {
          return moveResult;
        }
      }
      await this.#meta.saveNoteMeta({
        noteId: change.noteId,
        path: targetPath,
        lastSyncedPath: change.path,
        lastSyncedRev: change.rev,
        lastSyncedHash: remoteHash,
        lastLocalHash: localHash,
        deleted: false,
        baseSnapshot: remoteContent,
        ...conflictBaseField(existing),
      });
      return ok(undefined);
    }

    if (this.#mergeMode === "three-way" && existing.baseSnapshot !== null) {
      const mergeResult = threeWayMerge(existing.baseSnapshot, localContent, remoteContent);
      if (mergeResult.ok) {
        const targetPath = localEditedPath ? existing.path : change.path;
        const mergedHash = await this.#fs.hash(mergeResult.merged);
        const displaceResult = await this.#displacePathOwnerIfNeeded(
          change.noteId,
          targetPath,
          mergedHash,
          counters,
          signal,
        );
        if (!displaceResult.ok) {
          return displaceResult;
        }

        const writeResult = await this.#fs.write(targetPath, mergeResult.merged, signal);
        if (!writeResult.ok) {
          return writeResult;
        }

        if (!localEditedPath && existing.path !== change.path) {
          const deleteResult = await this.#deleteIfUnclaimed(existing.path, change.noteId, signal);
          if (!deleteResult.ok) {
            return deleteResult;
          }
        }

        await this.#meta.saveNoteMeta({
          noteId: change.noteId,
          path: targetPath,
          lastSyncedPath: change.path,
          lastSyncedRev: change.rev,
          lastSyncedHash: remoteHash,
          lastLocalHash: mergedHash,
          deleted: false,
          baseSnapshot: remoteContent,
          ...conflictBaseField(existing),
        });
        counters.merged += 1;
        return ok(undefined);
      }
    }

    // Conflict (overlapping/adjacent hunks, LWW mode, or missing Base Snapshot):
    // Keep remote content at canonical path and preserve full local content in a Conflict Copy.
    const copyResult = await this.#createConflictCopy(
      existing.path,
      localContent,
      localHash,
      existing.baseSnapshot,
      counters,
      signal,
    );
    if (!copyResult.ok) {
      return copyResult;
    }

    const displaceResult = await this.#displacePathOwnerIfNeeded(
      change.noteId,
      change.path,
      remoteHash,
      counters,
      signal,
    );
    if (!displaceResult.ok) {
      return displaceResult;
    }

    const writeRemoteResult = await this.#fs.write(change.path, remoteContent, signal);
    if (!writeRemoteResult.ok) {
      return writeRemoteResult;
    }

    if (existing.path !== change.path) {
      const deleteResult = await this.#deleteIfUnclaimed(existing.path, change.noteId, signal);
      if (!deleteResult.ok) {
        return deleteResult;
      }
    }

    await this.#meta.saveNoteMeta({
      noteId: change.noteId,
      path: change.path,
      lastSyncedPath: change.path,
      lastSyncedRev: change.rev,
      lastSyncedHash: remoteHash,
      lastLocalHash: remoteHash,
      deleted: false,
      baseSnapshot: remoteContent,
      ...conflictBaseField(existing),
    });
    return ok(undefined);
  }

  async #applyNewRemoteNote(
    change: ChangeEntry,
    counters: SyncCounters,
    signal?: AbortSignal,
  ): Promise<Result<void, CoreError>> {
    if (change.deleted) {
      await this.#meta.saveNoteMeta({
        noteId: change.noteId,
        path: change.path,
        lastSyncedPath: change.path,
        lastSyncedRev: change.rev,
        lastSyncedHash: null,
        lastLocalHash: null,
        deleted: true,
        baseSnapshot: null,
      });
      counters.deleted += 1;
      return ok(undefined);
    }

    const remoteContent = change.content ?? "";
    const remoteHash = change.contentHash ?? (await this.#fs.hash(remoteContent));

    const displaceResult = await this.#displacePathOwnerIfNeeded(
      change.noteId,
      change.path,
      remoteHash,
      counters,
      signal,
    );
    if (!displaceResult.ok) {
      return displaceResult;
    }

    const writeResult = await this.#fs.write(change.path, remoteContent, signal);
    if (!writeResult.ok) {
      return writeResult;
    }

    await this.#meta.saveNoteMeta({
      noteId: change.noteId,
      path: change.path,
      lastSyncedPath: change.path,
      lastSyncedRev: change.rev,
      lastSyncedHash: remoteHash,
      lastLocalHash: remoteHash,
      deleted: false,
      baseSnapshot: remoteContent,
    });
    return ok(undefined);
  }

  async #applyRemoteTombstone(
    existing: NoteMeta,
    change: ChangeEntry,
    localEditedContent: boolean,
    localDeleted: boolean,
    counters: SyncCounters,
    signal?: AbortSignal,
  ): Promise<Result<void, CoreError>> {
    if (!localDeleted && localEditedContent) {
      // Delete-vs-edit Tombstone safety: preserve local edits in a Conflict Copy.
      const readResult = await this.#fs.read(existing.path, signal);
      if (!readResult.ok) {
        return readResult;
      }
      const localContent = readResult.value;
      const localHash = await this.#fs.hash(localContent);
      const copyResult = await this.#createConflictCopy(
        existing.path,
        localContent,
        localHash,
        existing.baseSnapshot,
        counters,
        signal,
      );
      if (!copyResult.ok) {
        return copyResult;
      }
    }

    if (!localDeleted) {
      const deleteResult = await this.#deleteIfUnclaimed(existing.path, change.noteId, signal);
      if (!deleteResult.ok) {
        return deleteResult;
      }
    }

    await this.#meta.saveNoteMeta({
      noteId: change.noteId,
      path: change.path,
      lastSyncedPath: change.path,
      lastSyncedRev: change.rev,
      lastSyncedHash: null,
      lastLocalHash: null,
      deleted: true,
      baseSnapshot: null,
    });
    counters.deleted += 1;
    return ok(undefined);
  }

  async #createConflictCopy(
    originalPath: RelativeNotePath,
    content: string,
    contentHash: string,
    conflictBaseSnapshot: string | null,
    counters: SyncCounters,
    signal?: AbortSignal,
  ): Promise<Result<RelativeNotePath, CoreError>> {
    const existingPaths = await this.#collectExistingPaths(signal);
    const conflictPath = formatConflictCopyPath(
      originalPath,
      this.#clock.nowMs(),
      this.#deviceId,
      existingPaths,
    );

    const writeResult = await this.#fs.write(conflictPath, content, signal);
    if (!writeResult.ok) {
      return writeResult;
    }

    const conflictNoteId = this.#generateNoteId();
    await this.#meta.saveNoteMeta({
      noteId: conflictNoteId,
      path: conflictPath,
      lastSyncedRev: 0,
      lastSyncedHash: null,
      lastLocalHash: contentHash,
      deleted: false,
      baseSnapshot: null,
      conflictBaseSnapshot,
    });

    counters.conflicts += 1;
    counters.conflictCopies.push(conflictPath);
    return ok(conflictPath);
  }

  async #collectExistingPaths(signal?: AbortSignal): Promise<Set<string>> {
    const paths = new Set<string>();
    const listResult = await this.#fs.list(signal);
    if (listResult.ok) {
      for (const path of listResult.value) {
        paths.add(path);
      }
    }
    const allMeta = await this.#meta.listNoteMeta();
    for (const meta of allMeta) {
      if (!meta.deleted) {
        paths.add(meta.path);
      }
    }
    return paths;
  }

  async #displacePathOwnerIfNeeded(
    incomingNoteId: NoteId,
    targetPath: RelativeNotePath,
    incomingHash: string,
    counters: SyncCounters,
    signal?: AbortSignal,
  ): Promise<Result<void, CoreError>> {
    const allMeta = await this.#meta.listNoteMeta();
    const owner = allMeta.find(
      (meta) => !meta.deleted && meta.noteId !== incomingNoteId && meta.path === targetPath,
    );
    if (!owner) {
      return ok(undefined);
    }

    const readResult = await this.#fs.read(owner.path, signal);
    if (!readResult.ok) {
      return ok(undefined);
    }
    const ownerHash = await this.#fs.hash(readResult.value);

    if (ownerHash === incomingHash && owner.lastSyncedRev === 0) {
      await this.#meta.deleteNoteMeta(owner.noteId);
      return ok(undefined);
    }

    const existingPaths = await this.#collectExistingPaths(signal);
    const conflictPath = formatConflictCopyPath(
      owner.path,
      this.#clock.nowMs(),
      this.#deviceId,
      existingPaths,
    );
    const writeResult = await this.#fs.write(conflictPath, readResult.value, signal);
    if (!writeResult.ok) {
      return writeResult;
    }

    const nextOwnerMeta: NoteMeta =
      owner.lastSyncedRev > 0
        ? {
            ...owner,
            path: conflictPath,
            lastSyncedPath: owner.lastSyncedPath ?? owner.path,
            lastLocalHash: ownerHash,
          }
        : {
            ...owner,
            path: conflictPath,
            lastLocalHash: ownerHash,
          };
    await this.#meta.saveNoteMeta(nextOwnerMeta);
    counters.conflicts += 1;
    counters.conflictCopies.push(conflictPath);
    return ok(undefined);
  }

  async #deleteIfUnclaimed(
    path: RelativeNotePath,
    excludingNoteId: NoteId,
    signal?: AbortSignal,
  ): Promise<Result<void, CoreError>> {
    const allMeta = await this.#meta.listNoteMeta();
    const claimedByOther = allMeta.some(
      (meta) => !meta.deleted && meta.noteId !== excludingNoteId && meta.path === path,
    );
    if (claimedByOther) {
      return ok(undefined);
    }
    const deleteResult = await this.#fs.delete(path, signal);
    if (!deleteResult.ok && !isMissingFileError(deleteResult.error)) {
      return deleteResult;
    }
    return ok(undefined);
  }

  async #pushAll(
    deviceState: DeviceState,
    counters: SyncCounters,
    signal?: AbortSignal,
  ): Promise<Result<DeviceState, CoreError>> {
    let currentState = deviceState;
    const processed = new Set<NoteId>();

    while (true) {
      if (signal?.aborted) {
        return err(createAbortedError());
      }

      const allMeta = await this.#meta.listNoteMeta();
      const next = allMeta
        .filter((meta) => !processed.has(meta.noteId) && isDirty(meta))
        .sort((a, b) => compareNoteIds(a.noteId, b.noteId))[0];

      if (!next) {
        break;
      }

      processed.add(next.noteId);
      const pushNoteResult = await this.#pushSingleNote(
        next.noteId,
        currentState,
        counters,
        signal,
      );
      if (!pushNoteResult.ok) {
        return pushNoteResult;
      }
      currentState = pushNoteResult.value;
    }

    return ok(currentState);
  }

  async #pushSingleNote(
    noteId: NoteId,
    deviceState: DeviceState,
    counters: SyncCounters,
    signal?: AbortSignal,
  ): Promise<Result<DeviceState, CoreError>> {
    let currentState = deviceState;

    for (let attempt = 0; attempt <= this.#maxConflictRetries; attempt += 1) {
      if (signal?.aborted) {
        return err(createAbortedError());
      }

      const meta = await this.#meta.getNoteMeta(noteId);
      if (!meta || !isDirty(meta)) {
        return ok(currentState);
      }

      if (isPendingDelete(meta)) {
        const deleteResult = await this.#transport.deleteNote(noteId, meta.lastSyncedRev, signal);
        if (deleteResult.ok) {
          await this.#meta.saveNoteMeta({
            ...meta,
            deleted: true,
            lastSyncedRev: deleteResult.value.rev,
            lastSyncedHash: null,
            lastLocalHash: null,
            baseSnapshot: null,
          });
          counters.pushed += 1;
          counters.deleted += 1;
          return ok(currentState);
        }

        if (deleteResult.error._tag !== "ConflictError") {
          return deleteResult;
        }

        if (attempt === this.#maxConflictRetries) {
          return deleteResult;
        }

        const pullResult = await this.#pullAll(currentState, counters, signal);
        if (!pullResult.ok) {
          return pullResult;
        }
        currentState = pullResult.value;
        continue;
      }

      const readResult = await this.#fs.read(meta.path, signal);
      if (!readResult.ok) {
        return readResult;
      }
      const content = readResult.value;
      const contentHash = await this.#fs.hash(content);

      const putResult = await this.#transport.putNote(
        noteId,
        {
          path: meta.path,
          baseRev: meta.lastSyncedRev,
          encoding: "plain",
          content,
          contentHash,
        },
        signal,
      );

      if (putResult.ok) {
        await this.#meta.saveNoteMeta({
          noteId: meta.noteId,
          path: meta.path,
          lastSyncedPath: meta.path,
          lastSyncedRev: putResult.value.rev,
          lastSyncedHash: putResult.value.contentHash,
          lastLocalHash: contentHash,
          deleted: false,
          baseSnapshot: content,
          ...conflictBaseField(meta),
        });
        counters.pushed += 1;
        return ok(currentState);
      }

      if (putResult.error._tag !== "ConflictError") {
        return putResult;
      }

      if (attempt === this.#maxConflictRetries) {
        return putResult;
      }

      const pullResult = await this.#pullAll(currentState, counters, signal);
      if (!pullResult.ok) {
        return pullResult;
      }
      currentState = pullResult.value;
    }

    return ok(currentState);
  }
}
