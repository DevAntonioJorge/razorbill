import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  ChangeEntry,
  ChangesResponse,
  ConflictResponse,
  DeleteNoteResponse,
  PayloadEncoding,
  PutNoteResponse,
} from "@razorbill/protocol";

import { generateDeviceToken, sha256Hex } from "./crypto.ts";

export const SCHEMA_VERSION = "2";
const DEFAULT_USER_ID = "default";

type UserRecord = {
  readonly id: string;
  readonly email: string;
  readonly passwordHash: string;
  readonly createdAt: number;
};

type CreateUserOutcome =
  | {
      readonly kind: "ok";
      readonly user: UserRecord;
      readonly device: DeviceRecord;
      readonly token: string;
    }
  | { readonly kind: "email_exists" };

export type DeviceRecord = {
  readonly id: string;
  readonly userId: string;
  readonly label: string;
  readonly tokenPrefix: string;
  readonly lastCursor: number;
  readonly createdAt: number;
  readonly lastSeenAt: number | null;
  readonly revokedAt: number | null;
};

export type CreatedDeviceToken = {
  readonly device: DeviceRecord;
  readonly token: string;
};

export type PutNoteParams = {
  readonly noteId: string;
  readonly path: string;
  readonly baseRev: number;
  readonly encoding: PayloadEncoding;
  readonly content: string;
  readonly contentHash: string;
  readonly deviceId: string;
  readonly userId?: string;
};

export type PutNoteOutcome =
  | { readonly kind: "ok"; readonly response: PutNoteResponse }
  | { readonly kind: "conflict"; readonly response: ConflictResponse };

export type DeleteNoteParams = {
  readonly noteId: string;
  readonly baseRev: number;
  readonly deviceId: string;
  readonly userId?: string;
};

export type DeleteNoteOutcome =
  | { readonly kind: "ok"; readonly response: DeleteNoteResponse }
  | { readonly kind: "not_found" }
  | { readonly kind: "conflict"; readonly response: ConflictResponse };

export type GetChangesParams = {
  readonly since: number;
  readonly limit: number;
  readonly deviceId: string;
  readonly userId?: string;
};

export type SyncDatabaseOptions = {
  readonly now?: () => number;
};

export type SyncDatabase = {
  getJournalMode: () => string;
  getSchemaVersion: () => string | null;
  createUser: (params: {
    readonly email: string;
    readonly passwordHash: string;
    readonly deviceLabel?: string;
  }) => CreateUserOutcome;
  findUserByEmail: (email: string) => UserRecord | null;
  createDevice: (label: string, userId?: string) => CreatedDeviceToken;
  listDevices: () => DeviceRecord[];
  revokeDevice: (deviceId: string) => DeviceRecord | null;
  authenticateToken: (rawToken: string) => DeviceRecord | null;
  putNote: (params: PutNoteParams) => PutNoteOutcome;
  deleteNote: (params: DeleteNoteParams) => DeleteNoteOutcome;
  getChanges: (params: GetChangesParams) => ChangesResponse;
  checkpointAndClose: () => void;
};

type UserRow = {
  id: string;
  email: string;
  password_hash: string;
  created_at: number;
};

type DeviceRow = {
  id: string;
  user_id: string;
  label: string;
  token_prefix: string;
  last_cursor: number;
  created_at: number;
  last_seen_at: number | null;
  revoked_at: number | null;
};

type NoteRow = {
  note_id: string;
  path: string;
  current_rev: number;
  deleted: number;
  content_hash: string | null;
  encoding: PayloadEncoding;
  content: string | null;
  updated_at: number;
  updated_by_device: string;
};

type RevisionRow = {
  rev: number;
  note_id: string;
  path: string;
  deleted: number;
  content_hash: string | null;
  encoding: PayloadEncoding;
  content: string | null;
  created_at: number;
};

type MetaRow = {
  value: string;
};

type PragmaJournalModeRow = {
  journal_mode: string;
};

const toUserRecord = (row: UserRow): UserRecord => ({
  id: row.id,
  email: row.email,
  passwordHash: row.password_hash,
  createdAt: row.created_at,
});

const toDeviceRecord = (row: DeviceRow): DeviceRecord => ({
  id: row.id,
  userId: row.user_id,
  label: row.label,
  tokenPrefix: row.token_prefix,
  lastCursor: row.last_cursor,
  createdAt: row.created_at,
  lastSeenAt: row.last_seen_at,
  revokedAt: row.revoked_at,
});

