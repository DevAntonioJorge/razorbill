export const DESKTOP_PLATFORM = "electron" as const;

export { DesktopApp, type DesktopAppProps } from "./DesktopApp.tsx";
export { FileMetaStore, type FileMetaStoreOptions } from "./file-meta-store.ts";
export { IpcFileSystemAdapter, IpcMetaStore } from "./ipc-adapters.ts";
export {
  IPC_CHANNELS,
  assertDeviceStateArg,
  assertNoteIdArg,
  assertNoteMetaArg,
  assertStringArg,
  type ContextBridgeLike,
  type DesktopBridge,
  type DesktopIpcInvokeChannel,
  type DesktopIpcInvokeMap,
  type DesktopMainWindowOptions,
  type DialogLike,
  type IpcChannel,
  type IpcMainLike,
  type IpcRendererEventLike,
  type IpcRendererLike,
  type IpcRendererListener,
  type WebContentsLike,
} from "./ipc-contract.ts";
export {
  broadcastVaultChanges,
  createDesktopSession,
  createMainWindowOptions,
  registerDesktopIpcHandlers,
  type DesktopIpcDeps,
  type DesktopSession,
  type DesktopSessionOptions,
} from "./main.ts";
export {
  NodeFileSystemAdapter,
  isAllowedVaultMarkdownPath,
  type NodeFileSystemAdapterOptions,
} from "./node-fs-adapter.ts";
export {
  DESKTOP_BRIDGE_GLOBAL_KEY,
  createDesktopPreloadApi,
  exposeDesktopBridge,
} from "./preload.ts";
export {
  VaultWatcher,
  scanVaultSnapshot,
  shouldIgnoreWatchPath,
  type NativeFsWatcherHandle,
  type NativeWatchListener,
  type VaultSnapshot,
  type VaultWatchFactory,
  type VaultWatcherOptions,
} from "./vault-watcher.ts";
