import { runCli, type CliOptions } from "./cli.ts";
import { generateDeviceToken, sha256Hex, type GeneratedDeviceToken } from "./crypto.ts";
import {
  createSyncDatabase,
  SCHEMA_VERSION,
  type CreatedDeviceToken,
  type DeleteNoteOutcome,
  type DeleteNoteParams,
  type DeviceRecord,
  type GetChangesParams,
  type PutNoteOutcome,
  type PutNoteParams,
  type SyncDatabase,
  type SyncDatabaseOptions,
} from "./db.ts";
import { handleHealth } from "./health.ts";
import {
  createSyncHandler,
  createSyncServer,
  type SyncServerInstance,
  type SyncServerOptions,
} from "./server.ts";

export {
  createSyncDatabase,
  createSyncHandler,
  createSyncServer,
  generateDeviceToken,
  handleHealth,
  runCli,
  SCHEMA_VERSION,
  sha256Hex,
  type CliOptions,
  type CreatedDeviceToken,
  type DeleteNoteOutcome,
  type DeleteNoteParams,
  type DeviceRecord,
  type GeneratedDeviceToken,
  type GetChangesParams,
  type PutNoteOutcome,
  type PutNoteParams,
  type SyncDatabase,
  type SyncDatabaseOptions,
  type SyncServerInstance,
  type SyncServerOptions,
};

if (import.meta.main) {
  const exitCode = await runCli(Bun.argv.slice(2));
  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
}
