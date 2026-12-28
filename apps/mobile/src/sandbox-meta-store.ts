import { computeSha256Hex, type DeviceState, type MetaStore, type NoteMeta } from "@razorbill/core";
import { DeviceStateSchema, NoteMetaSchema, type NoteId } from "@razorbill/protocol";

import {
  isFilesystemNotFoundError,
  SANDBOX_DIRECTORY,
  SANDBOX_ENCODING,
  type CapacitorFilesystemPlugin,
} from "./capacitor-fs-adapter.ts";

export const META_ROOT_DIR = "meta" as const;
export const DEVICE_STATE_PATH = `${META_ROOT_DIR}/device-state.json` as const;
export const NOTES_META_DIR = `${META_ROOT_DIR}/notes` as const;

const noteMetaPath = async (noteId: NoteId): Promise<string> => {
  const digest = await computeSha256Hex(noteId);
  return `${NOTES_META_DIR}/note-${digest}.json`;
};

const cloneDeviceState = (state: DeviceState): DeviceState => ({ ...state });

const cloneNoteMeta = (meta: NoteMeta): NoteMeta => ({ ...meta });

const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const parseDeviceState = (raw: string): DeviceState | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `Corrupted device state JSON: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  const result = DeviceStateSchema.safeParse(parsed);
  return result.success ? result.data : null;
};

const parseNoteMeta = (raw: string): NoteMeta | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `Corrupted note metadata JSON: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  const result = NoteMetaSchema.safeParse(parsed);
  if (!result.success) return null;
  const { lastSyncedPath, conflictBaseSnapshot, ...rest } = result.data;
  return {
    ...rest,
    ...(lastSyncedPath !== undefined ? { lastSyncedPath } : {}),
    ...(conflictBaseSnapshot !== undefined ? { conflictBaseSnapshot } : {}),
  };
};

const ensureDirectory = async (
  plugin: CapacitorFilesystemPlugin,
  dirPath: string,
): Promise<void> => {
  try {
    await plugin.mkdir({
      path: dirPath,
      directory: SANDBOX_DIRECTORY,
      recursive: true,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/already exists|eexist/i.test(message)) {
      throw error;
    }
  }
};

export class SandboxMetaStore implements MetaStore {
  readonly #plugin: CapacitorFilesystemPlugin;

  constructor(plugin: CapacitorFilesystemPlugin) {
    this.#plugin = plugin;
  }

  async getDeviceState(): Promise<DeviceState | null> {
    try {
      const result = await this.#plugin.readFile({
        path: DEVICE_STATE_PATH,
        directory: SANDBOX_DIRECTORY,
        encoding: SANDBOX_ENCODING,
      });
      if (typeof result.data !== "string") return null;
      const state = parseDeviceState(result.data);
      return state ? cloneDeviceState(state) : null;
    } catch (error) {
      if (isFilesystemNotFoundError(error)) return null;
      throw error;
    }
  }

  async saveDeviceState(state: DeviceState): Promise<void> {
    await ensureDirectory(this.#plugin, META_ROOT_DIR);
    await this.#plugin.writeFile({
      path: DEVICE_STATE_PATH,
      data: JSON.stringify(cloneDeviceState(state)),
      directory: SANDBOX_DIRECTORY,
      encoding: SANDBOX_ENCODING,
      recursive: true,
    });
  }

  async getNoteMeta(noteId: NoteId): Promise<NoteMeta | null> {
    try {
      const path = await noteMetaPath(noteId);
      const result = await this.#plugin.readFile({
        path,
        directory: SANDBOX_DIRECTORY,
        encoding: SANDBOX_ENCODING,
      });
      if (typeof result.data !== "string") return null;
      const meta = parseNoteMeta(result.data);
      return meta ? cloneNoteMeta(meta) : null;
    } catch (error) {
      if (isFilesystemNotFoundError(error)) return null;
      throw error;
    }
  }

  async listNoteMeta(): Promise<readonly NoteMeta[]> {
    let files: readonly { readonly name: string; readonly type: "file" | "directory" }[];
    try {
      const result = await this.#plugin.readdir({
        path: NOTES_META_DIR,
        directory: SANDBOX_DIRECTORY,
      });
      files = result.files;
    } catch (error) {
      if (isFilesystemNotFoundError(error)) return [];
      throw error;
    }

    const metas: NoteMeta[] = [];
    for (const entry of files) {
      if (entry.type !== "file" || !entry.name.endsWith(".json")) continue;
      const result = await this.#plugin.readFile({
        path: `${NOTES_META_DIR}/${entry.name}`,
        directory: SANDBOX_DIRECTORY,
        encoding: SANDBOX_ENCODING,
      });
      if (typeof result.data !== "string") continue;
      const parsed = parseNoteMeta(result.data);
      if (parsed) {
        metas.push(cloneNoteMeta(parsed));
      }
    }

    metas.sort((a, b) => compareIds(a.noteId, b.noteId));
    return metas;
  }

  async saveNoteMeta(meta: NoteMeta): Promise<void> {
    await ensureDirectory(this.#plugin, NOTES_META_DIR);
    const path = await noteMetaPath(meta.noteId);
    await this.#plugin.writeFile({
      path,
      data: JSON.stringify(cloneNoteMeta(meta)),
      directory: SANDBOX_DIRECTORY,
      encoding: SANDBOX_ENCODING,
      recursive: true,
    });
  }

  async deleteNoteMeta(noteId: NoteId): Promise<void> {
    try {
      const path = await noteMetaPath(noteId);
      await this.#plugin.deleteFile({
        path,
        directory: SANDBOX_DIRECTORY,
      });
    } catch (error) {
      if (!isFilesystemNotFoundError(error)) {
        throw error;
      }
    }
  }
}
