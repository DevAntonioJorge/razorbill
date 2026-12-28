import {
  ChangesResponseSchema,
  ConflictResponseSchema,
  DeleteNoteResponseSchema,
  NoteIdSchema,
  PutNoteRequestSchema,
  PutNoteResponseSchema,
  err,
  ok,
} from "@razorbill/protocol";
import type {
  ChangeEntry,
  ChangesResponse,
  ConflictResponse,
  DeleteNoteResponse,
  HealthResponse,
  NoteId,
  PayloadEncoding,
  PutNoteRequest,
  PutNoteResponse,
  RelativeNotePath,
  Result,
} from "@razorbill/protocol";

import type { AbortedError, SyncError } from "../errors.ts";
import { computeSha256Hex } from "../path.ts";
import type { Clock, SyncTransport } from "../ports.ts";

const MIN_CHANGES_LIMIT = 1;
const MAX_CHANGES_LIMIT = 500;

interface StoredNote {
  readonly noteId: NoteId;
  readonly path: RelativeNotePath;
  readonly currentRev: number;
  readonly deleted: boolean;
  readonly encoding: PayloadEncoding;
  readonly content: string | null;
  readonly contentHash: string | null;
  readonly updatedAt: number;
}

export interface InMemorySyncServerOptions {
  readonly clock?: Clock;
  readonly allowedTokens?: readonly string[];
}

export interface InMemorySyncTransportOptions {
  readonly server: InMemorySyncServer;
  readonly token?: string;
}

const defaultClock: Clock = {
  nowMs: () => Date.now(),
};

const createAbortedError = (): AbortedError => ({
  _tag: "AbortedError",
  message: "Sync request aborted",
});

const storedNoteToChangeEntry = (note: StoredNote): ChangeEntry => ({
  noteId: note.noteId,
  rev: note.currentRev,
  path: note.path,
  deleted: note.deleted,
  encoding: note.encoding,
  content: note.content,
  contentHash: note.contentHash,
  updatedAt: note.updatedAt,
});

const cloneChangeEntry = (entry: ChangeEntry): ChangeEntry => ({ ...entry });

const buildConflictResponse = (existing: StoredNote | undefined): ConflictResponse => {
  if (!existing) {
    return ConflictResponseSchema.parse({
      conflict: true,
      currentRev: 0,
      deleted: false,
    });
  }
  return ConflictResponseSchema.parse({
    conflict: true,
    currentRev: existing.currentRev,
    deleted: existing.deleted,
    note: storedNoteToChangeEntry(existing),
  });
};

export class InMemorySyncServer {
  readonly #clock: Clock;
  readonly #allowedTokens: Set<string> | null;
  readonly #revokedTokens = new Set<string>();
  readonly #notes = new Map<NoteId, StoredNote>();
  readonly #revisions: ChangeEntry[] = [];

  constructor(options: InMemorySyncServerOptions = {}) {
    this.#clock = options.clock ?? defaultClock;
    this.#allowedTokens = options.allowedTokens ? new Set(options.allowedTokens) : null;
  }

  createTransport(token = "in-memory-token"): InMemorySyncTransport {
    return new InMemorySyncTransport({ server: this, token });
  }

  revokeToken(token: string): void {
    this.#revokedTokens.add(token);
  }

  restoreToken(token: string): void {
    this.#revokedTokens.delete(token);
  }

  getNote(noteId: NoteId): ChangeEntry | null {
    const note = this.#notes.get(noteId);
    return note ? storedNoteToChangeEntry(note) : null;
  }

  getRevisionCount(): number {
    return this.#revisions.length;
  }

  health(): HealthResponse {
    return {
      ok: true,
      runtime: "in-memory",
      journalMode: "memory",
    };
  }

