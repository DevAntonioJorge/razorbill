import {
  InMemoryFileSystemAdapter,
  InMemoryMetaStore,
  validateRelativeNotePath,
  type Clock,
  type DeviceState,
  type FileStat,
  type FileSystemAdapter,
  type FsError,
  type MetaStore,
  type NoteMeta,
} from "@razorbill/core";
import {
  DeviceStateSchema,
  NoteMetaSchema,
  err,
  type NoteId,
  type RelativeNotePath,
  type Result,
} from "@razorbill/protocol";

const WEB_VAULT_STORAGE_KEY = "razorbill:web:vault:v1";
const WEB_META_STORAGE_KEY = "razorbill:web:meta:v1";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface SerializedVaultEnvelope {
  readonly version: 1;
  readonly initialized: true;
  readonly files: Readonly<Record<string, string>>;
}

interface ParsedVaultState {
  readonly initialized: boolean;
  readonly files: Record<string, string>;
}

interface SerializedMeta {
  readonly deviceState: DeviceState | null;
  readonly notes: readonly NoteMeta[];
}

const getDefaultStorage = (): StorageLike | null => {
  if (typeof globalThis === "undefined" || !("localStorage" in globalThis)) {
    return null;
  }
  try {
    return globalThis.localStorage;
  } catch (_error) {
    return null;
  }
};

const safeGetItem = (storage: StorageLike | null, key: string): string | null => {
  if (!storage) {
    return null;
  }
  try {
    return storage.getItem(key);
  } catch (_error) {
    return null;
  }
};

const sanitizeVaultFiles = (rawFiles: object): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [entryKey, entryValue] of Object.entries(rawFiles)) {
    if (typeof entryValue !== "string") {
      continue;
    }
    const validated = validateRelativeNotePath(entryKey, "init");
    if (validated.ok) {
      out[validated.value] = entryValue;
    }
  }
  return out;
};

const readVaultState = (storage: StorageLike | null, key: string): ParsedVaultState => {
  const raw = safeGetItem(storage, key);
  if (raw === null) {
    return { initialized: false, files: {} };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { initialized: false, files: {} };
    }
    if (
      "initialized" in parsed &&
      parsed.initialized === true &&
      "files" in parsed &&
      typeof parsed.files === "object" &&
      parsed.files !== null &&
      !Array.isArray(parsed.files)
    ) {
      return { initialized: true, files: sanitizeVaultFiles(parsed.files) };
    }
    // Legacy flat Record<string, string> format
    const files = sanitizeVaultFiles(parsed);
    return { initialized: Object.keys(files).length > 0, files };
  } catch (_error) {
    return { initialized: false, files: {} };
  }
};

const createStorageFsError = (targetPath: string, operation: string, cause: unknown): FsError => ({
  _tag: "FsError",
  path: targetPath,
  operation,
  message:
    cause instanceof Error
      ? `Browser storage persistence failed: ${cause.message}`
      : "Browser storage persistence failed",
  cause,
});

