import {
  computeSha256Hex,
  utf8ByteLength,
  validateRelativeNotePath,
  type AbortedError,
  type Clock,
  type FileStat,
  type FileSystemAdapter,
  type FsError,
} from "@razorbill/core";
import { err, ok, type RelativeNotePath, type Result } from "@razorbill/protocol";

export const SANDBOX_DIRECTORY = "DATA" as const;
export const SANDBOX_ENCODING = "utf8" as const;
export const VAULT_ROOT_DIR = "vault" as const;

export type CapacitorDirectory = typeof SANDBOX_DIRECTORY;
export type CapacitorEncoding = typeof SANDBOX_ENCODING;

export interface CapacitorReadFileOptions {
  readonly path: string;
  readonly directory: CapacitorDirectory;
  readonly encoding: CapacitorEncoding;
}

export interface CapacitorReadFileResult {
  readonly data: string | Blob;
}

export interface CapacitorWriteFileOptions {
  readonly path: string;
  readonly data: string;
  readonly directory: CapacitorDirectory;
  readonly encoding: CapacitorEncoding;
  readonly recursive?: boolean | undefined;
}

export interface CapacitorDeleteFileOptions {
  readonly path: string;
  readonly directory: CapacitorDirectory;
}

export interface CapacitorRenameOptions {
  readonly from: string;
  readonly to: string;
  readonly directory: CapacitorDirectory;
  readonly toDirectory?: CapacitorDirectory | undefined;
}

export interface CapacitorReaddirOptions {
  readonly path: string;
  readonly directory: CapacitorDirectory;
}

export interface CapacitorFileInfo {
  readonly name: string;
  readonly type: "file" | "directory";
  readonly size: number;
  readonly mtime: number;
}

export interface CapacitorReaddirResult {
  readonly files: readonly CapacitorFileInfo[];
}

export interface CapacitorStatOptions {
  readonly path: string;
  readonly directory: CapacitorDirectory;
}

export interface CapacitorStatResult {
  readonly type: "file" | "directory";
  readonly size: number;
  readonly mtime: number;
}

export interface CapacitorMkdirOptions {
  readonly path: string;
  readonly directory: CapacitorDirectory;
  readonly recursive?: boolean | undefined;
}

export interface CapacitorFilesystemPlugin {
  readFile(options: CapacitorReadFileOptions): Promise<CapacitorReadFileResult>;
  writeFile(options: CapacitorWriteFileOptions): Promise<void>;
  deleteFile(options: CapacitorDeleteFileOptions): Promise<void>;
  rename(options: CapacitorRenameOptions): Promise<void>;
  readdir(options: CapacitorReaddirOptions): Promise<CapacitorReaddirResult>;
  stat(options: CapacitorStatOptions): Promise<CapacitorStatResult>;
  mkdir(options: CapacitorMkdirOptions): Promise<void>;
}

export interface MockCapacitorFilesystem extends CapacitorFilesystemPlugin {
  listAllFiles(): Readonly<Record<string, string>>;
  listDirectories(): readonly string[];
}

const isHiddenOrTmpSegment = (segment: string): boolean =>
  segment.startsWith(".") || segment.toLowerCase().endsWith(".tmp");

const comparePosixPaths = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const createAbortedFsError = (path: string, operation: string): FsError => {
  const cause: AbortedError = {
    _tag: "AbortedError",
    message: "Operation aborted",
  };
  return {
    _tag: "FsError",
    path,
    operation,
    message: "Operation aborted",
    cause,
  };
};

const toFsError = (path: string, operation: string, error: unknown): FsError => ({
  _tag: "FsError",
  path,
  operation,
  message: error instanceof Error ? error.message : String(error),
  cause: error,
});

export const isFilesystemNotFoundError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error);
  return /not found|does not exist|enoent|no such file/i.test(message);
};

const isDirectoryExistsError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error);
  return /already exists|eexist/i.test(message);
};

class ListAbortError extends Error {
  readonly fsError: FsError;

  constructor(fsError: FsError) {
    super(fsError.message);
    this.fsError = fsError;
  }
}

const toVaultSandboxPath = (relativePath: RelativeNotePath): string =>
  `${VAULT_ROOT_DIR}/${relativePath}`;

