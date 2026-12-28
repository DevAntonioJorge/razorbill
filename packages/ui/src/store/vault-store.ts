import {
  LocalIndex,
  SyncEngine,
  getNoteBasename,
  getNoteDirectory,
  normalizeNoteKey,
  normalizeTag,
  parseMarkdown,
  rewriteWikilinksForRename,
  stripMarkdownExtension,
  validateRelativeNotePath,
  type BacklinkEntry,
  type Clock,
  type CoreError,
  type DeviceState,
  type FileSystemAdapter,
  type MetaStore,
  type NoteMeta,
  type ParsedWikilink,
  type SearchOptions,
  type SearchResult,
  type SyncSummary,
  type SyncTransport,
  type TagCount,
} from "@razorbill/core";
import { err, ok, type NoteId, type RelativeNotePath, type Result } from "@razorbill/protocol";
import { create } from "zustand";

import type { EditorViewMode } from "../components/ModeToggle.tsx";
import type { SyncBadgeState } from "../components/SyncBadge.tsx";
import { applyThemeToDocument, type NoteFont, type ThemeMode } from "../theme.ts";

export type ConflictCopyResolution = "keep-remote" | "keep-local" | "keep-both";

export interface VaultNoteRecord {
  readonly noteId: NoteId;
  readonly path: RelativeNotePath;
  readonly content: string;
  readonly meta: NoteMeta;
  readonly isConflictCopy: boolean;
}

export interface VaultStoreDeps {
  readonly fs: FileSystemAdapter;
  readonly meta: MetaStore;
  readonly transport?: SyncTransport | null | undefined;
  readonly clock: Clock;
  readonly serverUrl?: string | undefined;
  readonly deviceId?: string | undefined;
  readonly generateNoteId?: (() => NoteId) | undefined;
  readonly applyTheme?: ((theme: ThemeMode, noteFont: NoteFont) => void) | undefined;
}

export interface ConfigureSyncInput {
  readonly serverUrl: string;
  readonly deviceId?: string | undefined;
  readonly transport?: SyncTransport | null | undefined;
}

export interface RenameNoteOptions {
  readonly rewriteWikilinks?: boolean | undefined;
}

export interface VaultStoreState {
  readonly notes: Readonly<Record<NoteId, VaultNoteRecord>>;
  readonly noteMetas: readonly NoteMeta[];
  readonly activeNoteId: NoteId | null;
  readonly activeNoteContent: string;
  readonly activeNotePath: RelativeNotePath | null;
  readonly folders: readonly string[];
  readonly favorites: readonly NoteId[];
  readonly index: LocalIndex;
  readonly indexVersion: number;
  readonly editorMode: EditorViewMode;
  readonly themeMode: ThemeMode;
  readonly noteFont: NoteFont;
  readonly selectedTag: string | null;
  readonly searchQuery: string;
  readonly searchResults: readonly SearchResult[];
  readonly syncState: SyncBadgeState;
  readonly syncMessage: string | null;
  readonly lastError: CoreError | null;
  readonly conflicts: readonly RelativeNotePath[];
  readonly deviceState: DeviceState | null;
  readonly isLoading: boolean;

