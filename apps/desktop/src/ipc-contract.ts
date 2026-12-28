import type { DeviceState, FileStat, FsError, NoteMeta, VaultChangeEvent } from "@razorbill/core";
import {
  DeviceStateSchema,
  NoteIdSchema,
  NoteMetaSchema,
  type NoteId,
  type RelativeNotePath,
  type Result,
} from "@razorbill/protocol";

export const IPC_CHANNELS = {
  fsRead: "razorbill:fs:read",
  fsWrite: "razorbill:fs:write",
  fsDelete: "razorbill:fs:delete",
  fsMove: "razorbill:fs:move",
  fsList: "razorbill:fs:list",
  fsStat: "razorbill:fs:stat",
  fsHash: "razorbill:fs:hash",
  metaGetDeviceState: "razorbill:meta:getDeviceState",
  metaSaveDeviceState: "razorbill:meta:saveDeviceState",
  metaGetNoteMeta: "razorbill:meta:getNoteMeta",
  metaListNoteMeta: "razorbill:meta:listNoteMeta",
  metaSaveNoteMeta: "razorbill:meta:saveNoteMeta",
  metaDeleteNoteMeta: "razorbill:meta:deleteNoteMeta",
  dialogPickVault: "razorbill:dialog:pickVault",
  sessionGetActiveVault: "razorbill:session:getActiveVault",
  watcherChanges: "razorbill:watcher:changes",
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

export interface DesktopIpcInvokeMap {
  readonly [IPC_CHANNELS.fsRead]: {
    readonly args: readonly [path: RelativeNotePath];
    readonly result: Result<string, FsError>;
  };
  readonly [IPC_CHANNELS.fsWrite]: {
    readonly args: readonly [path: RelativeNotePath, content: string];
    readonly result: Result<void, FsError>;
  };
  readonly [IPC_CHANNELS.fsDelete]: {
    readonly args: readonly [path: RelativeNotePath];
    readonly result: Result<void, FsError>;
  };
  readonly [IPC_CHANNELS.fsMove]: {
    readonly args: readonly [from: RelativeNotePath, to: RelativeNotePath];
    readonly result: Result<void, FsError>;
  };
  readonly [IPC_CHANNELS.fsList]: {
    readonly args: readonly [];
    readonly result: Result<readonly RelativeNotePath[], FsError>;
  };
  readonly [IPC_CHANNELS.fsStat]: {
    readonly args: readonly [path: RelativeNotePath];
    readonly result: Result<FileStat, FsError>;
  };
  readonly [IPC_CHANNELS.fsHash]: {
    readonly args: readonly [content: string];
    readonly result: string;
  };
  readonly [IPC_CHANNELS.metaGetDeviceState]: {
    readonly args: readonly [];
    readonly result: DeviceState | null;
  };
  readonly [IPC_CHANNELS.metaSaveDeviceState]: {
    readonly args: readonly [state: DeviceState];
    readonly result: void;
  };
  readonly [IPC_CHANNELS.metaGetNoteMeta]: {
    readonly args: readonly [noteId: NoteId];
    readonly result: NoteMeta | null;
  };
  readonly [IPC_CHANNELS.metaListNoteMeta]: {
    readonly args: readonly [];
    readonly result: readonly NoteMeta[];
  };
  readonly [IPC_CHANNELS.metaSaveNoteMeta]: {
    readonly args: readonly [meta: NoteMeta];
    readonly result: void;
  };
  readonly [IPC_CHANNELS.metaDeleteNoteMeta]: {
    readonly args: readonly [noteId: NoteId];
    readonly result: void;
  };
  readonly [IPC_CHANNELS.dialogPickVault]: {
    readonly args: readonly [];
    readonly result: string | null;
  };
  readonly [IPC_CHANNELS.sessionGetActiveVault]: {
    readonly args: readonly [];
    readonly result: string | null;
  };
}

export type DesktopIpcInvokeChannel = keyof DesktopIpcInvokeMap;

export interface IpcMainLike {
  handle<K extends DesktopIpcInvokeChannel>(
    channel: K,
    listener: (
      _event: unknown,
      ...args: readonly unknown[]
    ) => DesktopIpcInvokeMap[K]["result"] | Promise<DesktopIpcInvokeMap[K]["result"]>,
  ): void;
  removeHandler?(channel: string): void;
}

export interface IpcRendererEventLike {
  readonly sender?: unknown;
}

export type IpcRendererListener = (event: IpcRendererEventLike, ...args: unknown[]) => void;

export interface IpcRendererLike {
  invoke<K extends DesktopIpcInvokeChannel>(
    channel: K,
    ...args: DesktopIpcInvokeMap[K]["args"]
  ): Promise<DesktopIpcInvokeMap[K]["result"]>;
  on(channel: string, listener: IpcRendererListener): void;
  removeListener(channel: string, listener: IpcRendererListener): void;
}

export interface ContextBridgeLike {
  exposeInMainWorld(apiKey: string, api: unknown): void;
}

export interface DialogLike {
  showOpenDialog(options: {
    readonly properties: readonly ("openDirectory" | "createDirectory")[];
    readonly title?: string;
  }): Promise<{ readonly canceled: boolean; readonly filePaths: readonly string[] }>;
}

export interface WebContentsLike {
  send(channel: string, ...args: unknown[]): void;
}

export interface DesktopBridge {
  readonly fs: {
    read(path: RelativeNotePath): Promise<Result<string, FsError>>;
    write(path: RelativeNotePath, content: string): Promise<Result<void, FsError>>;
    delete(path: RelativeNotePath): Promise<Result<void, FsError>>;
    move(from: RelativeNotePath, to: RelativeNotePath): Promise<Result<void, FsError>>;
    list(): Promise<Result<readonly RelativeNotePath[], FsError>>;
    stat(path: RelativeNotePath): Promise<Result<FileStat, FsError>>;
    hash(content: string): Promise<string>;
  };
  readonly meta: {
    getDeviceState(): Promise<DeviceState | null>;
    saveDeviceState(state: DeviceState): Promise<void>;
    getNoteMeta(noteId: NoteId): Promise<NoteMeta | null>;
    listNoteMeta(): Promise<readonly NoteMeta[]>;
    saveNoteMeta(meta: NoteMeta): Promise<void>;
    deleteNoteMeta(noteId: NoteId): Promise<void>;
  };
  pickVault(): Promise<string | null>;
  getActiveVault?(): Promise<string | null>;
  onVaultChanges(listener: (events: readonly VaultChangeEvent[]) => void): () => void;
}

export interface DesktopMainWindowOptions {
  readonly webPreferences: {
    readonly contextIsolation: true;
    readonly nodeIntegration: false;
    readonly sandbox: true;
    readonly preload: string;
  };
}

const NonEmptyDeviceStateSchema = DeviceStateSchema.extend({
  serverUrl: DeviceStateSchema.shape.serverUrl.min(1),
});

export const assertStringArg = (value: unknown, name: string): string => {
  if (typeof value !== "string") {
    throw new TypeError(`Expected "${name}" to be a string`);
  }
  return value;
};

export const assertNoteIdArg = (value: unknown): NoteId => {
  const parsed = NoteIdSchema.safeParse(value);
  if (!parsed.success) {
    throw new TypeError(parsed.error.issues[0]?.message ?? "Invalid noteId");
  }
  return parsed.data;
};

export const assertDeviceStateArg = (value: unknown): DeviceState => {
  const parsed = NonEmptyDeviceStateSchema.safeParse(value);
  if (!parsed.success) {
    throw new TypeError(parsed.error.issues[0]?.message ?? "Invalid deviceState");
  }
  return parsed.data;
};

export const assertNoteMetaArg = (value: unknown): NoteMeta => {
  const parsed = NoteMetaSchema.safeParse(value);
  if (!parsed.success) {
    throw new TypeError(parsed.error.issues[0]?.message ?? "Invalid noteMeta");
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
    baseSnapshot: data.baseSnapshot,
    ...(data.conflictBaseSnapshot !== undefined
      ? { conflictBaseSnapshot: data.conflictBaseSnapshot }
      : {}),
  };
};