const noteRowToChangeEntry = (row: NoteRow): ChangeEntry => ({
  noteId: row.note_id,
  rev: row.current_rev,
  path: row.path,
  deleted: row.deleted !== 0,
  encoding: row.encoding,
  content: row.content,
  contentHash: row.content_hash,
  updatedAt: row.updated_at,
});

const revisionRowToChangeEntry = (row: RevisionRow): ChangeEntry => ({
  noteId: row.note_id,
  rev: row.rev,
  path: row.path,
  deleted: row.deleted !== 0,
  encoding: row.encoding,
  content: row.content,
  contentHash: row.content_hash,
  updatedAt: row.created_at,
});

const buildConflictResponse = (existing: NoteRow | null): ConflictResponse => {
  if (existing === null) {
    return {
      conflict: true,
      currentRev: 0,
      deleted: false,
    };
  }
  return {
    conflict: true,
    currentRev: existing.current_rev,
    deleted: existing.deleted !== 0,
    note: noteRowToChangeEntry(existing),
  };
};

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT 'default',
  label TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  last_cursor INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER,
  revoked_at INTEGER
);

CREATE TABLE IF NOT EXISTS notes (
  user_id TEXT NOT NULL DEFAULT 'default',
  note_id TEXT NOT NULL,
  path TEXT NOT NULL,
  current_rev INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT,
  encoding TEXT NOT NULL,
  content TEXT,
  updated_at INTEGER NOT NULL,
  updated_by_device TEXT NOT NULL,
  PRIMARY KEY (user_id, note_id)
);