  loadVault(signal?: AbortSignal): Promise<Result<void, CoreError>>;
  openNote(noteId: NoteId, signal?: AbortSignal): Promise<Result<string, CoreError>>;
  createNote(
    path: RelativeNotePath,
    content?: string,
    signal?: AbortSignal,
  ): Promise<Result<NoteId, CoreError>>;
  createDailyNote(
    date?: Date,
    folder?: string,
    signal?: AbortSignal,
  ): Promise<Result<NoteId, CoreError>>;
  createFolder(folderPath: string): void;
  updateNoteContent(
    noteId: NoteId,
    content: string,
    signal?: AbortSignal,
  ): Promise<Result<void, CoreError>>;
  countWikilinksToUpdate(oldPath: RelativeNotePath): number;
  renameNote(
    noteId: NoteId,
    newPath: RelativeNotePath,
    options?: RenameNoteOptions,
    signal?: AbortSignal,
  ): Promise<Result<{ readonly updatedNotes: number }, CoreError>>;
  moveNote(
    noteId: NoteId,
    targetFolder: string,
    signal?: AbortSignal,
  ): Promise<Result<{ readonly updatedNotes: number }, CoreError>>;
  deleteNote(noteId: NoteId, signal?: AbortSignal): Promise<Result<void, CoreError>>;
  toggleFavorite(noteId: NoteId): void;
  setEditorMode(mode: EditorViewMode): void;
  setThemeMode(mode: ThemeMode): void;
  setNoteFont(font: NoteFont): void;
  setSelectedTag(tag: string | null): void;
  searchNotes(query: string, options?: SearchOptions): readonly SearchResult[];
  getBacklinks(pathOrKey: string): readonly BacklinkEntry[];
  getOutgoingLinks(noteId: NoteId): readonly ParsedWikilink[];
  getTags(): readonly TagCount[];
  resolveWikilink(target: string): NoteId | null;
  setTransport(transport: SyncTransport | null): void;
  configureSync(input: ConfigureSyncInput): Promise<void>;
  syncNow(signal?: AbortSignal): Promise<Result<SyncSummary, CoreError>>;
  resolveConflictCopy(
    conflictPath: RelativeNotePath,
    resolution: ConflictCopyResolution,
    targetPath?: RelativeNotePath,
    signal?: AbortSignal,
  ): Promise<Result<void, CoreError>>;
}

const CONFLICT_COPY_RE = / \(conflict \d{4}-\d{2}-\d{2} \d{4} [^)]+\)(?: \d+)?\.md$/i;
const DEFAULT_DEVICE_ID = "device-local";
const DEFAULT_SERVER_URL = "in-memory";

