export { FakeClock } from "./adapters/fake-clock.ts";
export {
  InMemoryFileSystemAdapter,
  type InMemoryFileSystemOptions,
} from "./adapters/in-memory-fs.ts";
export { InMemoryMetaStore } from "./adapters/in-memory-meta-store.ts";
export type {
  AbortedError,
  ConflictError,
  CoreError,
  FsError,
  NetworkError,
  NotFoundError,
  SyncError,
  UnauthorizedError,
  UnsupportedEncodingError,
} from "./errors.ts";
export {
  DEFAULT_DEBOUNCE_MS,
  GuardedHashDetector,
  MIN_RENAME_BYTES,
  classifyVaultChanges,
  type CreateVaultEvent,
  type DeleteVaultEvent,
  type GuardedHashDetectorOptions,
  type RenameVaultEvent,
  type UpdateVaultEvent,
  type VaultChangeEvent,
  type VaultSnapshotEntry,
  type VaultSnapshotInput,
} from "./guarded-hash.ts";
export {
  LocalIndex,
  rewriteWikilinksForRename,
  type BacklinkEntry,
  type IndexNoteInput,
  type SearchOptions,
  type SearchResult,
  type TagCount,
} from "./local-index.ts";
export {
  normalizeTag,
  parseMarkdown,
  type ParsedHeading,
  type ParsedMarkdown,
  type ParsedWikilink,
} from "./markdown.ts";
export {
  computeSha256Hex,
  getNoteBasename,
  getNoteDirectory,
  normalizeNoteKey,
  stripMarkdownExtension,
  utf8ByteLength,
  validateRelativeNotePath,
} from "./path.ts";
export type {
  Clock,
  DeviceState,
  FileStat,
  FileSystemAdapter,
  MetaStore,
  NoteMeta,
  SyncTransport,
} from "./ports.ts";
export {
  HttpSyncTransport,
  authenticateSyncAccount,
  type AuthenticateSyncAccountOptions,
  type HttpSyncTransportOptions,
} from "./sync/http-transport.ts";
export {
  InMemorySyncServer,
  InMemorySyncTransport,
  type InMemorySyncServerOptions,
  type InMemorySyncTransportOptions,
} from "./sync/in-memory-transport.ts";
export {
  SyncEngine,
  formatConflictCopyPath,
  type MergeMode,
  type SyncEngineOptions,
  type SyncSummary,
} from "./sync/sync-engine.ts";
export {
  threeWayMerge,
  type MergeConflict,
  type ThreeWayMergeResult,
} from "./sync/three-way-merge.ts";
