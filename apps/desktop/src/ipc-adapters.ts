import type {
  AbortedError,
  DeviceState,
  FileStat,
  FileSystemAdapter,
  FsError,
  MetaStore,
  NoteMeta,
} from "@razorbill/core";
import { err, type NoteId, type RelativeNotePath, type Result } from "@razorbill/protocol";

import type { DesktopBridge } from "./ipc-contract.ts";

const createAbortedFsError = (targetPath: string, operation: string): FsError => {
  const cause: AbortedError = {
    _tag: "AbortedError",
    message: "Operation aborted",
  };
  return {
    _tag: "FsError",
    path: targetPath,
    operation,
    message: "Operation aborted",
    cause,
  };
};

export class IpcFileSystemAdapter implements FileSystemAdapter {
  readonly #bridge: DesktopBridge;

  constructor(bridge: DesktopBridge) {
    this.#bridge = bridge;
  }

  read(path: RelativeNotePath, signal?: AbortSignal): Promise<Result<string, FsError>> {
    if (signal?.aborted) {
      return Promise.resolve(err(createAbortedFsError(path, "read")));
    }
    return this.#bridge.fs.read(path);
  }

  write(
    path: RelativeNotePath,
    content: string,
    signal?: AbortSignal,
  ): Promise<Result<void, FsError>> {
    if (signal?.aborted) {
      return Promise.resolve(err(createAbortedFsError(path, "write")));
    }
    return this.#bridge.fs.write(path, content);
  }

  delete(path: RelativeNotePath, signal?: AbortSignal): Promise<Result<void, FsError>> {
    if (signal?.aborted) {
      return Promise.resolve(err(createAbortedFsError(path, "delete")));
    }
    return this.#bridge.fs.delete(path);
  }

  move(
    from: RelativeNotePath,
    to: RelativeNotePath,
    signal?: AbortSignal,
  ): Promise<Result<void, FsError>> {
    if (signal?.aborted) {
      return Promise.resolve(err(createAbortedFsError(from, "move")));
    }
    return this.#bridge.fs.move(from, to);
  }

  list(signal?: AbortSignal): Promise<Result<readonly RelativeNotePath[], FsError>> {
    if (signal?.aborted) {
      return Promise.resolve(err(createAbortedFsError("", "list")));
    }
    return this.#bridge.fs.list();
  }

  stat(path: RelativeNotePath, signal?: AbortSignal): Promise<Result<FileStat, FsError>> {
    if (signal?.aborted) {
      return Promise.resolve(err(createAbortedFsError(path, "stat")));
    }
    return this.#bridge.fs.stat(path);
  }

  hash(content: string): Promise<string> {
    return this.#bridge.fs.hash(content);
  }
}

export class IpcMetaStore implements MetaStore {
  readonly #bridge: DesktopBridge;

  constructor(bridge: DesktopBridge) {
    this.#bridge = bridge;
  }

  getDeviceState(): Promise<DeviceState | null> {
    return this.#bridge.meta.getDeviceState();
  }

  saveDeviceState(state: DeviceState): Promise<void> {
    return this.#bridge.meta.saveDeviceState(state);
  }

  getNoteMeta(noteId: NoteId): Promise<NoteMeta | null> {
    return this.#bridge.meta.getNoteMeta(noteId);
  }

  listNoteMeta(): Promise<readonly NoteMeta[]> {
    return this.#bridge.meta.listNoteMeta();
  }

  saveNoteMeta(meta: NoteMeta): Promise<void> {
    return this.#bridge.meta.saveNoteMeta(meta);
  }

  deleteNoteMeta(noteId: NoteId): Promise<void> {
    return this.#bridge.meta.deleteNoteMeta(noteId);
  }
}