const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const defaultGenerateNoteId = (): NoteId => {
  const randomUuid = globalThis.crypto?.randomUUID?.bind(globalThis.crypto);
  if (randomUuid) {
    return randomUuid();
  }
  return `note-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

export const isConflictCopyPath = (path: string): boolean => CONFLICT_COPY_RE.test(path);

export const getOriginalPathFromConflictCopy = (
  conflictPath: RelativeNotePath,
): RelativeNotePath | null => {
  if (!isConflictCopyPath(conflictPath)) {
    return null;
  }
  return conflictPath.replace(CONFLICT_COPY_RE, ".md");
};

const collectAncestors = (path: string, target: Set<string>): void => {
  const trimmed = path.trim().replace(/^\/+|\/+$/g, "");
  if (trimmed.length === 0) return;
  const segments = trimmed.split("/");
  let current = "";
  for (const segment of segments) {
    if (segment.length === 0) continue;
    current = current.length === 0 ? segment : `${current}/${segment}`;
    target.add(current);
  }
};

const deriveFolders = (
  notes: Readonly<Record<NoteId, VaultNoteRecord>>,
  explicitFolders: ReadonlySet<string>,
): readonly string[] => {
  const folders = new Set<string>(explicitFolders);
  for (const note of Object.values(notes)) {
    const dir = getNoteDirectory(note.path);
    if (dir.length > 0) {
      collectAncestors(dir, folders);
    }
  }
  return Array.from(folders).sort(compareStrings);
};

const deriveConflicts = (
  notes: Readonly<Record<NoteId, VaultNoteRecord>>,
): readonly RelativeNotePath[] =>
  Object.values(notes)
    .filter((note) => note.isConflictCopy)
    .map((note) => note.path)
    .sort(compareStrings);

const formatUtcDate = (date: Date): string => {
  const year = String(date.getUTCFullYear()).padStart(4, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const runSearch = (
  index: LocalIndex,
  query: string,
  tag: string | null,
  limit?: number,
): readonly SearchResult[] => {
  if (query.trim().length === 0 && tag === null) {
    return [];
  }
  const options: SearchOptions = {
    ...(tag !== null ? { tag } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
  return index.search(query, options);
};

const formatCopyPath = (
  originalPath: RelativeNotePath,
  existingPaths: ReadonlySet<string>,
): RelativeNotePath => {
  const dir = getNoteDirectory(originalPath);
  const baseName = stripMarkdownExtension(getNoteBasename(originalPath));
  const makePath = (suffix: string): RelativeNotePath =>
    dir.length > 0 ? `${dir}/${baseName}${suffix}.md` : `${baseName}${suffix}.md`;

  const first = makePath(" (copy)");
  if (!existingPaths.has(first)) {
    return first;
  }

  let attempt = 2;
  while (existingPaths.has(makePath(` (copy ${String(attempt)})`))) {
    attempt += 1;
  }
  return makePath(` (copy ${String(attempt)})`);
};

export const createVaultStore = (deps: VaultStoreDeps) => {
  const { fs, meta, clock } = deps;
  const generateNoteId = deps.generateNoteId ?? defaultGenerateNoteId;
  const applyTheme = deps.applyTheme ?? applyThemeToDocument;
  let currentTransport: SyncTransport | null = deps.transport ?? null;
  let currentServerUrl: string = deps.serverUrl ?? DEFAULT_SERVER_URL;
  let currentDeviceId: string = deps.deviceId ?? DEFAULT_DEVICE_ID;
  const explicitFolders = new Set<string>();
  const noteWriteSeq = new Map<NoteId, number>();
  const noteWriteQueue = new Map<NoteId, Promise<void>>();

  const computeSyncState = (
    conflicts: readonly RelativeNotePath[],
    fallback: SyncBadgeState = "online",
  ): SyncBadgeState => {
    if (!currentTransport) return "offline";
    if (conflicts.length > 0) return "conflict";
    return fallback;
  };

  return create<VaultStoreState>((set, get) => ({
    notes: {},
    noteMetas: [],
    activeNoteId: null,
    activeNoteContent: "",
    activeNotePath: null,
    folders: [],
    favorites: [],
    index: new LocalIndex(),
    indexVersion: 0,
    editorMode: "live",
    themeMode: "system",
    noteFont: "sans",
    selectedTag: null,
    searchQuery: "",
    searchResults: [],
    syncState: currentTransport ? "online" : "offline",
    syncMessage: null,
    lastError: null,
    conflicts: [],
    deviceState: null,
    isLoading: false,

    async loadVault(signal) {
      set({ isLoading: true, lastError: null });

      const listResult = await fs.list(signal);
      if (!listResult.ok) {
        set({ isLoading: false, lastError: listResult.error });
        return listResult;
      }

      const [existingMetas, deviceState] = await Promise.all([
        meta.listNoteMeta(),
        meta.getDeviceState(),
      ]);

      const activeMetaByPath = new Map<RelativeNotePath, NoteMeta>();
      for (const noteMeta of existingMetas) {
        if (!noteMeta.deleted) {
          activeMetaByPath.set(noteMeta.path, noteMeta);
        }
      }

      const nextNotes: Record<NoteId, VaultNoteRecord> = {};
      const nextIndex = new LocalIndex();

      for (const path of listResult.value) {
        const readResult = await fs.read(path, signal);
        if (!readResult.ok) {
          set({ isLoading: false, lastError: readResult.error });
          return readResult;
        }

        const content = readResult.value;
        const hash = await fs.hash(content);
        let noteMeta = activeMetaByPath.get(path);

        if (!noteMeta) {
          noteMeta = {
            noteId: generateNoteId(),
            path,
            lastSyncedRev: 0,
            lastSyncedHash: null,
            lastLocalHash: hash,
            deleted: false,
            baseSnapshot: null,
          };
          await meta.saveNoteMeta(noteMeta);
        } else if (noteMeta.lastLocalHash !== hash) {
          noteMeta = {
            ...noteMeta,
            lastLocalHash: hash,
          };
          await meta.saveNoteMeta(noteMeta);
        }

        nextNotes[noteMeta.noteId] = {
          noteId: noteMeta.noteId,
          path,
          content,
          meta: noteMeta,
          isConflictCopy: isConflictCopyPath(path),
        };
        nextIndex.upsert({ noteId: noteMeta.noteId, path, content });
      }

      const allMetas = await meta.listNoteMeta();
      const sortedMetas = [...allMetas].sort((a, b) => compareStrings(a.path, b.path));
      const folders = deriveFolders(nextNotes, explicitFolders);
      const conflicts = deriveConflicts(nextNotes);
      const prev = get();
      const activeRecord = prev.activeNoteId !== null ? nextNotes[prev.activeNoteId] : undefined;
      const nextFavorites = prev.favorites.filter((id) => nextNotes[id] !== undefined);
      const nextSearchResults = runSearch(nextIndex, prev.searchQuery, prev.selectedTag);

      if (deviceState) {
        currentServerUrl = deviceState.serverUrl;
        currentDeviceId = deviceState.deviceId;
      }

      set({
        notes: nextNotes,
        noteMetas: sortedMetas,
        activeNoteId: activeRecord ? activeRecord.noteId : null,
        activeNoteContent: activeRecord ? activeRecord.content : "",
        activeNotePath: activeRecord ? activeRecord.path : null,
        folders,
        favorites: nextFavorites,
        index: nextIndex,
        indexVersion: prev.indexVersion + 1,
        searchResults: nextSearchResults,
        conflicts,
        deviceState,
        syncState: computeSyncState(conflicts, prev.syncState === "error" ? "error" : "online"),
        isLoading: false,
      });

      return ok(undefined);
    },

    async openNote(noteId, signal) {
      const current = get();
      const cached = current.notes[noteId];
      const noteMeta = cached?.meta ?? (await meta.getNoteMeta(noteId));
      if (!noteMeta || noteMeta.deleted) {
        return err({
          _tag: "NotFoundError",
          target: noteId,
          message: `Note "${noteId}" not found`,
        });
      }

      const readResult = await fs.read(noteMeta.path, signal);
      if (!readResult.ok) {
        return readResult;
      }

      const content = readResult.value;
      const updatedRecord: VaultNoteRecord = {
        noteId,
        path: noteMeta.path,
        content,
        meta: noteMeta,
        isConflictCopy: isConflictCopyPath(noteMeta.path),
      };

      set((state) => ({
        notes: { ...state.notes, [noteId]: updatedRecord },
        activeNoteId: noteId,
        activeNoteContent: content,
        activeNotePath: noteMeta.path,
      }));

      return ok(content);
    },

    async createNote(path, content = "", signal) {
      const validResult = validateRelativeNotePath(path, "create");
      if (!validResult.ok) {
        return validResult;
      }
      const validPath = validResult.value;

      const existing = Object.values(get().notes).find(
        (note) => normalizeNoteKey(note.path) === normalizeNoteKey(validPath),
      );
      if (existing) {
        return err({
          _tag: "FsError",
          path: validPath,
          operation: "create",
          message: `Note "${validPath}" already exists`,
        });
      }

      const writeResult = await fs.write(validPath, content, signal);
      if (!writeResult.ok) {
        return writeResult;
      }

      const hash = await fs.hash(content);
      const noteId = generateNoteId();
      const noteMeta: NoteMeta = {
        noteId,
        path: validPath,
        lastSyncedRev: 0,
        lastSyncedHash: null,
        lastLocalHash: hash,
        deleted: false,
        baseSnapshot: null,
      };
      await meta.saveNoteMeta(noteMeta);

      const state = get();
      state.index.upsert({ noteId, path: validPath, content });
      const nextNotes: Record<NoteId, VaultNoteRecord> = {
        ...state.notes,
        [noteId]: {
          noteId,
          path: validPath,
          content,
          meta: noteMeta,
          isConflictCopy: isConflictCopyPath(validPath),
        },
      };
      const allMetas = await meta.listNoteMeta();
      const folders = deriveFolders(nextNotes, explicitFolders);
      const conflicts = deriveConflicts(nextNotes);
      const searchResults = runSearch(state.index, state.searchQuery, state.selectedTag);

      set({
        notes: nextNotes,
        noteMetas: [...allMetas].sort((a, b) => compareStrings(a.path, b.path)),
        activeNoteId: noteId,
        activeNoteContent: content,
        activeNotePath: validPath,
        folders,
        conflicts,
        syncState: computeSyncState(conflicts, state.syncState === "error" ? "error" : "online"),
        indexVersion: state.indexVersion + 1,
        searchResults,
      });

      return ok(noteId);
    },

    async createDailyNote(date, folder = "daily", signal) {
      const targetDate = date ?? new Date(clock.nowMs());
      const isoDate = formatUtcDate(targetDate);
      const cleanFolder = folder.trim().replace(/^\/+|\/+$/g, "");
      const path = cleanFolder.length > 0 ? `${cleanFolder}/${isoDate}.md` : `${isoDate}.md`;

      const existing = Object.values(get().notes).find(
        (note) => normalizeNoteKey(note.path) === normalizeNoteKey(path),
      );
      if (existing) {
        const openResult = await get().openNote(existing.noteId, signal);
        if (!openResult.ok) {
          return openResult;
        }
        return ok(existing.noteId);
      }

      return get().createNote(path, `# ${isoDate}\n\n`, signal);
    },

    createFolder(folderPath) {
      collectAncestors(folderPath, explicitFolders);
      set((state) => ({
        folders: deriveFolders(state.notes, explicitFolders),
      }));
    },

    async updateNoteContent(noteId, content, signal) {
      const state = get();
      const record = state.notes[noteId];
      if (!record) {
        return err({
          _tag: "NotFoundError",
          target: noteId,
          message: `Note "${noteId}" not found`,
        });
      }

      const seq = (noteWriteSeq.get(noteId) ?? 0) + 1;
      noteWriteSeq.set(noteId, seq);

      // Optimistic immediate update so concurrent keystrokes never drop characters.
      state.index.upsert({ noteId, path: record.path, content });
      set((prev) => {
        const currentRecord = prev.notes[noteId];
        if (!currentRecord) {
          return {};
        }
        return {
          notes: {
            ...prev.notes,
            [noteId]: {
              ...currentRecord,
              content,
            },
          },
          activeNoteContent: prev.activeNoteId === noteId ? content : prev.activeNoteContent,
          indexVersion: prev.indexVersion + 1,
          searchResults: runSearch(prev.index, prev.searchQuery, prev.selectedTag),
        };
      });

      const prevTask = noteWriteQueue.get(noteId) ?? Promise.resolve();
      let result: Result<void, CoreError> = ok(undefined);

      const task = prevTask
        .catch(() => undefined)
        .then(async () => {
          const latest = get().notes[noteId];
          if (!latest) {
            result = err({
              _tag: "NotFoundError",
              target: noteId,
              message: `Note "${noteId}" not found`,
            });
            return;
          }

          const writeResult = await fs.write(latest.path, content, signal);
          if (!writeResult.ok) {
            result = writeResult;
            return;
          }

          const hash = await fs.hash(content);
          const currentBeforeSave = get().notes[noteId];
          const baseMeta = currentBeforeSave?.meta ?? latest.meta;
          const nextMeta: NoteMeta = {
            ...baseMeta,
            lastLocalHash: hash,
          };
          await meta.saveNoteMeta(nextMeta);

          const allMetas = await meta.listNoteMeta();
          const sortedMetas = [...allMetas].sort((a, b) => compareStrings(a.path, b.path));
          const isLatestSeq = noteWriteSeq.get(noteId) === seq;

          set((prev) => {
            const currentRecord = prev.notes[noteId];
            if (!currentRecord) {
              return { noteMetas: sortedMetas };
            }
            const nextRecord: VaultNoteRecord = isLatestSeq
              ? { ...currentRecord, content, meta: nextMeta }
              : { ...currentRecord, meta: nextMeta };
            return {
              notes: { ...prev.notes, [noteId]: nextRecord },
              noteMetas: sortedMetas,
              activeNoteContent:
                isLatestSeq && prev.activeNoteId === noteId ? content : prev.activeNoteContent,
            };
          });
        });

      noteWriteQueue.set(noteId, task);
      await task;
      if (noteWriteQueue.get(noteId) === task) {
        noteWriteQueue.delete(noteId);
      }

      return result;
    },

    countWikilinksToUpdate(oldPath) {
      const oldFullKey = normalizeNoteKey(oldPath);
      const oldBasenameKey = normalizeNoteKey(getNoteBasename(oldPath));
      let count = 0;

      for (const note of Object.values(get().notes)) {
        const { wikilinks } = parseMarkdown(note.content);
        for (const link of wikilinks) {
          const isFullMatch = link.normalizedKey === oldFullKey;
          const isBasenameMatch =
            !link.target.includes("/") && link.normalizedKey === oldBasenameKey;
          if (isFullMatch || isBasenameMatch) {
            count += 1;
          }
        }
      }

      return count;
    },

    async renameNote(noteId, newPath, options, signal) {
      const validResult = validateRelativeNotePath(newPath, "rename");
      if (!validResult.ok) {
        return validResult;
      }
      const validNewPath = validResult.value;

      const state = get();
      const record = state.notes[noteId];
      if (!record) {
        return err({
          _tag: "NotFoundError",
          target: noteId,
          message: `Note "${noteId}" not found`,
        });
      }

      const oldPath = record.path;
      if (oldPath === validNewPath) {
        return ok({ updatedNotes: 0 });
      }

      const existingTarget = Object.values(state.notes).find(
        (note) =>
          note.noteId !== noteId && normalizeNoteKey(note.path) === normalizeNoteKey(validNewPath),
      );
      if (existingTarget) {
        return err({
          _tag: "FsError",
          path: validNewPath,
          operation: "move",
          message: "A note already exists at that path",
        });
      }

      const moveResult = await fs.move(oldPath, validNewPath, signal);
      if (!moveResult.ok) {
        return moveResult;
      }

      const movedMeta: NoteMeta =
        record.meta.lastSyncedRev > 0
          ? {
              ...record.meta,
              path: validNewPath,
              lastSyncedPath: record.meta.lastSyncedPath ?? oldPath,
            }
          : {
              ...record.meta,
              path: validNewPath,
            };
      await meta.saveNoteMeta(movedMeta);

      const nextNotes: Record<NoteId, VaultNoteRecord> = {
        ...state.notes,
        [noteId]: {
          ...record,
          path: validNewPath,
          meta: movedMeta,
          isConflictCopy: isConflictCopyPath(validNewPath),
        },
      };

      const shouldRewrite = options?.rewriteWikilinks ?? true;
      let updatedNotes = 0;

      if (shouldRewrite) {
        for (const candidate of Object.values(nextNotes)) {
          const rewritten = rewriteWikilinksForRename(candidate.content, oldPath, validNewPath);
          if (rewritten === candidate.content) {
            continue;
          }

          const writeResult = await fs.write(candidate.path, rewritten, signal);
          if (!writeResult.ok) {
            return writeResult;
          }

          const nextHash = await fs.hash(rewritten);
          const updatedMeta: NoteMeta = {
            ...candidate.meta,
            lastLocalHash: nextHash,
          };
          await meta.saveNoteMeta(updatedMeta);

          nextNotes[candidate.noteId] = {
            ...candidate,
            content: rewritten,
            meta: updatedMeta,
          };
          state.index.upsert({
            noteId: candidate.noteId,
            path: candidate.path,
            content: rewritten,
          });
          updatedNotes += 1;
        }
      }

      const finalMoved = nextNotes[noteId];
      if (finalMoved) {
        state.index.upsert({
          noteId: finalMoved.noteId,
          path: finalMoved.path,
          content: finalMoved.content,
        });
      }

      const allMetas = await meta.listNoteMeta();
      const folders = deriveFolders(nextNotes, explicitFolders);
      const conflicts = deriveConflicts(nextNotes);
      const activeRecord = state.activeNoteId !== null ? nextNotes[state.activeNoteId] : undefined;
      const nextSearchResults = runSearch(state.index, state.searchQuery, state.selectedTag);

      set({
        notes: nextNotes,
        noteMetas: [...allMetas].sort((a, b) => compareStrings(a.path, b.path)),
        activeNotePath: activeRecord ? activeRecord.path : null,
        activeNoteContent: activeRecord ? activeRecord.content : "",
        folders,
        conflicts,
        syncState: computeSyncState(conflicts, state.syncState === "error" ? "error" : "online"),
        indexVersion: state.indexVersion + 1,
        searchResults: nextSearchResults,
      });

      return ok({ updatedNotes });
    },

    async moveNote(noteId, targetFolder, signal) {
      const record = get().notes[noteId];
      if (!record) {
        return err({
          _tag: "NotFoundError",
          target: noteId,
          message: `Note "${noteId}" not found`,
        });
      }
      const filename = `${getNoteBasename(record.path)}.md`;
      const cleanFolder = targetFolder.trim().replace(/^\/+|\/+$/g, "");
      const nextPath = cleanFolder.length > 0 ? `${cleanFolder}/${filename}` : filename;
      return get().renameNote(noteId, nextPath, { rewriteWikilinks: true }, signal);
    },

    async deleteNote(noteId, signal) {
      const existingMeta = await meta.getNoteMeta(noteId);
      if (!existingMeta || existingMeta.deleted) {
        return err({
          _tag: "NotFoundError",
          target: noteId,
          message: `Note "${noteId}" not found`,
        });
      }

      const deleteResult = await fs.delete(existingMeta.path, signal);
      if (!deleteResult.ok) {
        return deleteResult;
      }

      if (existingMeta.lastSyncedRev === 0) {
        await meta.deleteNoteMeta(noteId);
      } else {
        await meta.saveNoteMeta({
          ...existingMeta,
          deleted: true,
          lastLocalHash: null,
        });
      }

      const state = get();
      state.index.remove(noteId);

      const nextNotes: Record<NoteId, VaultNoteRecord> = {};
      for (const [id, record] of Object.entries(state.notes)) {
        if (id !== noteId) {
          nextNotes[id] = record;
        }
      }

      const allMetas = await meta.listNoteMeta();
      const folders = deriveFolders(nextNotes, explicitFolders);
      const conflicts = deriveConflicts(nextNotes);
      const nextFavorites = state.favorites.filter((id) => id !== noteId);
      const nextSearchResults = runSearch(state.index, state.searchQuery, state.selectedTag);
      const deletedActive = state.activeNoteId === noteId;

      set({
        notes: nextNotes,
        noteMetas: [...allMetas].sort((a, b) => compareStrings(a.path, b.path)),
        favorites: nextFavorites,
        activeNoteId: deletedActive ? null : state.activeNoteId,
        activeNoteContent: deletedActive ? "" : state.activeNoteContent,
        activeNotePath: deletedActive ? null : state.activeNotePath,
        folders,
        conflicts,
        syncState: computeSyncState(conflicts, state.syncState === "error" ? "error" : "online"),
        indexVersion: state.indexVersion + 1,
        searchResults: nextSearchResults,
      });

      return ok(undefined);
    },

    toggleFavorite(noteId) {
      set((state) => {
        const exists = state.favorites.includes(noteId);
        return {
          favorites: exists
            ? state.favorites.filter((id) => id !== noteId)
            : [...state.favorites, noteId],
        };
      });
    },

    setEditorMode(mode) {
      set({ editorMode: mode });
    },

    setThemeMode(mode) {
      applyTheme(mode, get().noteFont);
      set({ themeMode: mode });
    },

    setNoteFont(font) {
      applyTheme(get().themeMode, font);
      set({ noteFont: font });
    },

    setSelectedTag(tag) {
      const normalized = tag === null ? null : normalizeTag(tag);
      const state = get();
      const searchResults = runSearch(state.index, state.searchQuery, normalized);
      set({ selectedTag: normalized, searchResults });
    },

    searchNotes(query, options) {
      const state = get();
      const effectiveTag =
        options?.tag !== undefined ? normalizeTag(options.tag) : state.selectedTag;
      const results = runSearch(state.index, query, effectiveTag, options?.limit);
      set({ searchQuery: query, searchResults: results });
      return results;
    },

    getBacklinks(pathOrKey) {
      return get().index.getBacklinks(pathOrKey);
    },

    getOutgoingLinks(noteId) {
      return get().index.getOutgoingLinks(noteId);
    },

    getTags() {
      return get().index.getTags();
    },

    resolveWikilink(target) {
      return get().index.resolveWikilink(target);
    },

    setTransport(transport) {
      currentTransport = transport;
      set((state) => ({
        syncState: transport ? (state.conflicts.length > 0 ? "conflict" : "online") : "offline",
      }));
    },

    async configureSync(input) {
      currentServerUrl = input.serverUrl;
      if (input.deviceId !== undefined) {
        currentDeviceId = input.deviceId;
      }
      if (input.transport !== undefined) {
        currentTransport = input.transport;
      }

      const existing = await meta.getDeviceState();
      const nextDeviceState: DeviceState = {
        serverUrl: currentServerUrl,
        deviceId: currentDeviceId,
        lastCursor: existing?.lastCursor ?? 0,
      };
      await meta.saveDeviceState(nextDeviceState);

      set((state) => ({
        deviceState: nextDeviceState,
        syncState: computeSyncState(state.conflicts),
      }));
    },

    async syncNow(signal) {
      if (!currentTransport) {
        const offlineError: CoreError = {
          _tag: "NetworkError",
          message: "Sync transport is not configured",
        };
        set({
          syncState: "offline",
          syncMessage: "Offline",
          lastError: offlineError,
        });
        return err(offlineError);
      }

      set({ syncState: "syncing", syncMessage: "Syncing…", lastError: null });

      const engine = new SyncEngine({
        fs,
        meta,
        transport: currentTransport,
        clock,
        serverUrl: currentServerUrl,
        deviceId: currentDeviceId,
        generateNoteId,
      });

      const result = await engine.sync(signal);
      if (!result.ok) {
        set({
          syncState: "error",
          syncMessage: result.error.message,
          lastError: result.error,
        });
        return result;
      }

      const reloadResult = await get().loadVault(signal);
      if (!reloadResult.ok) {
        set({
          syncState: "error",
          syncMessage: reloadResult.error.message,
          lastError: reloadResult.error,
        });
        return reloadResult;
      }

      const conflicts = get().conflicts;
      if (conflicts.length > 0) {
        const count = conflicts.length;
        set({
          syncState: "conflict",
          syncMessage: `${String(count)} conflict ${count === 1 ? "copy" : "copies"} detected`,
          lastError: null,
        });
      } else {
        set({
          syncState: "online",
          syncMessage:
            result.value.pushed > 0 || result.value.pulled > 0 || result.value.deleted > 0
              ? `Synced r${String(result.value.cursor)}`
              : "Up to date",
          lastError: null,
        });
      }

      return result;
    },

    async resolveConflictCopy(conflictPath, resolution, targetPath, signal) {
      const state = get();
      const conflictNote = Object.values(state.notes).find((note) => note.path === conflictPath);
      if (!conflictNote) {
        return err({
          _tag: "NotFoundError",
          target: conflictPath,
          message: `Conflict Copy "${conflictPath}" not found`,
        });
      }

      if (resolution === "keep-remote") {
        return get().deleteNote(conflictNote.noteId, signal);
      }

      const resolvedOriginalPath = targetPath ?? getOriginalPathFromConflictCopy(conflictPath);
      if (!resolvedOriginalPath) {
        return err({
          _tag: "FsError",
          path: conflictPath,
          operation: "resolveConflictCopy",
          message: `Could not derive original path from Conflict Copy "${conflictPath}"`,
        });
      }

      if (resolution === "keep-both") {
        const existingPaths = new Set(Object.values(state.notes).map((note) => note.path));
        const copyPath = formatCopyPath(resolvedOriginalPath, existingPaths);
        const renameResult = await get().renameNote(
          conflictNote.noteId,
          copyPath,
          { rewriteWikilinks: false },
          signal,
        );
        return renameResult.ok ? ok(undefined) : renameResult;
      }

      // keep-local: overwrite original note if present (then delete copy), or promote copy.
      const originalNote = Object.values(state.notes).find(
        (note) => note.path === resolvedOriginalPath,
      );
      if (originalNote) {
        const updateResult = await get().updateNoteContent(
          originalNote.noteId,
          conflictNote.content,
          signal,
        );
        if (!updateResult.ok) {
          return updateResult;
        }
        return get().deleteNote(conflictNote.noteId, signal);
      }

      const renameResult = await get().renameNote(
        conflictNote.noteId,
        resolvedOriginalPath,
        { rewriteWikilinks: true },
        signal,
      );
      return renameResult.ok ? ok(undefined) : renameResult;
    },
  }));
};

export type VaultStore = ReturnType<typeof createVaultStore>;