const tryPersist = (
  storage: StorageLike | null,
  key: string,
  payload: unknown,
): { ok: true } | { ok: false; error: unknown } => {
  if (!storage) {
    return { ok: true };
  }
  try {
    storage.setItem(key, JSON.stringify(payload));
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
};

export const DEFAULT_WELCOME_NOTES: Readonly<Record<string, string>> = {
  "Welcome.md": [
    "# Welcome to razorbill",
    "",
    "This is the **web** workspace. Notes are persisted locally in your browser storage.",
    "",
    "## Try it out",
    "",
    "- Press `Ctrl+K` / `Cmd+K` for quick search",
    "- Follow or create a link like [[Ideas]]",
    "- Filter notes with #razorbill or #getting-started",
    "- Toggle **Live Preview** and **Source** modes in the top bar",
    "",
    "- [x] Open razorbill in the browser",
    "- [ ] Export or edit your notes in Markdown",
    "",
  ].join("\n"),
  "Ideas.md": [
    "# Ideas",
    "",
    "Linked from [[Welcome]]. Add your thoughts here.",
    "",
    "#ideas #razorbill",
    "",
  ].join("\n"),
};

export class BrowserFileSystemAdapter implements FileSystemAdapter {
  readonly #inner: InMemoryFileSystemAdapter;
  readonly #storage: StorageLike | null;
  readonly #storageKey: string;
  #queue: Promise<void> = Promise.resolve();

  constructor(options?: {
    readonly clock?: Clock | undefined;
    readonly storage?: StorageLike | null | undefined;
    readonly storageKey?: string | undefined;
    readonly seedIfEmpty?: Readonly<Record<string, string>> | undefined;
  }) {
    this.#storage = options?.storage === undefined ? getDefaultStorage() : options.storage;
    this.#storageKey = options?.storageKey ?? WEB_VAULT_STORAGE_KEY;
    const state = readVaultState(this.#storage, this.#storageKey);
    const initialFiles = state.initialized
      ? state.files
      : sanitizeVaultFiles(options?.seedIfEmpty ?? {});
    this.#inner = new InMemoryFileSystemAdapter({
      ...(options?.clock ? { clock: options.clock } : {}),
      initialFiles,
    });
    if (!state.initialized) {
      const envelope: SerializedVaultEnvelope = {
        version: 1,
        initialized: true,
        files: initialFiles,
      };
      tryPersist(this.#storage, this.#storageKey, envelope);
    }
  }

  #enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(operation, operation);
    this.#queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async #snapshot(): Promise<Record<string, string>> {
    const listResult = await this.#inner.list();
    const snapshot: Record<string, string> = {};
    if (!listResult.ok) {
      return snapshot;
    }
    for (const notePath of listResult.value) {
      const readResult = await this.#inner.read(notePath);
      if (readResult.ok) {
        snapshot[notePath] = readResult.value;
      }
    }
    return snapshot;
  }

  #persistSnapshot(
    snapshot: Record<string, string>,
    targetPath: string,
    operation: string,
  ): Result<void, FsError> {
    const envelope: SerializedVaultEnvelope = {
      version: 1,
      initialized: true,
      files: snapshot,
    };
    const outcome = tryPersist(this.#storage, this.#storageKey, envelope);
    if (!outcome.ok) {
      return err(createStorageFsError(targetPath, operation, outcome.error));
    }
    return { ok: true, value: undefined };
  }

  read(path: RelativeNotePath, signal?: AbortSignal): Promise<Result<string, FsError>> {
    return this.#inner.read(path, signal);
  }

  write(
    path: RelativeNotePath,
    content: string,
    signal?: AbortSignal,
  ): Promise<Result<void, FsError>> {
    return this.#enqueue(async () => {
      const previous = await this.#inner.read(path);
      const result = await this.#inner.write(path, content, signal);
      if (!result.ok) {
        return result;
      }
      const snapshot = await this.#snapshot();
      const persisted = this.#persistSnapshot(snapshot, path, "write");
      if (!persisted.ok) {
        if (previous.ok) {
          await this.#inner.write(path, previous.value);
        } else {
          await this.#inner.delete(path);
        }
        return persisted;
      }
      return result;
    });
  }

  delete(path: RelativeNotePath, signal?: AbortSignal): Promise<Result<void, FsError>> {
    return this.#enqueue(async () => {
      const previous = await this.#inner.read(path);
      const result = await this.#inner.delete(path, signal);
      if (!result.ok) {
        return result;
      }
      const snapshot = await this.#snapshot();
      const persisted = this.#persistSnapshot(snapshot, path, "delete");
      if (!persisted.ok) {
        if (previous.ok) {
          await this.#inner.write(path, previous.value);
        }
        return persisted;
      }
      return result;
    });
  }

  move(
    from: RelativeNotePath,
    to: RelativeNotePath,
    signal?: AbortSignal,
  ): Promise<Result<void, FsError>> {
    return this.#enqueue(async () => {
      const previousTo = await this.#inner.read(to);
      const result = await this.#inner.move(from, to, signal);
      if (!result.ok) {
        return result;
      }
      const snapshot = await this.#snapshot();
      const persisted = this.#persistSnapshot(snapshot, to, "move");
      if (!persisted.ok) {
        await this.#inner.move(to, from);
        if (previousTo.ok) {
          await this.#inner.write(to, previousTo.value);
        }
        return persisted;
      }
      return result;
    });
  }

  list(signal?: AbortSignal): Promise<Result<readonly RelativeNotePath[], FsError>> {
    return this.#inner.list(signal);
  }

  stat(path: RelativeNotePath, signal?: AbortSignal): Promise<Result<FileStat, FsError>> {
    return this.#inner.stat(path, signal);
  }

  hash(content: string): Promise<string> {
    return this.#inner.hash(content);
  }
}

