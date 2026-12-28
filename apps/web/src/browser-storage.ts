import {
  InMemoryFileSystemAdapter,
  InMemoryMetaStore,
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

const readJsonRecord = (storage: StorageLike | null, key: string): Record<string, string> => {
  if (!storage) {
    return {};
  }
  const raw = storage.getItem(key);
  if (!raw) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, string> = {};
    for (const [entryKey, entryValue] of Object.entries(parsed)) {
      if (typeof entryValue === "string") {
        out[entryKey] = entryValue;
      }
    }
    return out;
  } catch (_error) {
    return {};
  }
};

const persistSafe = (storage: StorageLike | null, key: string, payload: unknown): void => {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(key, JSON.stringify(payload));
  } catch (_error) {
    // Ignore quota or privacy-mode storage errors; in-memory state stays authoritative.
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
    "- [ ] Connect a self-hosted `razorbill-sync` server (optional)",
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

  constructor(options?: {
    readonly clock?: Clock | undefined;
    readonly storage?: StorageLike | null | undefined;
    readonly storageKey?: string | undefined;
    readonly seedIfEmpty?: Readonly<Record<string, string>> | undefined;
  }) {
    this.#storage = options?.storage === undefined ? getDefaultStorage() : options.storage;
    this.#storageKey = options?.storageKey ?? WEB_VAULT_STORAGE_KEY;
    const stored = readJsonRecord(this.#storage, this.#storageKey);
    const hasStored = Object.keys(stored).length > 0;
    const initialFiles = hasStored ? stored : (options?.seedIfEmpty ?? {});
    this.#inner = new InMemoryFileSystemAdapter({
      ...(options?.clock ? { clock: options.clock } : {}),
      initialFiles,
    });
    if (!hasStored && Object.keys(initialFiles).length > 0) {
      persistSafe(this.#storage, this.#storageKey, initialFiles);
    }
  }

  read(path: RelativeNotePath, signal?: AbortSignal): Promise<Result<string, FsError>> {
    return this.#inner.read(path, signal);
  }

  async write(
    path: RelativeNotePath,
    content: string,
    signal?: AbortSignal,
  ): Promise<Result<void, FsError>> {
    const result = await this.#inner.write(path, content, signal);
    if (result.ok) {
      await this.#persist();
    }
    return result;
  }

  async delete(path: RelativeNotePath, signal?: AbortSignal): Promise<Result<void, FsError>> {
    const result = await this.#inner.delete(path, signal);
    if (result.ok) {
      await this.#persist();
    }
    return result;
  }

  async move(
    from: RelativeNotePath,
    to: RelativeNotePath,
    signal?: AbortSignal,
  ): Promise<Result<void, FsError>> {
    const result = await this.#inner.move(from, to, signal);
    if (result.ok) {
      await this.#persist();
    }
    return result;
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

  async #persist(): Promise<void> {
    if (!this.#storage) {
      return;
    }
    const listResult = await this.#inner.list();
    if (!listResult.ok) {
      return;
    }
    const snapshot: Record<string, string> = {};
    for (const notePath of listResult.value) {
      const readResult = await this.#inner.read(notePath);
      if (readResult.ok) {
        snapshot[notePath] = readResult.value;
      }
    }
    persistSafe(this.#storage, this.#storageKey, snapshot);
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

  constructor(options?: {
    readonly storage?: StorageLike | null | undefined;
    readonly storageKey?: string | undefined;
  }) {
    this.#storage = options?.storage === undefined ? getDefaultStorage() : options.storage;
    this.#storageKey = options?.storageKey ?? WEB_META_STORAGE_KEY;
    const initial = parseStoredMeta(this.#storage?.getItem(this.#storageKey) ?? null);
    this.#ready = this.#hydrate(initial);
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

  async saveDeviceState(state: DeviceState): Promise<void> {
    await this.#ready;
    await this.#inner.saveDeviceState(state);
    await this.#persist();
  }

  async getNoteMeta(noteId: NoteId): Promise<NoteMeta | null> {
    await this.#ready;
    return this.#inner.getNoteMeta(noteId);
  }

  async listNoteMeta(): Promise<readonly NoteMeta[]> {
    await this.#ready;
    return this.#inner.listNoteMeta();
  }

  async saveNoteMeta(meta: NoteMeta): Promise<void> {
    await this.#ready;
    await this.#inner.saveNoteMeta(meta);
    await this.#persist();
  }

  async deleteNoteMeta(noteId: NoteId): Promise<void> {
    await this.#ready;
    await this.#inner.deleteNoteMeta(noteId);
    await this.#persist();
  }

  async #persist(): Promise<void> {
    if (!this.#storage) {
      return;
    }
    const [deviceState, notes] = await Promise.all([
      this.#inner.getDeviceState(),
      this.#inner.listNoteMeta(),
    ]);
    const payload: SerializedMeta = { deviceState, notes };
    persistSafe(this.#storage, this.#storageKey, payload);
  }
}
