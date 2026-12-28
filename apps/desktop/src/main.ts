import {
  validateRelativeNotePath,
  type Clock,
  type FileSystemAdapter,
  type FsError,
  type MetaStore,
  type VaultChangeEvent,
} from "@razorbill/core";
import { err } from "@razorbill/protocol";

import { FileMetaStore } from "./file-meta-store.ts";
import {
  IPC_CHANNELS,
  assertDeviceStateArg,
  assertNoteIdArg,
  assertNoteMetaArg,
  assertStringArg,
  type DesktopMainWindowOptions,
  type DialogLike,
  type IpcMainLike,
  type WebContentsLike,
} from "./ipc-contract.ts";
import { NodeFileSystemAdapter } from "./node-fs-adapter.ts";
import { VaultWatcher, type VaultWatchFactory } from "./vault-watcher.ts";

export interface DesktopIpcDeps {
  readonly getFs: () => FileSystemAdapter | null;
  readonly getMeta: () => MetaStore | null;
  readonly onVaultSelected?: ((vaultRoot: string) => void | Promise<void>) | undefined;
}

export interface DesktopSessionOptions {
  readonly vaultRoot: string;
  readonly userDataDir: string;
  readonly onChanges: (events: readonly VaultChangeEvent[]) => void | Promise<void>;
  readonly clock?: Clock | undefined;
  readonly debounceMs?: number | undefined;
  readonly selfWriteWindowMs?: number | undefined;
  readonly watchFn?: VaultWatchFactory | undefined;
}

export interface DesktopSession {
  readonly vaultRoot: string;
  readonly fs: NodeFileSystemAdapter;
  readonly meta: FileMetaStore;
  readonly watcher: VaultWatcher;
  start(): Promise<void>;
  stop(): void;
}

const createNoVaultFsError = (targetPath: string, operation: string): FsError => ({
  _tag: "FsError",
  path: targetPath,
  operation,
  message: "No Vault folder is currently open",
});

const requireMeta = (deps: DesktopIpcDeps): MetaStore => {
  const meta = deps.getMeta();
  if (!meta) {
    throw new Error("No Vault folder is currently open");
  }
  return meta;
};

export const createMainWindowOptions = (preloadPath: string): DesktopMainWindowOptions => ({
  webPreferences: {
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    preload: preloadPath,
  },
});

export const createDesktopSession = (options: DesktopSessionOptions): DesktopSession => {
  const fs = new NodeFileSystemAdapter({
    vaultRoot: options.vaultRoot,
    clock: options.clock,
    selfWriteWindowMs: options.selfWriteWindowMs,
  });
  const meta = new FileMetaStore({
    userDataDir: options.userDataDir,
    vaultRoot: options.vaultRoot,
  });
  const watcher = new VaultWatcher({
    fs,
    meta,
    onChanges: options.onChanges,
    clock: options.clock,
    debounceMs: options.debounceMs,
    watchFn: options.watchFn,
  });

  return {
    vaultRoot: fs.getVaultRoot(),
    fs,
    meta,
    watcher,
    start: () => watcher.start(),
    stop: () => {
      watcher.stop();
    },
  };
};

export const broadcastVaultChanges = (
  webContents: WebContentsLike,
  events: readonly VaultChangeEvent[],
): void => {
  if (events.length === 0) {
    return;
  }
  webContents.send(IPC_CHANNELS.watcherChanges, events);
};