const parseStoredMeta = (raw: string | null): SerializedMeta => {
  if (!raw) {
    return { deviceState: null, notes: [] };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { deviceState: null, notes: [] };
    }
    const rawDeviceState = "deviceState" in parsed ? parsed.deviceState : null;
    const deviceParsed = DeviceStateSchema.safeParse(rawDeviceState);
    const notes: NoteMeta[] = [];
    const rawNotes = "notes" in parsed ? parsed.notes : null;
    if (Array.isArray(rawNotes)) {
      for (const item of rawNotes) {
        const noteParsed = NoteMetaSchema.safeParse(item);
        if (noteParsed.success) {
          const data = noteParsed.data;
          notes.push({
            noteId: data.noteId,
            path: data.path,
            ...(data.lastSyncedPath !== undefined ? { lastSyncedPath: data.lastSyncedPath } : {}),
            lastSyncedRev: data.lastSyncedRev,
            lastSyncedHash: data.lastSyncedHash,
            lastLocalHash: data.lastLocalHash,
            deleted: data.deleted,
            baseSnapshot: data.baseSnapshot,
            ...(data.conflictBaseSnapshot !== undefined
              ? { conflictBaseSnapshot: data.conflictBaseSnapshot }
              : {}),
          });
        }
      }
    }
    return {
      deviceState: deviceParsed.success ? deviceParsed.data : null,
      notes,
    };
  } catch (_error) {
    return { deviceState: null, notes: [] };
  }
};

export class BrowserMetaStore implements MetaStore {
  readonly #inner = new InMemoryMetaStore();
  readonly #storage: StorageLike | null;
  readonly #storageKey: string;
  readonly #ready: Promise<void>;
  #queue: Promise<void> = Promise.resolve();

  constructor(options?: {
    readonly storage?: StorageLike | null | undefined;
    readonly storageKey?: string | undefined;
  }) {
    this.#storage = options?.storage === undefined ? getDefaultStorage() : options.storage;
    this.#storageKey = options?.storageKey ?? WEB_META_STORAGE_KEY;
    const initial = parseStoredMeta(safeGetItem(this.#storage, this.#storageKey));
    this.#ready = this.#hydrate(initial);
  }

  #enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(async () => {
      await this.#ready;
      return operation();
    });
    this.#queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async #hydrate(initial: SerializedMeta): Promise<void> {
    if (initial.deviceState) {
      await this.#inner.saveDeviceState(initial.deviceState);
    }
    for (const meta of initial.notes) {
      await this.#inner.saveNoteMeta(meta);
    }
  }

  async getDeviceState(): Promise<DeviceState | null> {
    await this.#ready;
    return this.#inner.getDeviceState();
  }

  saveDeviceState(state: DeviceState): Promise<void> {
    return this.#enqueue(async () => {
      const notes = await this.#inner.listNoteMeta();
      this.#persistPayload({ deviceState: state, notes });
      await this.#inner.saveDeviceState(state);
    });
  }

  async getNoteMeta(noteId: NoteId): Promise<NoteMeta | null> {
    await this.#ready;
    return this.#inner.getNoteMeta(noteId);
  }

  async listNoteMeta(): Promise<readonly NoteMeta[]> {
    await this.#ready;
    return this.#inner.listNoteMeta();
  }

  saveNoteMeta(meta: NoteMeta): Promise<void> {
    return this.#enqueue(async () => {
      const [deviceState, existing] = await Promise.all([
        this.#inner.getDeviceState(),
        this.#inner.listNoteMeta(),
      ]);
      const notes = [...existing.filter((item) => item.noteId !== meta.noteId), meta];
      this.#persistPayload({ deviceState, notes });
      await this.#inner.saveNoteMeta(meta);
    });
  }

  deleteNoteMeta(noteId: NoteId): Promise<void> {
    return this.#enqueue(async () => {
      const [deviceState, existing] = await Promise.all([
        this.#inner.getDeviceState(),
        this.#inner.listNoteMeta(),
      ]);
      const notes = existing.filter((item) => item.noteId !== noteId);
      this.#persistPayload({ deviceState, notes });
      await this.#inner.deleteNoteMeta(noteId);
    });
  }

  #persistPayload(payload: SerializedMeta): void {
    if (!this.#storage) {
      return;
    }
    const outcome = tryPersist(this.#storage, this.#storageKey, payload);
    if (!outcome.ok) {
      throw outcome.error instanceof Error
        ? outcome.error
        : new Error("Failed to persist browser metadata");
    }
  }
}