const getParentSandboxDir = (sandboxPath: string): string => {
  const lastSlash = sandboxPath.lastIndexOf("/");
  return lastSlash === -1 ? "" : sandboxPath.slice(0, lastSlash);
};

const ensureDirectory = async (
  plugin: CapacitorFilesystemPlugin,
  dirPath: string,
): Promise<void> => {
  if (dirPath.length === 0) return;
  try {
    await plugin.mkdir({
      path: dirPath,
      directory: SANDBOX_DIRECTORY,
      recursive: true,
    });
  } catch (error) {
    if (!isDirectoryExistsError(error)) {
      throw error;
    }
  }
};

export class CapacitorFileSystemAdapter implements FileSystemAdapter {
  readonly #plugin: CapacitorFilesystemPlugin;

  constructor(plugin: CapacitorFilesystemPlugin) {
    this.#plugin = plugin;
  }

  async read(path: RelativeNotePath, signal?: AbortSignal): Promise<Result<string, FsError>> {
    if (signal?.aborted) {
      return err(createAbortedFsError(path, "read"));
    }

    const validated = validateRelativeNotePath(path, "read");
    if (!validated.ok) {
      return validated;
    }

    try {
      const result = await this.#plugin.readFile({
        path: toVaultSandboxPath(validated.value),
        directory: SANDBOX_DIRECTORY,
        encoding: SANDBOX_ENCODING,
      });

      if (typeof result.data !== "string") {
        return err({
          _tag: "FsError",
          path: validated.value,
          operation: "read",
          message: "Expected UTF-8 string content from Capacitor Filesystem",
        });
      }