export const registerDesktopIpcHandlers = (
  ipcMain: IpcMainLike,
  dialog: DialogLike,
  deps: DesktopIpcDeps,
): void => {
  ipcMain.handle(IPC_CHANNELS.fsRead, async (_event, rawPath) => {
    const pathArg = assertStringArg(rawPath, "path");
    const valid = validateRelativeNotePath(pathArg, "read");
    if (!valid.ok) {
      return valid;
    }
    const fs = deps.getFs();
    if (!fs) {
      return err(createNoVaultFsError(valid.value, "read"));
    }
    return fs.read(valid.value);
  });

  ipcMain.handle(IPC_CHANNELS.fsWrite, async (_event, rawPath, rawContent) => {
    const pathArg = assertStringArg(rawPath, "path");
    const content = assertStringArg(rawContent, "content");
    const valid = validateRelativeNotePath(pathArg, "write");
    if (!valid.ok) {
      return valid;
    }
    const fs = deps.getFs();
    if (!fs) {
      return err(createNoVaultFsError(valid.value, "write"));
    }
    return fs.write(valid.value, content);
  });

  ipcMain.handle(IPC_CHANNELS.fsDelete, async (_event, rawPath) => {
    const pathArg = assertStringArg(rawPath, "path");
    const valid = validateRelativeNotePath(pathArg, "delete");
    if (!valid.ok) {
      return valid;
    }
    const fs = deps.getFs();
    if (!fs) {
      return err(createNoVaultFsError(valid.value, "delete"));
    }
    return fs.delete(valid.value);
  });

  ipcMain.handle(IPC_CHANNELS.fsMove, async (_event, rawFrom, rawTo) => {
    const fromArg = assertStringArg(rawFrom, "from");
    const toArg = assertStringArg(rawTo, "to");
    const validFrom = validateRelativeNotePath(fromArg, "move");
    if (!validFrom.ok) {
      return validFrom;
    }
    const validTo = validateRelativeNotePath(toArg, "move");
    if (!validTo.ok) {
      return validTo;
    }
    const fs = deps.getFs();
    if (!fs) {
      return err(createNoVaultFsError(validFrom.value, "move"));
    }
    return fs.move(validFrom.value, validTo.value);
  });

  ipcMain.handle(IPC_CHANNELS.fsList, async () => {
    const fs = deps.getFs();
    if (!fs) {
      return err(createNoVaultFsError("", "list"));
    }
    return fs.list();
  });

  ipcMain.handle(IPC_CHANNELS.fsStat, async (_event, rawPath) => {
    const pathArg = assertStringArg(rawPath, "path");
    const valid = validateRelativeNotePath(pathArg, "stat");
    if (!valid.ok) {
      return valid;
    }
    const fs = deps.getFs();
    if (!fs) {
      return err(createNoVaultFsError(valid.value, "stat"));
    }
    return fs.stat(valid.value);
  });

  ipcMain.handle(IPC_CHANNELS.fsHash, async (_event, rawContent) => {
    const content = assertStringArg(rawContent, "content");
    const fs = deps.getFs();
    if (!fs) {
      throw new Error("No Vault folder is currently open");
    }
    return fs.hash(content);
  });

  ipcMain.handle(IPC_CHANNELS.metaGetDeviceState, async () => requireMeta(deps).getDeviceState());

  ipcMain.handle(IPC_CHANNELS.metaSaveDeviceState, async (_event, rawState) => {
    const state = assertDeviceStateArg(rawState);
    await requireMeta(deps).saveDeviceState(state);
  });

  ipcMain.handle(IPC_CHANNELS.metaGetNoteMeta, async (_event, rawNoteId) => {
    const noteId = assertNoteIdArg(rawNoteId);
    return requireMeta(deps).getNoteMeta(noteId);
  });

  ipcMain.handle(IPC_CHANNELS.metaListNoteMeta, async () => requireMeta(deps).listNoteMeta());

  ipcMain.handle(IPC_CHANNELS.metaSaveNoteMeta, async (_event, rawMeta) => {
    const noteMeta = assertNoteMetaArg(rawMeta);
    await requireMeta(deps).saveNoteMeta(noteMeta);
  });

  ipcMain.handle(IPC_CHANNELS.metaDeleteNoteMeta, async (_event, rawNoteId) => {
    const noteId = assertNoteIdArg(rawNoteId);
    await requireMeta(deps).deleteNoteMeta(noteId);
  });

  ipcMain.handle(IPC_CHANNELS.dialogPickVault, async () => {
    const selection = await dialog.showOpenDialog({
      properties: ["openDirectory", "createDirectory"],
      title: "Select Vault folder",
    });
    if (selection.canceled || selection.filePaths.length === 0) {
      return null;
    }
    const chosen = selection.filePaths[0];
    if (!chosen) {
      return null;
    }
    if (deps.onVaultSelected) {
      await deps.onVaultSelected(chosen);
    }
    return chosen;
  });
};
