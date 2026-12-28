import { watch } from "node:fs";

import {
  DEFAULT_DEBOUNCE_MS,
  GuardedHashDetector,
  validateRelativeNotePath,
  type Clock,
  type MetaStore,
  type VaultChangeEvent,
  type VaultSnapshotEntry,
} from "@razorbill/core";
import type { NoteId, RelativeNotePath } from "@razorbill/protocol";

import { isAllowedVaultMarkdownPath, type NodeFileSystemAdapter } from "./node-fs-adapter.ts";

export interface NativeFsWatcherHandle {
  close(): void;
}

export type NativeWatchListener = (eventType: string, filename: string | Buffer | null) => void;

export type VaultWatchFactory = (
  vaultRoot: string,
  options: { readonly recursive: boolean },
  listener: NativeWatchListener,
) => NativeFsWatcherHandle;

export type VaultSnapshot = Record<RelativeNotePath, VaultSnapshotEntry>;

export interface VaultWatcherOptions {
  readonly fs: NodeFileSystemAdapter;
  readonly meta: MetaStore;
  readonly onChanges: (events: readonly VaultChangeEvent[]) => void | Promise<void>;
  readonly clock?: Clock | undefined;
  readonly debounceMs?: number | undefined;
  readonly watchFn?: VaultWatchFactory | undefined;
  readonly scheduleFn?: ((callback: () => void, delayMs: number) => unknown) | undefined;
  readonly cancelFn?: ((handle: unknown) => void) | undefined;
}

const defaultClock: Clock = {
  nowMs: () => Date.now(),
};

const defaultWatchFactory: VaultWatchFactory = (vaultRoot, options, listener) =>
  watch(vaultRoot, options, (eventType, filename) => {
    listener(eventType, filename);
  });

const normalizeWatchFilename = (filename: string | Buffer | null): string | null => {
  if (filename === null) {
    return null;
  }
  const text = typeof filename === "string" ? filename : filename.toString("utf8");
  const normalized = text.replace(/\\/g, "/").replace(/^\/+/, "");
  return normalized.length === 0 ? null : normalized;
};

export const shouldIgnoreWatchPath = (relativePath: string): boolean =>
  !isAllowedVaultMarkdownPath(relativePath);

export const scanVaultSnapshot = async (
  fs: NodeFileSystemAdapter,
  meta: MetaStore,
  signal?: AbortSignal,
): Promise<VaultSnapshot> => {
  const listResult = await fs.list(signal);
  if (!listResult.ok) {
    throw new Error(`Failed to scan Vault directory: ${listResult.error.message}`);
  }

  const allMetas = await meta.listNoteMeta();
  const noteIdByPath = new Map<RelativeNotePath, NoteId>();
  for (const item of allMetas) {
    if (!item.deleted) {
      noteIdByPath.set(item.path, item.noteId);
    }
  }

  const snapshot: VaultSnapshot = {};
  for (const relPath of listResult.value) {
    const readResult = await fs.read(relPath, signal);
    if (!readResult.ok) {
      // Skip files that disappeared mid-scan; the next event/scan will reconcile state.
      continue;
    }
    const statResult = await fs.stat(relPath, signal);
    if (!statResult.ok) {
      continue;
    }
    const hash = await fs.hash(readResult.value);
    const noteId = noteIdByPath.get(relPath);
    snapshot[relPath] = {
      hash,
      bytes: statResult.value.bytes,
      ...(noteId !== undefined ? { noteId } : {}),
    };
  }

  return snapshot;
};

const isEnoent = (cause: unknown): boolean =>
  typeof cause === "object" &&
  cause !== null &&
  "code" in cause &&
  (cause as { code?: unknown }).code === "ENOENT";

export class VaultWatcher {
  readonly #fs: NodeFileSystemAdapter;
  readonly #meta: MetaStore;
  readonly #onChanges: (events: readonly VaultChangeEvent[]) => void | Promise<void>;
  readonly #clock: Clock;
  readonly #debounceMs: number;
  readonly #watchFn: VaultWatchFactory;
  readonly #scheduleFn: (callback: () => void, delayMs: number) => unknown;
  readonly #cancelFn: (handle: unknown) => void;
  #detector: GuardedHashDetector | null = null;
  #handle: NativeFsWatcherHandle | null = null;
  #pendingTimer: { readonly cancel: () => void } | null = null;
  #selfWriteQueue: Promise<void> = Promise.resolve();
  #generation = 0;
  #running = false;