      return ok(result.data);
    } catch (error) {
      return err(toFsError(validated.value, "read", error));
    }
  }

  async write(
    path: RelativeNotePath,
    content: string,
    signal?: AbortSignal,
  ): Promise<Result<void, FsError>> {
    if (signal?.aborted) {
      return err(createAbortedFsError(path, "write"));
    }

    const validated = validateRelativeNotePath(path, "write");
    if (!validated.ok) {
      return validated;
    }

    const sandboxPath = toVaultSandboxPath(validated.value);
    const parentDir = getParentSandboxDir(sandboxPath);

    try {
      await ensureDirectory(this.#plugin, parentDir);
      await this.#plugin.writeFile({
        path: sandboxPath,
        data: content,
        directory: SANDBOX_DIRECTORY,
        encoding: SANDBOX_ENCODING,
        recursive: true,
      });
      return ok(undefined);
    } catch (error) {
      return err(toFsError(validated.value, "write", error));
    }
  }

  async delete(path: RelativeNotePath, signal?: AbortSignal): Promise<Result<void, FsError>> {
    if (signal?.aborted) {
      return err(createAbortedFsError(path, "delete"));
    }

    const validated = validateRelativeNotePath(path, "delete");
    if (!validated.ok) {
      return validated;
    }

    try {
      await this.#plugin.deleteFile({
        path: toVaultSandboxPath(validated.value),
        directory: SANDBOX_DIRECTORY,
      });
      return ok(undefined);
    } catch (error) {
      return err(toFsError(validated.value, "delete", error));
    }
  }

  async move(
    from: RelativeNotePath,
    to: RelativeNotePath,
    signal?: AbortSignal,
  ): Promise<Result<void, FsError>> {
    if (signal?.aborted) {
      return err(createAbortedFsError(from, "move"));
    }

    const validFrom = validateRelativeNotePath(from, "move");
    if (!validFrom.ok) {
      return validFrom;
    }

    const validTo = validateRelativeNotePath(to, "move");
    if (!validTo.ok) {
      return validTo;
    }

    if (validFrom.value === validTo.value) {
      return ok(undefined);
    }

    const toSandboxPath = toVaultSandboxPath(validTo.value);

    try {
      await ensureDirectory(this.#plugin, getParentSandboxDir(toSandboxPath));
      await this.#plugin.rename({
        from: toVaultSandboxPath(validFrom.value),
        to: toSandboxPath,
        directory: SANDBOX_DIRECTORY,
        toDirectory: SANDBOX_DIRECTORY,
      });
      return ok(undefined);
    } catch (error) {
      return err(toFsError(validFrom.value, "move", error));
    }
  }

  async list(signal?: AbortSignal): Promise<Result<readonly RelativeNotePath[], FsError>> {
    if (signal?.aborted) {
      return err(createAbortedFsError("", "list"));
    }

    const found: RelativeNotePath[] = [];

    const walk = async (sandboxDir: string, relativePrefix: string): Promise<void> => {
      if (signal?.aborted) {
        throw new ListAbortError(createAbortedFsError(relativePrefix, "list"));
      }

      let entries: readonly CapacitorFileInfo[];
      try {
        const result = await this.#plugin.readdir({
          path: sandboxDir,
          directory: SANDBOX_DIRECTORY,
        });
        entries = result.files;
      } catch (error) {
        if (sandboxDir === VAULT_ROOT_DIR && isFilesystemNotFoundError(error)) {
          return;
        }
        throw error;
      }

      for (const entry of entries) {
        if (isHiddenOrTmpSegment(entry.name)) {
          continue;
        }
        const nextRelative =
          relativePrefix.length > 0 ? `${relativePrefix}/${entry.name}` : entry.name;
        const nextSandbox = `${sandboxDir}/${entry.name}`;
        if (entry.type === "directory") {
          await walk(nextSandbox, nextRelative);
        } else if (nextRelative.endsWith(".md")) {
          const validated = validateRelativeNotePath(nextRelative, "list");
          if (validated.ok) {
            found.push(validated.value);
          }
        }
      }
    };

    try {
      await walk(VAULT_ROOT_DIR, "");
      if (signal?.aborted) {
        return err(createAbortedFsError("", "list"));
      }
      found.sort(comparePosixPaths);
      return ok(found);
    } catch (error) {
      if (error instanceof ListAbortError) {
        return err(error.fsError);
      }
      return err(toFsError("", "list", error));
    }
  }

  async stat(path: RelativeNotePath, signal?: AbortSignal): Promise<Result<FileStat, FsError>> {
    if (signal?.aborted) {
      return err(createAbortedFsError(path, "stat"));
    }

    const validated = validateRelativeNotePath(path, "stat");
    if (!validated.ok) {
      return validated;
    }

    try {
      const info = await this.#plugin.stat({
        path: toVaultSandboxPath(validated.value),
        directory: SANDBOX_DIRECTORY,
      });

      if (info.type !== "file") {
        return err({
          _tag: "FsError",
          path: validated.value,
          operation: "stat",
          message: "Path is not a file",
        });
      }

      return ok({
        path: validated.value,
        bytes: info.size,
        mtimeMs: info.mtime,
      });
    } catch (error) {
      return err(toFsError(validated.value, "stat", error));
    }
  }

  hash(content: string): Promise<string> {
    return computeSha256Hex(content);
  }
}

interface StoredMockFile {
  readonly data: string;
  readonly mtime: number;
}

const normalizeSandboxPath = (rawPath: string): string => {
  if (rawPath.includes("\0") || rawPath.startsWith("/") || rawPath.includes("\\")) {
    throw new Error(`Invalid sandbox path: "${rawPath}"`);
  }
  const trimmed = rawPath.replace(/\/+$/g, "");
  if (trimmed.length === 0) return "";
  const segments = trimmed.split("/");
  if (segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")) {
    throw new Error(`Invalid sandbox path segment in "${rawPath}"`);
  }
  return trimmed;
};

const defaultClock: Clock = {
  nowMs: () => Date.now(),
};

