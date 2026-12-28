import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import type { DeviceState, MetaStore, NoteMeta } from "@razorbill/core";
import { DeviceStateSchema, NoteMetaSchema, type NoteId } from "@razorbill/protocol";

export interface FileMetaStoreOptions {
  readonly userDataDir: string;
  readonly vaultRoot: string;
}

const StoredNoteMetaSchema = NoteMetaSchema.omit({ baseSnapshot: true });

interface StoredNoteMeta {
  readonly noteId: NoteId;
  readonly path: string;
  readonly lastSyncedPath?: string;
  readonly lastSyncedRev: number;
  readonly lastSyncedHash: string | null;
  readonly lastLocalHash: string | null;
  readonly deleted: boolean;
  readonly conflictBaseSnapshot?: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isErrnoCode = (error: unknown, code: string): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error as { code?: unknown }).code === code;

const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const encodeNoteId = (noteId: NoteId): string => Buffer.from(noteId, "utf8").toString("base64url");

const computeVaultBucket = (vaultRoot: string): string =>
  createHash("sha256").update(vaultRoot, "utf8").digest("hex").slice(0, 16);

const atomicWriteFile = async (targetPath: string, content: string): Promise<void> => {
  const dir = path.dirname(targetPath);
  const baseName = path.basename(targetPath);
  const tmpPath = path.join(dir, `.${baseName}.${randomBytes(6).toString("hex")}.tmp`);
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(tmpPath, content, "utf8");
    await rename(tmpPath, targetPath);
  } catch (error) {
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
};

const parseDeviceState = (raw: unknown): DeviceState | null => {
  const parsed = DeviceStateSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
};

const parseStoredNoteMeta = (raw: unknown): StoredNoteMeta | null => {
  const parsed = StoredNoteMetaSchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  const data = parsed.data;
  return {
    noteId: data.noteId,
    path: data.path,
    ...(data.lastSyncedPath !== undefined ? { lastSyncedPath: data.lastSyncedPath } : {}),
    lastSyncedRev: data.lastSyncedRev,
    lastSyncedHash: data.lastSyncedHash,
    lastLocalHash: data.lastLocalHash,
    deleted: data.deleted,
    ...(data.conflictBaseSnapshot !== undefined
      ? { conflictBaseSnapshot: data.conflictBaseSnapshot }
      : {}),
  };
};

const isPathInsideOrEqual = (candidate: string, parent: string): boolean => {
  const normalizedCandidate = path.resolve(candidate);
  const normalizedParent = path.resolve(parent);
  if (normalizedCandidate === normalizedParent) {
    return true;
  }
  const prefix = normalizedParent.endsWith(path.sep)
    ? normalizedParent
    : normalizedParent + path.sep;
  return normalizedCandidate.startsWith(prefix);
};

export class FileMetaStore implements MetaStore {
  readonly #metaDir: string;
  readonly #deviceStatePath: string;
  readonly #notesMetaPath: string;
  readonly #snapshotsDir: string;
  #writeQueue: Promise<void> = Promise.resolve();

  constructor(options: FileMetaStoreOptions) {
    const resolvedUserData = path.resolve(options.userDataDir);
    const resolvedVaultRoot = path.resolve(options.vaultRoot);
    const vaultBucket = computeVaultBucket(resolvedVaultRoot);
    this.#metaDir = path.join(resolvedUserData, "razorbill-meta", vaultBucket);

    if (isPathInsideOrEqual(this.#metaDir, resolvedVaultRoot)) {
      throw new RangeError(
        `MetaStore directory "${this.#metaDir}" must reside strictly outside the Vault root "${resolvedVaultRoot}"`,
      );
    }

    this.#deviceStatePath = path.join(this.#metaDir, "device-state.json");
    this.#notesMetaPath = path.join(this.#metaDir, "notes-meta.json");
    this.#snapshotsDir = path.join(this.#metaDir, "snapshots");
  }

  getMetaDir(): string {
    return this.#metaDir;
  }

  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#writeQueue.then(task, task);
    this.#writeQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  #snapshotPath(noteId: NoteId): string {
    return path.join(this.#snapshotsDir, `${encodeNoteId(noteId)}.snap`);
  }

  async #readNotesMap(): Promise<Record<string, StoredNoteMeta>> {
    let raw: string;
    try {
      raw = await readFile(this.#notesMetaPath, "utf8");
    } catch (error) {
      if (isErrnoCode(error, "ENOENT")) {
        return {};
      }
      throw error;
    }

    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return {};
    }

    const result: Record<string, StoredNoteMeta> = {};
    for (const [key, value] of Object.entries(parsed)) {
      const entry = parseStoredNoteMeta(value);
      if (entry && entry.noteId === key) {
        result[key] = entry;
      }
    }
    return result;
  }

