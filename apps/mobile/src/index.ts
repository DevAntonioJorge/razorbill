export const MOBILE_PLATFORM = "capacitor-android" as const;

export {
  CapacitorFileSystemAdapter,
  SANDBOX_DIRECTORY,
  SANDBOX_ENCODING,
  VAULT_ROOT_DIR,
  createMockCapacitorFilesystem,
  isFilesystemNotFoundError,
  type CapacitorDeleteFileOptions,
  type CapacitorDirectory,
  type CapacitorEncoding,
  type CapacitorFileInfo,
  type CapacitorFilesystemPlugin,
  type CapacitorMkdirOptions,
  type CapacitorReaddirOptions,
  type CapacitorReaddirResult,
  type CapacitorReadFileOptions,
  type CapacitorReadFileResult,
  type CapacitorRenameOptions,
  type CapacitorStatOptions,
  type CapacitorStatResult,
  type CapacitorWriteFileOptions,
  type MockCapacitorFilesystem,
} from "./capacitor-fs-adapter.ts";
export {
  ImeController,
  type CapacitorKeyboardInfo,
  type CapacitorKeyboardPlugin,
  type CapacitorPluginListenerHandle,
  type ImeControllerOptions,
  type ImeListener,
  type ImeState,
  type ImeViewportLike,
  type ImeViewportWindow,
} from "./ime-controller.ts";
export {
  MobileLifecycleSync,
  type CapacitorAppPlugin,
  type CapacitorAppState,
  type CapacitorNetworkPlugin,
  type CapacitorNetworkStatus,
  type MobileLifecycleSyncOptions,
} from "./lifecycle-sync.ts";
export {
  MobileApp,
  createMobileAppRuntime,
  type MobileAppProps,
  type MobileAppRuntime,
  type MobileAppRuntimeOptions,
} from "./MobileApp.tsx";
export {
  MARKDOWN_SHORTCUTS,
  MobileKeyboardBar,
  type MarkdownShortcutSpec,
  type MobileKeyboardBarProps,
} from "./MobileKeyboardBar.tsx";
export {
  DEVICE_STATE_PATH,
  META_ROOT_DIR,
  NOTES_META_DIR,
  SandboxMetaStore,
} from "./sandbox-meta-store.ts";
