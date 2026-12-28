import type { NoteId, RelativeNotePath } from "@razorbill/protocol";

import type { Clock } from "./ports.ts";

export const MIN_RENAME_BYTES = 32;
export const DEFAULT_DEBOUNCE_MS = 300;

export interface VaultSnapshotEntry {
  readonly hash: string;
  readonly bytes: number;
  readonly noteId?: NoteId;
}

export type VaultSnapshotInput =
  | ReadonlyMap<RelativeNotePath, VaultSnapshotEntry>
  | Readonly<Record<string, VaultSnapshotEntry>>;

export interface CreateVaultEvent {
  readonly type: "create";
  readonly path: RelativeNotePath;
  readonly hash: string;
  readonly bytes: number;
}

export interface UpdateVaultEvent {
  readonly type: "update";
  readonly path: RelativeNotePath;
  readonly hash: string;
  readonly bytes: number;
  readonly previousHash: string;
  readonly noteId?: NoteId;
}

export interface RenameVaultEvent {
  readonly type: "rename";
  readonly from: RelativeNotePath;
  readonly to: RelativeNotePath;
  readonly hash: string;
  readonly bytes: number;
  readonly noteId?: NoteId;
}

export interface DeleteVaultEvent {
  readonly type: "delete";
  readonly path: RelativeNotePath;
  readonly previousHash: string;
  readonly previousBytes: number;
  readonly noteId?: NoteId;
}

export type VaultChangeEvent =
  | CreateVaultEvent
  | UpdateVaultEvent
  | RenameVaultEvent
  | DeleteVaultEvent;

interface PathEntry {
  readonly path: RelativeNotePath;
  readonly entry: VaultSnapshotEntry;
}

const normalizeSnapshot = (
  input: VaultSnapshotInput,
): Map<RelativeNotePath, VaultSnapshotEntry> => {
  const result = new Map<RelativeNotePath, VaultSnapshotEntry>();
  if (input instanceof Map) {
    for (const [path, entry] of input) {
      result.set(path, { ...entry });
    }
    return result;
  }

  for (const [path, entry] of Object.entries(input)) {
    result.set(path, { ...entry });
  }
  return result;
};

const groupByHash = (items: readonly PathEntry[]): Map<string, PathEntry[]> => {
  const grouped = new Map<string, PathEntry[]>();
  for (const item of items) {
    let bucket = grouped.get(item.entry.hash);
    if (!bucket) {
      bucket = [];
      grouped.set(item.entry.hash, bucket);
    }
    bucket.push(item);
  }
  return grouped;
};

const eventSortKey = (event: VaultChangeEvent): string =>
  event.type === "rename" ? event.from : event.path;

const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const TYPE_ORDER: Readonly<Record<VaultChangeEvent["type"], number>> = {
  delete: 0,
  rename: 1,
  update: 2,
  create: 3,
};