  async #readSnapshot(noteId: NoteId): Promise<string | null> {
    try {
      return await readFile(this.#snapshotPath(noteId), "utf8");
    } catch (error) {
      if (isErrnoCode(error, "ENOENT")) {
        return null;
      }
      throw error;
    }
  }

  #hydrateNoteMeta(stored: StoredNoteMeta, baseSnapshot: string | null): NoteMeta {
    return {
      noteId: stored.noteId,
      path: stored.path,
      ...(stored.lastSyncedPath !== undefined ? { lastSyncedPath: stored.lastSyncedPath } : {}),
      lastSyncedRev: stored.lastSyncedRev,
      lastSyncedHash: stored.lastSyncedHash,
      lastLocalHash: stored.lastLocalHash,
      deleted: stored.deleted,
      baseSnapshot,
      ...(stored.conflictBaseSnapshot !== undefined
        ? { conflictBaseSnapshot: stored.conflictBaseSnapshot }
        : {}),
    };
  }

  async getDeviceState(): Promise<DeviceState | null> {
    let raw: string;
    try {
      raw = await readFile(this.#deviceStatePath, "utf8");
    } catch (error) {
      if (isErrnoCode(error, "ENOENT")) {
        return null;
      }
      throw error;
    }

    const parsed: unknown = JSON.parse(raw);
    return parseDeviceState(parsed);
  }

  saveDeviceState(state: DeviceState): Promise<void> {
    const payload: DeviceState = {
      serverUrl: state.serverUrl,
      deviceId: state.deviceId,
      lastCursor: state.lastCursor,
    };
    return this.#enqueue(() =>
      atomicWriteFile(this.#deviceStatePath, JSON.stringify(payload, null, 2)),
    );
  }

  async getNoteMeta(noteId: NoteId): Promise<NoteMeta | null> {
    const notes = await this.#readNotesMap();
    const stored = notes[noteId];
    if (!stored) {
      return null;
    }
    const baseSnapshot = await this.#readSnapshot(noteId);
    return this.#hydrateNoteMeta(stored, baseSnapshot);
  }

  async listNoteMeta(): Promise<readonly NoteMeta[]> {
    const notes = await this.#readNotesMap();
    const sorted = Object.values(notes).sort((a, b) => compareIds(a.noteId, b.noteId));
    const hydrated: NoteMeta[] = [];
    for (const stored of sorted) {
      const baseSnapshot = await this.#readSnapshot(stored.noteId);
      hydrated.push(this.#hydrateNoteMeta(stored, baseSnapshot));
    }
    return hydrated;
  }

  saveNoteMeta(meta: NoteMeta): Promise<void> {
    const stored: StoredNoteMeta = {
      noteId: meta.noteId,
      path: meta.path,
      ...(meta.lastSyncedPath !== undefined ? { lastSyncedPath: meta.lastSyncedPath } : {}),
      lastSyncedRev: meta.lastSyncedRev,
      lastSyncedHash: meta.lastSyncedHash,
      lastLocalHash: meta.lastLocalHash,
      deleted: meta.deleted,
      ...(meta.conflictBaseSnapshot !== undefined
        ? { conflictBaseSnapshot: meta.conflictBaseSnapshot }
        : {}),
    };
    const snapshot = meta.baseSnapshot;

    return this.#enqueue(async () => {
      const snapPath = this.#snapshotPath(stored.noteId);
      if (snapshot !== null) {
        await atomicWriteFile(snapPath, snapshot);
      } else {
        await unlink(snapPath).catch((error: unknown) => {
          if (!isErrnoCode(error, "ENOENT")) {
            throw error;
          }
        });
      }

      const notes = await this.#readNotesMap();
      notes[stored.noteId] = stored;
      await atomicWriteFile(this.#notesMetaPath, JSON.stringify(notes, null, 2));
    });
  }

  deleteNoteMeta(noteId: NoteId): Promise<void> {
    return this.#enqueue(async () => {
      const notes = await this.#readNotesMap();
      delete notes[noteId];
      await atomicWriteFile(this.#notesMetaPath, JSON.stringify(notes, null, 2));
      await unlink(this.#snapshotPath(noteId)).catch((error: unknown) => {
        if (!isErrnoCode(error, "ENOENT")) {
          throw error;
        }
      });
    });
  }
}