export const createMockCapacitorFilesystem = (options?: {
  readonly clock?: Clock | undefined;
}): MockCapacitorFilesystem => {
  const clock = options?.clock ?? defaultClock;
  const files = new Map<string, StoredMockFile>();
  const dirs = new Set<string>();

  const assertDirectory = (directory: CapacitorDirectory): void => {
    if (directory !== SANDBOX_DIRECTORY) {
      throw new Error(`Unsupported directory "${String(directory)}"; expected "DATA"`);
    }
  };

  const addParentDirs = (path: string, recursive: boolean): void => {
    const parent = getParentSandboxDir(path);
    if (parent.length === 0) return;

    if (!recursive) {
      if (!dirs.has(parent)) {
        throw new Error(`Parent directory does not exist: "${parent}"`);
      }
      return;
    }

    const segments = parent.split("/");
    let current = "";
    for (const segment of segments) {
      current = current.length === 0 ? segment : `${current}/${segment}`;
      dirs.add(current);
    }
  };

  return {
    readFile(options) {
      assertDirectory(options.directory);
      const path = normalizeSandboxPath(options.path);
      const entry = files.get(path);
      if (!entry) {
        return Promise.reject(new Error(`File not found: "${path}"`));
      }
      return Promise.resolve({ data: entry.data });
    },

    writeFile(options) {
      assertDirectory(options.directory);
      const path = normalizeSandboxPath(options.path);
      addParentDirs(path, options.recursive ?? false);
      files.set(path, {
        data: options.data,
        mtime: clock.nowMs(),
      });
      return Promise.resolve();
    },

    deleteFile(options) {
      assertDirectory(options.directory);
      const path = normalizeSandboxPath(options.path);
      if (!files.delete(path)) {
        return Promise.reject(new Error(`File not found: "${path}"`));
      }
      return Promise.resolve();
    },

    rename(options) {
      assertDirectory(options.directory);
      if (options.toDirectory !== undefined) {
        assertDirectory(options.toDirectory);
      }
      const from = normalizeSandboxPath(options.from);
      const to = normalizeSandboxPath(options.to);
      const entry = files.get(from);
      if (!entry) {
        return Promise.reject(new Error(`File not found: "${from}"`));
      }
      addParentDirs(to, false);
      files.set(to, {
        data: entry.data,
        mtime: clock.nowMs(),
      });
      files.delete(from);
      return Promise.resolve();
    },

    readdir(options) {
      assertDirectory(options.directory);
      const dir = normalizeSandboxPath(options.path);
      if (dir.length > 0 && !dirs.has(dir)) {
        return Promise.reject(new Error(`Directory not found: "${dir}"`));
      }

      const prefix = dir.length > 0 ? `${dir}/` : "";
      const entries = new Map<string, CapacitorFileInfo>();

      for (const candidateDir of dirs) {
        if (!candidateDir.startsWith(prefix)) continue;
        const remainder = candidateDir.slice(prefix.length);
        if (remainder.length === 0 || remainder.includes("/")) continue;
        entries.set(remainder, {
          name: remainder,
          type: "directory",
          size: 0,
          mtime: clock.nowMs(),
        });
      }

      for (const [candidateFile, entry] of files) {
        if (!candidateFile.startsWith(prefix)) continue;
        const remainder = candidateFile.slice(prefix.length);
        if (remainder.length === 0 || remainder.includes("/")) continue;
        entries.set(remainder, {
          name: remainder,
          type: "file",
          size: utf8ByteLength(entry.data),
          mtime: entry.mtime,
        });
      }

      const sorted = Array.from(entries.values()).sort((a, b) => comparePosixPaths(a.name, b.name));
      return Promise.resolve({ files: sorted });
    },

    stat(options) {
      assertDirectory(options.directory);
      const path = normalizeSandboxPath(options.path);
      const file = files.get(path);
      if (file) {
        return Promise.resolve({
          type: "file",
          size: utf8ByteLength(file.data),
          mtime: file.mtime,
        });
      }
      if (dirs.has(path)) {
        return Promise.resolve({
          type: "directory",
          size: 0,
          mtime: clock.nowMs(),
        });
      }
      return Promise.reject(new Error(`File not found: "${path}"`));
    },

    mkdir(options) {
      assertDirectory(options.directory);
      const dir = normalizeSandboxPath(options.path);
      if (dir.length === 0) return Promise.resolve();
      if (dirs.has(dir)) {
        return Promise.reject(new Error(`Directory already exists: "${dir}"`));
      }
      addParentDirs(dir, options.recursive ?? false);
      dirs.add(dir);
      return Promise.resolve();
    },

    listAllFiles() {
      const snapshot: Record<string, string> = {};
      const sortedKeys = Array.from(files.keys()).sort(comparePosixPaths);
      for (const key of sortedKeys) {
        const entry = files.get(key);
        if (entry !== undefined) {
          snapshot[key] = entry.data;
        }
      }
      return snapshot;
    },

    listDirectories() {
      return Array.from(dirs).sort(comparePosixPaths);
    },
  };
};
