import type { DeviceState, NoteMeta, VaultChangeEvent } from "@razorbill/core";
import type { NoteId, RelativeNotePath } from "@razorbill/protocol";

import {
  IPC_CHANNELS,
  type ContextBridgeLike,
  type DesktopBridge,
  type IpcRendererLike,
  type IpcRendererListener,
} from "./ipc-contract.ts";

export const DESKTOP_BRIDGE_GLOBAL_KEY = "razorbillDesktop" as const;

const isVaultChangeEventArray = (value: unknown): value is readonly VaultChangeEvent[] =>
  Array.isArray(value);

export const createDesktopPreloadApi = (ipcRenderer: IpcRendererLike): DesktopBridge => ({
  fs: {
    read: (path: RelativeNotePath) => ipcRenderer.invoke(IPC_CHANNELS.fsRead, path),
    write: (path: RelativeNotePath, content: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.fsWrite, path, content),
    delete: (path: RelativeNotePath) => ipcRenderer.invoke(IPC_CHANNELS.fsDelete, path),
    move: (from: RelativeNotePath, to: RelativeNotePath) =>
      ipcRenderer.invoke(IPC_CHANNELS.fsMove, from, to),
    list: () => ipcRenderer.invoke(IPC_CHANNELS.fsList),
    stat: (path: RelativeNotePath) => ipcRenderer.invoke(IPC_CHANNELS.fsStat, path),
    hash: (content: string) => ipcRenderer.invoke(IPC_CHANNELS.fsHash, content),
  },
  meta: {
    getDeviceState: () => ipcRenderer.invoke(IPC_CHANNELS.metaGetDeviceState),
    saveDeviceState: (state: DeviceState) =>
      ipcRenderer.invoke(IPC_CHANNELS.metaSaveDeviceState, state),
    getNoteMeta: (noteId: NoteId) => ipcRenderer.invoke(IPC_CHANNELS.metaGetNoteMeta, noteId),
    listNoteMeta: () => ipcRenderer.invoke(IPC_CHANNELS.metaListNoteMeta),
    saveNoteMeta: (meta: NoteMeta) => ipcRenderer.invoke(IPC_CHANNELS.metaSaveNoteMeta, meta),
    deleteNoteMeta: (noteId: NoteId) => ipcRenderer.invoke(IPC_CHANNELS.metaDeleteNoteMeta, noteId),
  },
  pickVault: () => ipcRenderer.invoke(IPC_CHANNELS.dialogPickVault),
  getActiveVault: () => ipcRenderer.invoke(IPC_CHANNELS.sessionGetActiveVault),
  onVaultChanges: (listener) => {
    const wrapped: IpcRendererListener = (_event, payload) => {
      if (isVaultChangeEventArray(payload)) {
        listener(payload);
      }
    };
    ipcRenderer.on(IPC_CHANNELS.watcherChanges, wrapped);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.watcherChanges, wrapped);
    };
  },
});

export const exposeDesktopBridge = (
  contextBridge: ContextBridgeLike,
  ipcRenderer: IpcRendererLike,
): DesktopBridge => {
  const api = createDesktopPreloadApi(ipcRenderer);
  contextBridge.exposeInMainWorld(DESKTOP_BRIDGE_GLOBAL_KEY, api);
  return api;
};
