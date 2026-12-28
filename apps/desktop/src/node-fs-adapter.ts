import { createHash, randomBytes } from "node:crypto";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

import {
  validateRelativeNotePath,
  type AbortedError,
  type Clock,
  type FileStat,
  type FileSystemAdapter,
  type FsError,
} from "@razorbill/core";
import { err, ok, type RelativeNotePath, type Result } from "@razorbill/protocol";

const DEFAULT_SELF_WRITE_WINDOW_MS = 1500;

export interface NodeFileSystemAdapterOptions {
  readonly vaultRoot: string;
  readonly clock?: Clock | undefined;
  readonly selfWriteWindowMs?: number | undefined;
}

const defaultClock: Clock = {
  nowMs: () => Date.now(),
};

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

const createFsError = (targetPath: string, operation: string, cause: unknown): FsError => {
  const message = cause instanceof Error ? cause.message : String(cause);
  return {
    _tag: "FsError",
    path: targetPath,
    operation,
    message,
    cause,
  };
};

const isErrnoCode = (error: unknown, code: string): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error as { code?: unknown }).code === code;

const comparePosixPaths = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const isHiddenOrTmpSegment = (segment: string): boolean =>
  segment.startsWith(".") || segment.toLowerCase().endsWith(".tmp");

const ensureTrailingSep = (dir: string): string => (dir.endsWith(path.sep) ? dir : dir + path.sep);

const isInsideRoot = (candidate: string, root: string): boolean => {
  const rootWithSep = ensureTrailingSep(root);
  return candidate.startsWith(rootWithSep);
};

export const isAllowedVaultMarkdownPath = (relativePosixPath: string): boolean => {
  if (!relativePosixPath.toLowerCase().endsWith(".md")) {
    return false;
  }
  const segments = relativePosixPath.split("/");
  return segments.every((segment) => segment.length > 0 && !isHiddenOrTmpSegment(segment));
};

export class NodeFileSystemAdapter implements FileSystemAdapter {
  readonly #vaultRoot: string;
  readonly #clock: Clock;
  readonly #selfWriteWindowMs: number;
  readonly #recentSelfWrites = new Map<string, number>();

  constructor(options: NodeFileSystemAdapterOptions) {
    this.#vaultRoot = path.resolve(options.vaultRoot);
    this.#clock = options.clock ?? defaultClock;
    this.#selfWriteWindowMs = options.selfWriteWindowMs ?? DEFAULT_SELF_WRITE_WINDOW_MS;
    if (!Number.isFinite(this.#selfWriteWindowMs) || this.#selfWriteWindowMs < 0) {
      throw new RangeError(
        `selfWriteWindowMs must be finite and >= 0, received ${String(this.#selfWriteWindowMs)}`,
      );
    }
  }

  getVaultRoot(): string {
    return this.#vaultRoot;
  }

  isRecentSelfWrite(relativePath: string): boolean {
    const normalized = relativePath.replace(/\\/g, "/");
    const recordedAt = this.#recentSelfWrites.get(normalized);
    if (recordedAt === undefined) {
      return false;
    }
    const elapsed = this.#clock.nowMs() - recordedAt;
    if (elapsed > this.#selfWriteWindowMs) {
      this.#recentSelfWrites.delete(normalized);
      return false;
    }
    return true;
  }

  #markSelfWrite(relativePath: RelativeNotePath): void {
    const now = this.#clock.nowMs();
    for (const [key, recordedAt] of this.#recentSelfWrites) {
      if (now - recordedAt > this.#selfWriteWindowMs) {
        this.#recentSelfWrites.delete(key);
      }
    }
    this.#recentSelfWrites.set(relativePath, now);
  }