  constructor(options: VaultWatcherOptions) {
    this.#fs = options.fs;
    this.#meta = options.meta;
    this.#onChanges = options.onChanges;
    this.#clock = options.clock ?? defaultClock;
    this.#debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.#watchFn = options.watchFn ?? defaultWatchFactory;
    if (options.scheduleFn) {
      const schedule = options.scheduleFn;
      const cancel = options.cancelFn ?? (() => undefined);
      this.#scheduleFn = (callback, delayMs) => schedule(callback, delayMs);
      this.#cancelFn = cancel;
    } else {
      const handles = new Map<unknown, ReturnType<typeof globalThis.setTimeout>>();
      this.#scheduleFn = (callback, delayMs) => {
        const timer = globalThis.setTimeout(() => {
          handles.delete(timer);
          callback();
        }, delayMs);
        handles.set(timer, timer);
        return timer;
      };
      this.#cancelFn = (handle) => {
        const timer = handles.get(handle);
        if (timer !== undefined) {
          handles.delete(handle);
          globalThis.clearTimeout(timer);
        }
      };
    }
  }

  isRunning(): boolean {
    return this.#running;
  }

  hasPendingFlush(): boolean {
    return this.#pendingTimer !== null;
  }

  async start(): Promise<void> {
    if (this.#running) {
      return;
    }

    const initialSnapshot = await scanVaultSnapshot(this.#fs, this.#meta);
    this.#detector = new GuardedHashDetector({
      clock: this.#clock,
      debounceMs: this.#debounceMs,
      initialSnapshot,
    });

    this.#handle = this.#watchFn(this.#fs.getVaultRoot(), { recursive: true }, (_event, raw) => {
      this.#handleNativeEvent(raw);
    });
    this.#running = true;
  }

  stop(): void {
    this.#generation += 1;
    this.#clearPendingTimer();
    if (this.#handle) {
      this.#handle.close();
      this.#handle = null;
    }
    this.#running = false;
  }

  #clearPendingTimer(): void {
    if (this.#pendingTimer !== null) {
      this.#pendingTimer.cancel();
      this.#pendingTimer = null;
    }
  }

  #handleNativeEvent(rawFilename: string | Buffer | null): void {
    const relPath = normalizeWatchFilename(rawFilename);
    if (relPath === null) {
      // Some platforms emit null filenames for directory changes; schedule a reconciliation scan.
      this.#scheduleFlush();
      return;
    }

    if (shouldIgnoreWatchPath(relPath)) {
      return;
    }

    if (this.#fs.isRecentSelfWrite(relPath)) {
      this.#enqueueSelfWriteRefresh(relPath);
      return;
    }

    this.#scheduleFlush();
  }

  #enqueueSelfWriteRefresh(relPath: string): void {
    const validated = validateRelativeNotePath(relPath, "watch");
    if (!validated.ok) {
      return;
    }
    const generation = this.#generation;
    const run = this.#selfWriteQueue.then(() =>
      this.#refreshSelfWriteEntry(validated.value, generation),
    );
    this.#selfWriteQueue = run.then(
      () => undefined,
      () => undefined,
    );
  }

  async #refreshSelfWriteEntry(relPath: RelativeNotePath, generation: number): Promise<void> {
    if (generation !== this.#generation || !this.#detector) {
      return;
    }

    const [readResult, statResult] = await Promise.all([
      this.#fs.read(relPath),
      this.#fs.stat(relPath),
    ]);

    if (generation !== this.#generation || !this.#detector) {
      return;
    }

    const nextBaseline = new Map(this.#detector.getCommittedSnapshot());

    if (!readResult.ok || !statResult.ok) {
      const missing =
        (!readResult.ok && isEnoent(readResult.error.cause)) ||
        (!statResult.ok && isEnoent(statResult.error.cause));
      if (!missing) {
        return;
      }
      nextBaseline.delete(relPath);
      this.#detector = new GuardedHashDetector({
        clock: this.#clock,
        debounceMs: this.#debounceMs,
        initialSnapshot: nextBaseline,
      });
      return;
    }

    const [hash, allMetas] = await Promise.all([
      this.#fs.hash(readResult.value),
      this.#meta.listNoteMeta(),
    ]);

    if (generation !== this.#generation || !this.#detector) {
      return;
    }

    let noteId: NoteId | undefined;
    for (const item of allMetas) {
      if (!item.deleted && item.path === relPath) {
        noteId = item.noteId;
        break;
      }
    }

    const committed = new Map(this.#detector.getCommittedSnapshot());
    committed.set(relPath, {
      hash,
      bytes: statResult.value.bytes,
      ...(noteId !== undefined ? { noteId } : {}),
    });
    this.#detector = new GuardedHashDetector({
      clock: this.#clock,
      debounceMs: this.#debounceMs,
      initialSnapshot: committed,
    });
  }

  #scheduleFlush(): void {
    this.#clearPendingTimer();
    const handle = this.#scheduleFn(() => {
      this.#pendingTimer = null;
      void this.flushNow();
    }, this.#debounceMs);
    this.#pendingTimer = {
      cancel: () => {
        this.#cancelFn(handle);
      },
    };
  }

  async flushNow(): Promise<readonly VaultChangeEvent[]> {
    this.#clearPendingTimer();
    await this.#selfWriteQueue;
    if (!this.#detector) {
      const initialSnapshot = await scanVaultSnapshot(this.#fs, this.#meta);
      this.#detector = new GuardedHashDetector({
        clock: this.#clock,
        debounceMs: this.#debounceMs,
        initialSnapshot,
      });
      return [];
    }

    const snapshot = await scanVaultSnapshot(this.#fs, this.#meta);
    this.#detector.record(snapshot);
    const events = this.#detector.flushNow();
    if (events.length > 0) {
      await this.#onChanges(events);
    }
    return events;
  }
}
