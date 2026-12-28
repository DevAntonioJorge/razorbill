import type {
  ChangesResponse,
  DeleteNoteResponse,
  HealthResponse,
  NoteId,
  PutNoteRequest,
  PutNoteResponse,
  RelativeNotePath,
  Result,
} from "@razorbill/protocol";

import type { FsError, SyncError } from "./errors.ts";

export interface FileStat {
  readonly path: RelativeNotePath;
  readonly bytes: number;
  readonly mtimeMs: number;
}

export interface FileSystemAdapter {
  read(path: RelativeNotePath, signal?: AbortSignal): Promise<Result<string, FsError>>;
  write(
    path: RelativeNotePath,
    content: string,
    signal?: AbortSignal,
  ): Promise<Result<void, FsError>>;
  delete(path: RelativeNotePath, signal?: AbortSignal): Promise<Result<void, FsError>>;
  move(
    from: RelativeNotePath,
    to: RelativeNotePath,
    signal?: AbortSignal,
  ): Promise<Result<void, FsError>>;
  list(signal?: AbortSignal): Promise<Result<readonly RelativeNotePath[], FsError>>;
  stat(path: RelativeNotePath, signal?: AbortSignal): Promise<Result<FileStat, FsError>>;
  hash(content: string): Promise<string>;
}

export interface DeviceState {
  readonly serverUrl: string;
  readonly deviceId: string;
  readonly lastCursor: number;
}

export interface NoteMeta {
  readonly noteId: NoteId;
  readonly path: RelativeNotePath;
  readonly lastSyncedPath?: RelativeNotePath;
  readonly lastSyncedRev: number;
  readonly lastSyncedHash: string | null;
  readonly lastLocalHash: string | null;
  readonly deleted: boolean;
  readonly baseSnapshot: string | null;
  readonly conflictBaseSnapshot?: string | null;
}

export interface MetaStore {
  getDeviceState(): Promise<DeviceState | null>;
  saveDeviceState(state: DeviceState): Promise<void>;
  getNoteMeta(noteId: NoteId): Promise<NoteMeta | null>;
  listNoteMeta(): Promise<readonly NoteMeta[]>;
  saveNoteMeta(meta: NoteMeta): Promise<void>;
  deleteNoteMeta(noteId: NoteId): Promise<void>;
}

export interface SyncTransport {
  health(signal?: AbortSignal): Promise<Result<HealthResponse, SyncError>>;
  putNote(
    noteId: NoteId,
    request: PutNoteRequest,
    signal?: AbortSignal,
  ): Promise<Result<PutNoteResponse, SyncError>>;
  deleteNote(
    noteId: NoteId,
    baseRev: number,
    signal?: AbortSignal,
  ): Promise<Result<DeleteNoteResponse, SyncError>>;
  getChanges(
    since: number,
    limit: number,
    signal?: AbortSignal,
  ): Promise<Result<ChangesResponse, SyncError>>;
}

export interface Clock {
  nowMs(): number;
}