  #resolveSafePath(
    rawPath: string,
    operation: string,
  ): Result<{ readonly relative: RelativeNotePath; readonly absolute: string }, FsError> {
    const validated = validateRelativeNotePath(rawPath, operation);
    if (!validated.ok) {
      return validated;
    }

    if (!isAllowedVaultMarkdownPath(validated.value)) {
      return err({
        _tag: "FsError",
        path: validated.value,
        operation,
        message: "Note path must target a non-hidden .md file (ignoring .tmp and dotfiles)",
      });
    }

    const absolute = path.resolve(this.#vaultRoot, ...validated.value.split("/"));
    if (!isInsideRoot(absolute, this.#vaultRoot)) {
      return err({
        _tag: "FsError",
        path: rawPath,
        operation,
        message: "Path escapes the Vault root",
      });
    }

    return ok({ relative: validated.value, absolute });
  }

  async #assertNoSymlinkEscape(
    absolutePath: string,
    relativePath: RelativeNotePath,
    operation: string,
  ): Promise<Result<void, FsError>> {
    let realRoot: string;
    try {
      realRoot = await realpath(this.#vaultRoot);
    } catch (error) {
      return err(createFsError(relativePath, operation, error));
    }

    // Walk from the target upward until an existing path is found, rejecting symlinks
    // and confirming the resolved real ancestor stays within the real Vault root.
    let current = absolutePath;
    while (current !== this.#vaultRoot) {
      try {
        const entryStat = await lstat(current);
        if (entryStat.isSymbolicLink()) {
          return err({
            _tag: "FsError",
            path: relativePath,
            operation,
            message: "Symbolic links inside Vault paths are not permitted",
          });
        }
        const resolvedExisting = await realpath(current);
        if (!isInsideRoot(resolvedExisting, realRoot)) {
          return err({
            _tag: "FsError",
            path: relativePath,
            operation,
            message: "Resolved path escapes the Vault root",
          });
        }
        break;
      } catch (error) {
        if (!isErrnoCode(error, "ENOENT")) {
          return err(createFsError(relativePath, operation, error));
        }
        const parent = path.dirname(current);
        if (parent === current) {
          break;
        }
        current = parent;
      }
    }

    return ok(undefined);
  }

  async read(rawPath: RelativeNotePath, signal?: AbortSignal): Promise<Result<string, FsError>> {
    if (signal?.aborted) {
      return err(createAbortedFsError(rawPath, "read"));
    }

    const resolved = this.#resolveSafePath(rawPath, "read");
    if (!resolved.ok) {
      return resolved;
    }

    const safe = await this.#assertNoSymlinkEscape(
      resolved.value.absolute,
      resolved.value.relative,
      "read",
    );
    if (!safe.ok) {
      return safe;
    }

    try {
      const content = await readFile(resolved.value.absolute, "utf8");
      if (signal?.aborted) {
        return err(createAbortedFsError(resolved.value.relative, "read"));
      }
      return ok(content);
    } catch (error) {
      return err(createFsError(resolved.value.relative, "read", error));
    }
  }

  async write(
    rawPath: RelativeNotePath,
    content: string,
    signal?: AbortSignal,
  ): Promise<Result<void, FsError>> {
    if (signal?.aborted) {
      return err(createAbortedFsError(rawPath, "write"));
    }

    const resolved = this.#resolveSafePath(rawPath, "write");
    if (!resolved.ok) {
      return resolved;
    }

    const safe = await this.#assertNoSymlinkEscape(
      resolved.value.absolute,
      resolved.value.relative,
      "write",
    );
    if (!safe.ok) {
      return safe;
    }

    const dir = path.dirname(resolved.value.absolute);
    const baseName = path.basename(resolved.value.absolute);
    const tmpPath = path.join(dir, `.${baseName}.${randomBytes(6).toString("hex")}.tmp`);

    try {
      await mkdir(dir, { recursive: true });
      if (signal?.aborted) {
        return err(createAbortedFsError(resolved.value.relative, "write"));
      }
      await writeFile(tmpPath, content, "utf8");
      if (signal?.aborted) {
        await unlink(tmpPath).catch(() => undefined);
        return err(createAbortedFsError(resolved.value.relative, "write"));
      }
      this.#markSelfWrite(resolved.value.relative);
      await rename(tmpPath, resolved.value.absolute);
      this.#markSelfWrite(resolved.value.relative);
      return ok(undefined);
    } catch (error) {
      await unlink(tmpPath).catch(() => undefined);
      return err(createFsError(resolved.value.relative, "write", error));
    }
  }

  async delete(rawPath: RelativeNotePath, signal?: AbortSignal): Promise<Result<void, FsError>> {
    if (signal?.aborted) {
      return err(createAbortedFsError(rawPath, "delete"));
    }

    const resolved = this.#resolveSafePath(rawPath, "delete");
    if (!resolved.ok) {
      return resolved;
    }

    const safe = await this.#assertNoSymlinkEscape(
      resolved.value.absolute,
      resolved.value.relative,
      "delete",
    );
    if (!safe.ok) {
      return safe;
    }

    try {
      this.#markSelfWrite(resolved.value.relative);
      await unlink(resolved.value.absolute);
      this.#markSelfWrite(resolved.value.relative);
      return ok(undefined);
    } catch (error) {
      return err(createFsError(resolved.value.relative, "delete", error));
    }
  }

  async move(
    rawFrom: RelativeNotePath,
    rawTo: RelativeNotePath,
    signal?: AbortSignal,
  ): Promise<Result<void, FsError>> {
    if (signal?.aborted) {
      return err(createAbortedFsError(rawFrom, "move"));
    }

    const from = this.#resolveSafePath(rawFrom, "move");
    if (!from.ok) {
      return from;
    }

    const to = this.#resolveSafePath(rawTo, "move");
    if (!to.ok) {
      return to;
    }

    const safeFrom = await this.#assertNoSymlinkEscape(
      from.value.absolute,
      from.value.relative,
      "move",
    );
    if (!safeFrom.ok) {
      return safeFrom;
    }

    const safeTo = await this.#assertNoSymlinkEscape(to.value.absolute, to.value.relative, "move");
    if (!safeTo.ok) {
      return safeTo;
    }

    if (from.value.relative === to.value.relative) {
      return ok(undefined);
    }

    try {
      await mkdir(path.dirname(to.value.absolute), { recursive: true });
      if (signal?.aborted) {
        return err(createAbortedFsError(from.value.relative, "move"));
      }
      this.#markSelfWrite(from.value.relative);
      this.#markSelfWrite(to.value.relative);
      await rename(from.value.absolute, to.value.absolute);
      this.#markSelfWrite(from.value.relative);
      this.#markSelfWrite(to.value.relative);
      return ok(undefined);
    } catch (error) {
      return err(createFsError(from.value.relative, "move", error));
    }
  }

  async list(signal?: AbortSignal): Promise<Result<readonly RelativeNotePath[], FsError>> {
    if (signal?.aborted) {
      return err(createAbortedFsError("", "list"));
    }

    const results: RelativeNotePath[] = [];

    const walk = async (dir: string, prefix: string): Promise<Result<void, FsError>> => {
      if (signal?.aborted) {
        return err(createAbortedFsError(prefix, "list"));
      }

      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch (error) {
        return err(createFsError(prefix, "list", error));
      }

      for (const entry of entries) {
        if (entry.name.startsWith(".")) {
          continue;
        }
        const relPath = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`;
        const absPath = path.join(dir, entry.name);

        if (entry.isSymbolicLink()) {
          continue;
        }

        if (entry.isDirectory()) {
          const nested = await walk(absPath, relPath);
          if (!nested.ok) {
            return nested;
          }
          continue;
        }

        if (entry.isFile() && isAllowedVaultMarkdownPath(relPath)) {
          const validated = validateRelativeNotePath(relPath, "list");
          if (validated.ok) {
            results.push(validated.value);
          }
        }
      }

      return ok(undefined);
    };

    const walked = await walk(this.#vaultRoot, "");
    if (!walked.ok) {
      return walked;
    }

    results.sort(comparePosixPaths);
    return ok(results);
  }

  async stat(rawPath: RelativeNotePath, signal?: AbortSignal): Promise<Result<FileStat, FsError>> {
    if (signal?.aborted) {
      return err(createAbortedFsError(rawPath, "stat"));
    }

    const resolved = this.#resolveSafePath(rawPath, "stat");
    if (!resolved.ok) {
      return resolved;
    }

    const safe = await this.#assertNoSymlinkEscape(
      resolved.value.absolute,
      resolved.value.relative,
      "stat",
    );
    if (!safe.ok) {
      return safe;
    }

    try {
      const entryStat = await lstat(resolved.value.absolute);
      if (!entryStat.isFile()) {
        return err({
          _tag: "FsError",
          path: resolved.value.relative,
          operation: "stat",
          message: "Path is not a regular file",
        });
      }
      return ok({
        path: resolved.value.relative,
        bytes: entryStat.size,
        mtimeMs: entryStat.mtimeMs,
      });
    } catch (error) {
      return err(createFsError(resolved.value.relative, "stat", error));
    }
  }

  hash(content: string): Promise<string> {
    return Promise.resolve(createHash("sha256").update(content, "utf8").digest("hex"));
  }
}