  async putNote(
    noteId: NoteId,
    request: PutNoteRequest,
    token: string,
  ): Promise<Result<PutNoteResponse, SyncError>> {
    if (!this.#isTokenValid(token)) {
      return err({ _tag: "UnauthorizedError", message: "Sync server rejected device token" });
    }

    const parsedNoteId = NoteIdSchema.safeParse(noteId);
    if (!parsedNoteId.success) {
      return err({
        _tag: "NetworkError",
        status: 400,
        message: "Invalid noteId",
        cause: parsedNoteId.error,
      });
    }

    const parsedBody = PutNoteRequestSchema.safeParse(request);
    if (!parsedBody.success) {
      return err({
        _tag: "NetworkError",
        status: 400,
        message: "Invalid PUT note request",
        cause: parsedBody.error,
      });
    }

    if (parsedBody.data.encoding === "e2e-v1") {
      return err({
        _tag: "UnsupportedEncodingError",
        encoding: parsedBody.data.encoding,
        message: `Sync server rejected unsupported encoding "${parsedBody.data.encoding}"`,
      });
    }

    const computedHash = await computeSha256Hex(parsedBody.data.content);
    if (parsedBody.data.contentHash !== undefined && parsedBody.data.contentHash !== computedHash) {
      return err({
        _tag: "NetworkError",
        status: 400,
        message: "Content hash mismatch",
      });
    }

    const existing = this.#notes.get(parsedNoteId.data);
    const currentRev = existing?.currentRev ?? 0;

    if (parsedBody.data.baseRev !== currentRev) {
      const conflict = buildConflictResponse(existing);
      return err({
        _tag: "ConflictError",
        noteId: parsedNoteId.data,
        conflict,
        message: `Revision conflict for note "${parsedNoteId.data}" (currentRev=${String(conflict.currentRev)})`,
      });
    }

    const rev = this.#revisions.length + 1;
    const updatedAt = Math.max(0, Math.floor(this.#clock.nowMs()));
    const stored: StoredNote = {
      noteId: parsedNoteId.data,
      path: parsedBody.data.path,
      currentRev: rev,
      deleted: false,
      encoding: parsedBody.data.encoding,
      content: parsedBody.data.content,
      contentHash: computedHash,
      updatedAt,
    };

    this.#notes.set(parsedNoteId.data, stored);
    this.#revisions.push(storedNoteToChangeEntry(stored));

    return ok(
      PutNoteResponseSchema.parse({
        noteId: parsedNoteId.data,
        rev,
        contentHash: computedHash,
        encoding: parsedBody.data.encoding,
      }),
    );
  }

  deleteNote(
    noteId: NoteId,
    baseRev: number,
    token: string,
  ): Result<DeleteNoteResponse, SyncError> {
    if (!this.#isTokenValid(token)) {
      return err({ _tag: "UnauthorizedError", message: "Sync server rejected device token" });
    }

    const existing = this.#notes.get(noteId);
    if (!existing) {
      return err({
        _tag: "NotFoundError",
        target: noteId,
        message: `Note "${noteId}" not found on sync server`,
      });
    }

    if (baseRev !== existing.currentRev) {
      const conflict = buildConflictResponse(existing);
      return err({
        _tag: "ConflictError",
        noteId,
        conflict,
        message: `Revision conflict for note "${noteId}" (currentRev=${String(conflict.currentRev)})`,
      });
    }

    const rev = this.#revisions.length + 1;
    const updatedAt = Math.max(0, Math.floor(this.#clock.nowMs()));
    const tombstone: StoredNote = {
      noteId,
      path: existing.path,
      currentRev: rev,
      deleted: true,
      encoding: existing.encoding,
      content: null,
      contentHash: null,
      updatedAt,
    };

    this.#notes.set(noteId, tombstone);
    this.#revisions.push(storedNoteToChangeEntry(tombstone));

    return ok(
      DeleteNoteResponseSchema.parse({
        noteId,
        rev,
        tombstone: true,
      }),
    );
  }

  getChanges(since: number, limit: number, token: string): Result<ChangesResponse, SyncError> {
    if (!this.#isTokenValid(token)) {
      return err({ _tag: "UnauthorizedError", message: "Sync server rejected device token" });
    }

    const safeSince = Math.max(0, Math.floor(since));
    const clampedLimit = Math.min(
      MAX_CHANGES_LIMIT,
      Math.max(MIN_CHANGES_LIMIT, Math.floor(limit)),
    );
    const remaining = this.#revisions.slice(safeSince);
    const hasMore = remaining.length > clampedLimit;
    const page = (hasMore ? remaining.slice(0, clampedLimit) : remaining).map(cloneChangeEntry);
    const lastEntry = page[page.length - 1];
    const cursor = lastEntry === undefined ? safeSince : lastEntry.rev;

    return ok(
      ChangesResponseSchema.parse({
        cursor,
        hasMore,
        changes: page,
      }),
    );
  }

  #isTokenValid(token: string): boolean {
    if (token.trim().length === 0 || this.#revokedTokens.has(token)) {
      return false;
    }
    if (this.#allowedTokens !== null && !this.#allowedTokens.has(token)) {
      return false;
    }
    return true;
  }
}

export class InMemorySyncTransport implements SyncTransport {
  readonly #server: InMemorySyncServer;
  readonly #token: string;

  constructor(options: InMemorySyncTransportOptions) {
    this.#server = options.server;
    this.#token = options.token ?? "in-memory-token";
  }

  health(signal?: AbortSignal): Promise<Result<HealthResponse, SyncError>> {
    if (signal?.aborted) {
      return Promise.resolve(err(createAbortedError()));
    }
    return Promise.resolve(ok(this.#server.health()));
  }

  async putNote(
    noteId: NoteId,
    request: PutNoteRequest,
    signal?: AbortSignal,
  ): Promise<Result<PutNoteResponse, SyncError>> {
    if (signal?.aborted) {
      return err(createAbortedError());
    }
    const result = await this.#server.putNote(noteId, request, this.#token);
    if (signal?.aborted) {
      return err(createAbortedError());
    }
    return result;
  }

  deleteNote(
    noteId: NoteId,
    baseRev: number,
    signal?: AbortSignal,
  ): Promise<Result<DeleteNoteResponse, SyncError>> {
    if (signal?.aborted) {
      return Promise.resolve(err(createAbortedError()));
    }
    return Promise.resolve(this.#server.deleteNote(noteId, baseRev, this.#token));
  }

  getChanges(
    since: number,
    limit: number,
    signal?: AbortSignal,
  ): Promise<Result<ChangesResponse, SyncError>> {
    if (signal?.aborted) {
      return Promise.resolve(err(createAbortedError()));
    }
    return Promise.resolve(this.#server.getChanges(since, limit, this.#token));
  }
}
