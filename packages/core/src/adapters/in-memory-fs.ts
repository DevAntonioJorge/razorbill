import { err, ok } from "@razorbill/protocol";
import type { RelativeNotePath, Result } from "@razorbill/protocol";

import type { AbortedError, FsError } from "../errors.ts";
import { computeSha256Hex, utf8ByteLength, validateRelativeNotePath } from "../path.ts";
import type { Clock, FileStat, FileSystemAdapter } from "../ports.ts";

interface StoredFile {
  readonly content: string;
  readonly bytes: number;
  readonly mtimeMs: number;
}

export interface InMemoryFileSystemOptions {
  readonly clock?: Clock;
  readonly initialFiles?: Readonly<Record<string, string>>;
}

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

const comparePosixPaths = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const defaultClock: Clock = {
  nowMs: () => Date.now(),
};

export class InMemoryFileSystemAdapter implements FileSystemAdapter {
  readonly #files = new Map<RelativeNotePath, StoredFile>();
  readonly #clock: Clock;

  constructor(options: InMemoryFileSystemOptions = {}) {
    this.#clock = options.clock ?? defaultClock;

    if (options.initialFiles) {
      const mtimeMs = this.#clock.nowMs();
      for (const [rawPath, content] of Object.entries(options.initialFiles)) {
        const validated = validateRelativeNotePath(rawPath, "init");
        if (!validated.ok) {
          throw new Error(`Invalid initial file path "${rawPath}": ${validated.error.message}`);
        }
        this.#files.set(validated.value, {
          content,
          bytes: utf8ByteLength(content),
          mtimeMs,
        });
      }
    }
  }

  read(path: RelativeNotePath, signal?: AbortSignal): Promise<Result<string, FsError>> {
    if (signal?.aborted) {
      return Promise.resolve(err(createAbortedFsError(path, "read")));
    }

    const validated = validateRelativeNotePath(path, "read");
    if (!validated.ok) {
      return Promise.resolve(validated);
    }

    const entry = this.#files.get(validated.value);
    if (!entry) {
      return Promise.resolve(
        err({
          _tag: "FsError",
          path: validated.value,
          operation: "read",
          message: "Note not found",
        }),
      );
    }

    return Promise.resolve(ok(entry.content));
  }

  write(
    path: RelativeNotePath,
    content: string,
    signal?: AbortSignal,
  ): Promise<Result<void, FsError>> {
    if (signal?.aborted) {
      return Promise.resolve(err(createAbortedFsError(path, "write")));
    }

    const validated = validateRelativeNotePath(path, "write");
    if (!validated.ok) {
      return Promise.resolve(validated);
    }

    // Build replacement entry completely before mutating the map (atomic swap semantics).
    const nextEntry: StoredFile = {
      content,
      bytes: utf8ByteLength(content),
      mtimeMs: this.#clock.nowMs(),
    };
    this.#files.set(validated.value, nextEntry);
    return Promise.resolve(ok(undefined));
  }

  delete(path: RelativeNotePath, signal?: AbortSignal): Promise<Result<void, FsError>> {
    if (signal?.aborted) {
      return Promise.resolve(err(createAbortedFsError(path, "delete")));
    }

    const validated = validateRelativeNotePath(path, "delete");
    if (!validated.ok) {
      return Promise.resolve(validated);
    }

    if (!this.#files.delete(validated.value)) {
      return Promise.resolve(
        err({
          _tag: "FsError",
          path: validated.value,
          operation: "delete",
          message: "Note not found",
        }),
      );
    }

    return Promise.resolve(ok(undefined));
  }

  move(
    from: RelativeNotePath,
    to: RelativeNotePath,
    signal?: AbortSignal,
  ): Promise<Result<void, FsError>> {
    if (signal?.aborted) {
      return Promise.resolve(err(createAbortedFsError(from, "move")));
    }

    const validFrom = validateRelativeNotePath(from, "move");
    if (!validFrom.ok) {
      return Promise.resolve(validFrom);
    }

    const validTo = validateRelativeNotePath(to, "move");
    if (!validTo.ok) {
      return Promise.resolve(validTo);
    }

    const source = this.#files.get(validFrom.value);
    if (!source) {
      return Promise.resolve(
        err({
          _tag: "FsError",
          path: validFrom.value,
          operation: "move",
          message: "Source note not found",
        }),
      );
    }

    if (validFrom.value === validTo.value) {
      return Promise.resolve(ok(undefined));
    }

    const nextEntry: StoredFile = {
      content: source.content,
      bytes: source.bytes,
      mtimeMs: this.#clock.nowMs(),
    };
    this.#files.set(validTo.value, nextEntry);
    this.#files.delete(validFrom.value);
    return Promise.resolve(ok(undefined));
  }

  list(signal?: AbortSignal): Promise<Result<readonly RelativeNotePath[], FsError>> {
    if (signal?.aborted) {
      return Promise.resolve(err(createAbortedFsError("", "list")));
    }

    const paths = Array.from(this.#files.keys()).sort(comparePosixPaths);
    return Promise.resolve(ok(paths));
  }

  stat(path: RelativeNotePath, signal?: AbortSignal): Promise<Result<FileStat, FsError>> {
    if (signal?.aborted) {
      return Promise.resolve(err(createAbortedFsError(path, "stat")));
    }

    const validated = validateRelativeNotePath(path, "stat");
    if (!validated.ok) {
      return Promise.resolve(validated);
    }

    const entry = this.#files.get(validated.value);
    if (!entry) {
      return Promise.resolve(
        err({
          _tag: "FsError",
          path: validated.value,
          operation: "stat",
          message: "Note not found",
        }),
      );
    }

    return Promise.resolve(
      ok({
        path: validated.value,
        bytes: entry.bytes,
        mtimeMs: entry.mtimeMs,
      }),
    );
  }

  hash(content: string): Promise<string> {
    return computeSha256Hex(content);
  }
}