export const classifyVaultChanges = (
  previousSnapshot: VaultSnapshotInput,
  currentSnapshot: VaultSnapshotInput,
): readonly VaultChangeEvent[] => {
  const previous = normalizeSnapshot(previousSnapshot);
  const current = normalizeSnapshot(currentSnapshot);

  const deleted: PathEntry[] = [];
  const created: PathEntry[] = [];
  const survivingHashes = new Set<string>();
  const events: VaultChangeEvent[] = [];

  for (const [path, prev] of previous) {
    const curr = current.get(path);
    if (!curr) {
      deleted.push({ path, entry: prev });
      continue;
    }

    survivingHashes.add(curr.hash);
    if (curr.hash !== prev.hash) {
      events.push({
        type: "update",
        path,
        hash: curr.hash,
        bytes: curr.bytes,
        previousHash: prev.hash,
        ...(prev.noteId !== undefined ? { noteId: prev.noteId } : {}),
      });
    }
  }

  for (const [path, curr] of current) {
    if (!previous.has(path)) {
      created.push({ path, entry: curr });
    }
  }

  const deletedByHash = groupByHash(deleted);
  const createdByHash = groupByHash(created);
  const matchedDeleted = new Set<RelativeNotePath>();
  const matchedCreated = new Set<RelativeNotePath>();

  for (const [hash, delEntries] of deletedByHash) {
    const creEntries = createdByHash.get(hash);
    if (
      delEntries.length !== 1 ||
      !creEntries ||
      creEntries.length !== 1 ||
      survivingHashes.has(hash)
    ) {
      continue;
    }

    const del = delEntries[0];
    const cre = creEntries[0];
    if (!del || !cre) continue;
    if (del.entry.bytes < MIN_RENAME_BYTES || cre.entry.bytes < MIN_RENAME_BYTES) {
      continue;
    }

    matchedDeleted.add(del.path);
    matchedCreated.add(cre.path);
    events.push({
      type: "rename",
      from: del.path,
      to: cre.path,
      hash,
      bytes: cre.entry.bytes,
      ...(del.entry.noteId !== undefined ? { noteId: del.entry.noteId } : {}),
    });
  }

  for (const del of deleted) {
    if (matchedDeleted.has(del.path)) continue;
    events.push({
      type: "delete",
      path: del.path,
      previousHash: del.entry.hash,
      previousBytes: del.entry.bytes,
      ...(del.entry.noteId !== undefined ? { noteId: del.entry.noteId } : {}),
    });
  }

  for (const cre of created) {
    if (matchedCreated.has(cre.path)) continue;
    events.push({
      type: "create",
      path: cre.path,
      hash: cre.entry.hash,
      bytes: cre.entry.bytes,
    });
  }

  events.sort(
    (a, b) =>
      compareStrings(eventSortKey(a), eventSortKey(b)) || TYPE_ORDER[a.type] - TYPE_ORDER[b.type],
  );
  return events;
};

export interface GuardedHashDetectorOptions {
  readonly clock: Clock;
  readonly initialSnapshot?: VaultSnapshotInput;
  readonly debounceMs?: number;
}

export class GuardedHashDetector {
  readonly #clock: Clock;
  readonly #debounceMs: number;
  #committed: Map<RelativeNotePath, VaultSnapshotEntry>;
  #pending: Map<RelativeNotePath, VaultSnapshotEntry> | null = null;
  #lastEventMs: number | null = null;

  constructor(options: GuardedHashDetectorOptions) {
    this.#clock = options.clock;
    this.#debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    if (!Number.isFinite(this.#debounceMs) || this.#debounceMs < 0) {
      throw new RangeError(
        `debounceMs must be finite and >= 0, received ${String(this.#debounceMs)}`,
      );
    }
    this.#committed = options.initialSnapshot
      ? normalizeSnapshot(options.initialSnapshot)
      : new Map();
  }

  record(snapshot: VaultSnapshotInput): void {
    this.#pending = normalizeSnapshot(snapshot);
    this.#lastEventMs = this.#clock.nowMs();
  }

  hasPending(): boolean {
    return this.#pending !== null;
  }

  nextFlushMs(): number | null {
    if (this.#lastEventMs === null) return null;
    return this.#lastEventMs + this.#debounceMs;
  }

  flushIfReady(): readonly VaultChangeEvent[] | null {
    if (this.#pending === null || this.#lastEventMs === null) {
      return null;
    }
    if (this.#clock.nowMs() - this.#lastEventMs < this.#debounceMs) {
      return null;
    }
    return this.flushNow();
  }

  flushNow(): readonly VaultChangeEvent[] {
    if (this.#pending === null) {
      return [];
    }
    const next = this.#pending;
    const events = classifyVaultChanges(this.#committed, next);
    this.#committed = next;
    this.#pending = null;
    this.#lastEventMs = null;
    return events;
  }

  getCommittedSnapshot(): ReadonlyMap<RelativeNotePath, VaultSnapshotEntry> {
    return new Map(this.#committed);
  }
}