CREATE TABLE IF NOT EXISTS revisions (
  rev INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL DEFAULT 'default',
  note_id TEXT NOT NULL,
  path TEXT NOT NULL,
  deleted INTEGER NOT NULL,
  content_hash TEXT,
  encoding TEXT NOT NULL,
  content TEXT,
  device_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_revisions_note_id ON revisions(user_id, note_id);
CREATE INDEX IF NOT EXISTS idx_revisions_user_rev ON revisions(user_id, rev);
`;

export const createSyncDatabase = (
  dbPath: string,
  options: SyncDatabaseOptions = {},
): SyncDatabase => {
  const now = options.now ?? (() => Date.now());

  if (dbPath !== ":memory:") {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath, { create: true });
  let closed = false;

  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 3000;");

  db.transaction(() => {
    db.exec(SCHEMA_SQL);
    db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)").run(
      "schema_version",
      SCHEMA_VERSION,
    );
  })();

  const selectJournalMode = db.prepare<PragmaJournalModeRow, []>("PRAGMA journal_mode;");
  const selectMetaValue = db.prepare<MetaRow, [string]>("SELECT value FROM meta WHERE key = ?;");

  const insertUserStmt = db.prepare<never, [string, string, string, number]>(
    `INSERT INTO users (id, email, password_hash, created_at)
     VALUES (?, ?, ?, ?);`,
  );

  const selectUserByEmailStmt = db.prepare<UserRow, [string]>(
    `SELECT id, email, password_hash, created_at
     FROM users
     WHERE email = ?;`,
  );

  const insertDeviceStmt = db.prepare<never, [string, string, string, string, string, number]>(
    `INSERT INTO devices (id, user_id, label, token_prefix, token_hash, last_cursor, created_at, last_seen_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, NULL, NULL);`,
  );

  const selectDeviceByIdStmt = db.prepare<DeviceRow, [string]>(
    `SELECT id, user_id, label, token_prefix, last_cursor, created_at, last_seen_at, revoked_at
     FROM devices
     WHERE id = ?;`,
  );

  const listDevicesStmt = db.prepare<DeviceRow, []>(
    `SELECT id, user_id, label, token_prefix, last_cursor, created_at, last_seen_at, revoked_at
     FROM devices
     ORDER BY created_at ASC, id ASC;`,
  );

  const revokeDeviceStmt = db.prepare<never, [number, string]>(
    `UPDATE devices
     SET revoked_at = COALESCE(revoked_at, ?)
     WHERE id = ?;`,
  );

  const selectActiveDeviceByHashStmt = db.prepare<DeviceRow, [string]>(
    `SELECT id, user_id, label, token_prefix, last_cursor, created_at, last_seen_at, revoked_at
     FROM devices
     WHERE token_hash = ? AND revoked_at IS NULL;`,
  );

  const updateDeviceLastSeenStmt = db.prepare<never, [number, string]>(
    "UPDATE devices SET last_seen_at = ? WHERE id = ?;",
  );

  const updateDeviceCursorStmt = db.prepare<never, [number, string]>(
    "UPDATE devices SET last_cursor = MAX(last_cursor, ?) WHERE id = ?;",
  );

  const selectNoteStmt = db.prepare<NoteRow, [string, string]>(
    `SELECT note_id, path, current_rev, deleted, content_hash, encoding, content, updated_at, updated_by_device
     FROM notes
     WHERE user_id = ? AND note_id = ?;`,
  );

  const insertRevisionStmt = db.prepare<
    never,
    [string, string, string, number, string | null, PayloadEncoding, string | null, string, number]
  >(
    `INSERT INTO revisions (user_id, note_id, path, deleted, content_hash, encoding, content, device_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
  );

  const upsertNoteStmt = db.prepare<
    never,
    [string, string, string, number, string, PayloadEncoding, string, number, string]
  >(
    `INSERT INTO notes (user_id, note_id, path, current_rev, deleted, content_hash, encoding, content, updated_at, updated_by_device)
     VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, note_id) DO UPDATE SET
       path = excluded.path,
       current_rev = excluded.current_rev,
       deleted = 0,
       content_hash = excluded.content_hash,
       encoding = excluded.encoding,
       content = excluded.content,
       updated_at = excluded.updated_at,
       updated_by_device = excluded.updated_by_device;`,
  );

  const tombstoneNoteStmt = db.prepare<never, [number, number, string, string, string]>(
    `UPDATE notes
     SET current_rev = ?, deleted = 1, content_hash = NULL, content = NULL, updated_at = ?, updated_by_device = ?
     WHERE user_id = ? AND note_id = ?;`,
  );

  const selectRevisionsSinceStmt = db.prepare<RevisionRow, [string, number, number]>(
    `SELECT rev, note_id, path, deleted, content_hash, encoding, content, created_at
     FROM revisions
     WHERE user_id = ? AND rev > ?
     ORDER BY rev ASC
     LIMIT ?;`,
  );

  const putNoteTx = db.transaction((params: PutNoteParams): PutNoteOutcome => {
    const userId = params.userId ?? DEFAULT_USER_ID;
    const existing = selectNoteStmt.get(userId, params.noteId);
    const currentRev = existing === null ? 0 : existing.current_rev;

    if (params.baseRev !== currentRev) {
      return {
        kind: "conflict",
        response: buildConflictResponse(existing),
      };
    }

    const timestamp = now();
    const insertResult = insertRevisionStmt.run(
      userId,
      params.noteId,
      params.path,
      0,
      params.contentHash,
      params.encoding,
      params.content,
      params.deviceId,
      timestamp,
    );
    const rev = Number(insertResult.lastInsertRowid);

    upsertNoteStmt.run(
      userId,
      params.noteId,
      params.path,
      rev,
      params.contentHash,
      params.encoding,
      params.content,
      timestamp,
      params.deviceId,
    );

    return {
      kind: "ok",
      response: {
        noteId: params.noteId,
        rev,
        contentHash: params.contentHash,
        encoding: params.encoding,
      },
    };
  });

  const deleteNoteTx = db.transaction((params: DeleteNoteParams): DeleteNoteOutcome => {
    const userId = params.userId ?? DEFAULT_USER_ID;
    const existing = selectNoteStmt.get(userId, params.noteId);
    if (existing === null) {
      return { kind: "not_found" };
    }

    if (params.baseRev !== existing.current_rev) {
      return {
        kind: "conflict",
        response: buildConflictResponse(existing),
      };
    }

    const timestamp = now();
    const insertResult = insertRevisionStmt.run(
      userId,
      params.noteId,
      existing.path,
      1,
      null,
      existing.encoding,
      null,
      params.deviceId,
      timestamp,
    );
    const rev = Number(insertResult.lastInsertRowid);

    tombstoneNoteStmt.run(rev, timestamp, params.deviceId, userId, params.noteId);

    return {
      kind: "ok",
      response: {
        noteId: params.noteId,
        rev,
        tombstone: true,
      },
    };
  });

  const getChangesTx = db.transaction((params: GetChangesParams): ChangesResponse => {
    const userId = params.userId ?? DEFAULT_USER_ID;
    const rows = selectRevisionsSinceStmt.all(userId, params.since, params.limit + 1);
    const hasMore = rows.length > params.limit;
    const page = hasMore ? rows.slice(0, params.limit) : rows;
    const lastRow = page[page.length - 1];
    const cursor = lastRow === undefined ? params.since : lastRow.rev;

    updateDeviceCursorStmt.run(cursor, params.deviceId);

    return {
      cursor,
      hasMore,
      changes: page.map(revisionRowToChangeEntry),
    };
  });

  const createDeviceForUser = (label: string, userId = DEFAULT_USER_ID): CreatedDeviceToken => {
    const trimmedLabel = label.trim();
    if (trimmedLabel.length === 0) {
      throw new Error("Device label must be non-empty");
    }

    const id = crypto.randomUUID();
    const generated = generateDeviceToken();
    const createdAt = now();

    insertDeviceStmt.run(
      id,
      userId,
      trimmedLabel,
      generated.tokenPrefix,
      generated.tokenHash,
      createdAt,
    );

    return {
      device: {
        id,
        userId,
        label: trimmedLabel,
        tokenPrefix: generated.tokenPrefix,
        lastCursor: 0,
        createdAt,
        lastSeenAt: null,
        revokedAt: null,
      },
      token: generated.token,
    };
  };

  const createUserTx = db.transaction(
    (params: {
      readonly email: string;
      readonly passwordHash: string;
      readonly deviceLabel?: string;
    }): CreateUserOutcome => {
      const normalizedEmail = params.email.trim().toLowerCase();
      const existing = selectUserByEmailStmt.get(normalizedEmail);
      if (existing !== null) {
        return { kind: "email_exists" };
      }

      const userId = crypto.randomUUID();
      const createdAt = now();
      insertUserStmt.run(userId, normalizedEmail, params.passwordHash, createdAt);

      const createdDevice = createDeviceForUser(params.deviceLabel ?? "default-device", userId);
      return {
        kind: "ok",
        user: {
          id: userId,
          email: normalizedEmail,
          passwordHash: params.passwordHash,
          createdAt,
        },
        device: createdDevice.device,
        token: createdDevice.token,
      };
    },
  );

  return {
    getJournalMode: () => {
      const row = selectJournalMode.get();
      return row === null ? "unknown" : row.journal_mode;
    },

    getSchemaVersion: () => {
      const row = selectMetaValue.get("schema_version");
      return row === null ? null : row.value;
    },

    createUser: (params) => createUserTx.immediate(params),

    findUserByEmail: (email: string): UserRecord | null => {
      const row = selectUserByEmailStmt.get(email.trim().toLowerCase());
      return row === null ? null : toUserRecord(row);
    },

    createDevice: (label: string, userId = DEFAULT_USER_ID): CreatedDeviceToken =>
      createDeviceForUser(label, userId),

    listDevices: (): DeviceRecord[] => listDevicesStmt.all().map(toDeviceRecord),

    revokeDevice: (deviceId: string): DeviceRecord | null => {
      const existing = selectDeviceByIdStmt.get(deviceId);
      if (existing === null) {
        return null;
      }

      revokeDeviceStmt.run(now(), deviceId);
      const updated = selectDeviceByIdStmt.get(deviceId);
      return updated === null ? null : toDeviceRecord(updated);
    },

    authenticateToken: (rawToken: string): DeviceRecord | null => {
      const tokenHash = sha256Hex(rawToken);
      const row = selectActiveDeviceByHashStmt.get(tokenHash);
      if (row === null) {
        return null;
      }

      const seenAt = now();
      updateDeviceLastSeenStmt.run(seenAt, row.id);
      return {
        ...toDeviceRecord(row),
        lastSeenAt: seenAt,
      };
    },

    putNote: (params: PutNoteParams): PutNoteOutcome => putNoteTx.immediate(params),

    deleteNote: (params: DeleteNoteParams): DeleteNoteOutcome => deleteNoteTx.immediate(params),

    getChanges: (params: GetChangesParams): ChangesResponse => getChangesTx(params),

    checkpointAndClose: (): void => {
      if (closed) {
        return;
      }
      closed = true;
      db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      db.close(false);
    },
  };
};
