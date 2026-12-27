// PROTOTYPE / THROWAWAY — Spike 1: Bun single-binary compile + bun:sqlite
// Question: Does `bun build --compile` with `bun:sqlite` (WAL, migrations,
// HTTP server, graceful shutdown, Token de Dispositivo CLI) work cleanly on linux-x64?

import { Database } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

type PayloadEncoding = "plain" | "e2e-v1";

interface PutNoteBody {
  path: string;
  baseRev: number;
  encoding?: PayloadEncoding;
  content: string;
  contentHash?: string;
}

const DB_PATH = process.env.RAZORBILL_DB ?? "./spikes/01-bun-compile-sqlite/prototype-wipe-me.db";
const PORT = Number(process.env.RAZORBILL_PORT ?? 43123);
const HOST = process.env.RAZORBILL_HOST ?? "127.0.0.1";

function openDb(dbPath: string): Database {
  const dir = dirname(dbPath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const db = new Database(dbPath, { create: true, strict: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 3000;");
  migrate(db);
  return db;
}

function migrate(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      token_prefix TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      last_cursor INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      last_seen_at TEXT,
      revoked_at TEXT
    );

    CREATE TABLE IF NOT EXISTS notes (
      note_id TEXT PRIMARY KEY,
      path TEXT NOT NULL,
      current_rev INTEGER NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0,
      content_hash TEXT NOT NULL,
      encoding TEXT NOT NULL DEFAULT 'plain',
      content TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by_device TEXT REFERENCES devices(id)
    );

    CREATE TABLE IF NOT EXISTS revisions (
      rev INTEGER PRIMARY KEY AUTOINCREMENT,
      note_id TEXT NOT NULL,
      path TEXT NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0,
      content_hash TEXT NOT NULL,
      encoding TEXT NOT NULL DEFAULT 'plain',
      content TEXT NOT NULL,
      device_id TEXT REFERENCES devices(id),
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_revisions_note_id ON revisions(note_id);
  `);

  db.query("INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', '1')").run();
}

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function hashToken(raw: string): string {
  return sha256(raw);
}

function authenticate(db: Database, req: Request): { id: string; label: string } | null {
  const auth = req.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return null;
  const rawToken = auth.slice(7).trim();
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const row = db
    .query(
      "SELECT id, label, revoked_at FROM devices WHERE token_hash = $hash",
    )
    .get({ hash: tokenHash }) as { id: string; label: string; revoked_at: string | null } | null;
  if (!row || row.revoked_at !== null) return null;
  db.query("UPDATE devices SET last_seen_at = $now WHERE id = $id").run({
    now: new Date().toISOString(),
    id: row.id,
  });
  return { id: row.id, label: row.label };
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function runCli(args: string[]): void {
  const db = openDb(DB_PATH);
  const [cmd, arg] = args;

  try {
    if (cmd === "token:create") {
      const label = arg ?? `device-${Date.now()}`;
      const id = `dev_${randomBytes(6).toString("hex")}`;
      const secret = `rzb_${randomBytes(24).toString("base64url")}`;
      const prefix = secret.slice(0, 10);
      const tokenHash = hashToken(secret);
      const now = new Date().toISOString();

      db.query(
        `INSERT INTO devices (id, label, token_prefix, token_hash, created_at)
         VALUES ($id, $label, $prefix, $hash, $now)`,
      ).run({ id, label, prefix, hash: tokenHash, now });

      // Token raw value is displayed once; only SHA-256 hash is stored.
      console.log(JSON.stringify({ id, label, tokenPrefix: prefix, token: secret, createdAt: now }));
      return;
    }

    if (cmd === "token:list") {
      const rows = db
        .query(
          `SELECT id, label, token_prefix, last_cursor, created_at, last_seen_at, revoked_at
           FROM devices ORDER BY created_at ASC`,
        )
        .all();
      console.log(JSON.stringify({ devices: rows }));
      return;
    }

    if (cmd === "token:revoke") {
      if (!arg) {
        console.error("Usage: token:revoke <device_id>");
        process.exitCode = 1;
        return;
      }
      const res = db
        .query("UPDATE devices SET revoked_at = $now WHERE id = $id AND revoked_at IS NULL")
        .run({ now: new Date().toISOString(), id: arg });
      console.log(JSON.stringify({ deviceId: arg, revoked: res.changes > 0 }));
      return;
    }

    if (cmd === "stats") {
      const notes = db.query("SELECT COUNT(*) as count FROM notes WHERE deleted = 0").get() as { count: number };
      const tombstones = db.query("SELECT COUNT(*) as count FROM notes WHERE deleted = 1").get() as { count: number };
      const revs = db.query("SELECT COALESCE(MAX(rev), 0) as max_rev FROM revisions").get() as { max_rev: number };
      const mode = db.query("PRAGMA journal_mode").get() as { journal_mode: string };
      console.log(JSON.stringify({ journalMode: mode.journal_mode, notes: notes.count, tombstones: tombstones.count, maxRev: revs.max_rev }));
      return;
    }

    console.error(`Unknown command: ${cmd}. Use: serve | token:create [label] | token:list | token:revoke <id> | stats`);
    process.exitCode = 1;
  } finally {
    db.close();
  }
}

function runServer(): void {
  const startNs = Bun.nanoseconds();
  const db = openDb(DB_PATH);

  const putNoteTx = db.transaction(
    (noteId: string, body: PutNoteBody, deviceId: string) => {
      const existing = db
        .query("SELECT current_rev, deleted FROM notes WHERE note_id = $noteId")
        .get({ noteId }) as { current_rev: number; deleted: number } | null;

      const currentRev = existing?.current_rev ?? 0;
      if (body.baseRev !== currentRev) {
        return {
          conflict: true as const,
          currentRev,
          deleted: existing?.deleted === 1,
        };
      }

      const encoding: PayloadEncoding = body.encoding ?? "plain";
      const contentHash = body.contentHash ?? sha256(body.content);
      const now = new Date().toISOString();

      const revRow = db
        .query(
          `INSERT INTO revisions (note_id, path, deleted, content_hash, encoding, content, device_id, created_at)
           VALUES ($noteId, $path, 0, $contentHash, $encoding, $content, $deviceId, $now)
           RETURNING rev`,
        )
        .get({
          noteId,
          path: body.path,
          contentHash,
          encoding,
          content: body.content,
          deviceId,
          now,
        }) as { rev: number };

      db.query(
        `INSERT INTO notes (note_id, path, current_rev, deleted, content_hash, encoding, content, updated_at, updated_by_device)
         VALUES ($noteId, $path, $rev, 0, $contentHash, $encoding, $content, $now, $deviceId)
         ON CONFLICT(note_id) DO UPDATE SET
           path = excluded.path,
           current_rev = excluded.current_rev,
           deleted = 0,
           content_hash = excluded.content_hash,
           encoding = excluded.encoding,
           content = excluded.content,
           updated_at = excluded.updated_at,
           updated_by_device = excluded.updated_by_device`,
      ).run({
        noteId,
        path: body.path,
        rev: revRow.rev,
        contentHash,
        encoding,
        content: body.content,
        now,
        deviceId,
      });

      return { conflict: false as const, rev: revRow.rev, contentHash, encoding };
    },
  );

  const deleteNoteTx = db.transaction(
    (noteId: string, baseRev: number, deviceId: string) => {
      const existing = db
        .query("SELECT current_rev, path, deleted FROM notes WHERE note_id = $noteId")
        .get({ noteId }) as { current_rev: number; path: string; deleted: number } | null;

      if (!existing) return { notFound: true as const };
      if (existing.current_rev !== baseRev) {
        return { conflict: true as const, currentRev: existing.current_rev, deleted: existing.deleted === 1 };
      }

      const now = new Date().toISOString();
      const revRow = db
        .query(
          `INSERT INTO revisions (note_id, path, deleted, content_hash, encoding, content, device_id, created_at)
           VALUES ($noteId, $path, 1, '', 'plain', '', $deviceId, $now)
           RETURNING rev`,
        )
        .get({ noteId, path: existing.path, deviceId, now }) as { rev: number };

      db.query(
        `UPDATE notes SET current_rev = $rev, deleted = 1, content_hash = '', content = '', updated_at = $now, updated_by_device = $deviceId
         WHERE note_id = $noteId`,
      ).run({ rev: revRow.rev, now, deviceId, noteId });

      return { conflict: false as const, rev: revRow.rev, tombstone: true };
    },
  );

  const server = Bun.serve({
    hostname: HOST,
    port: PORT,
    async fetch(req) {
      const url = new URL(req.url);

      if (url.pathname === "/health" && req.method === "GET") {
        const mode = db.query("PRAGMA journal_mode").get() as { journal_mode: string };
        return json({ ok: true, runtime: `bun/${Bun.version}`, journalMode: mode.journal_mode });
      }

      const device = authenticate(db, req);
      if (!device) {
        return json({ error: "unauthorized" }, 401);
      }

      // PUT /v1/notes/:noteId
      const noteMatch = url.pathname.match(/^\/v1\/notes\/([^/]+)$/);
      if (noteMatch && req.method === "PUT") {
        const noteId = decodeURIComponent(noteMatch[1]);
        const body = (await req.json()) as PutNoteBody;
        const result = putNoteTx(noteId, body, device.id);
        if (result.conflict) return json(result, 409);
        return json({ noteId, ...result }, 200);
      }

      // DELETE /v1/notes/:noteId?baseRev=N
      if (noteMatch && req.method === "DELETE") {
        const noteId = decodeURIComponent(noteMatch[1]);
        const baseRev = Number(url.searchParams.get("baseRev") ?? -1);
        const result = deleteNoteTx(noteId, baseRev, device.id);
        if ("notFound" in result) return json({ error: "not_found" }, 404);
        if (result.conflict) return json(result, 409);
        return json({ noteId, ...result }, 200);
      }

      // GET /v1/changes?since=N
      if (url.pathname === "/v1/changes" && req.method === "GET") {
        const since = Number(url.searchParams.get("since") ?? 0);
        const changes = db
          .query(
            `SELECT rev, note_id, path, deleted, content_hash, encoding, content, device_id, created_at
             FROM revisions WHERE rev > $since ORDER BY rev ASC LIMIT 500`,
          )
          .all({ since }) as Array<{ rev: number }>;

        const cursor = changes.length > 0 ? changes[changes.length - 1].rev : since;
        db.query("UPDATE devices SET last_cursor = MAX(last_cursor, $cursor) WHERE id = $id").run({
          cursor,
          id: device.id,
        });

        return json({ cursor, changes });
      }

      return json({ error: "not_found" }, 404);
    },
  });

  const startupMs = (Bun.nanoseconds() - startNs) / 1e6;
  console.log(
    JSON.stringify({
      event: "listening",
      url: server.url.toString(),
      dbPath: DB_PATH,
      startupMs: Number(startupMs.toFixed(2)),
      pid: process.pid,
    }),
  );

  const shutdown = (signal: string) => {
    console.log(JSON.stringify({ event: "shutdown", signal }));
    server.stop(true);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    db.close();
    process.exit(0);
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

const args = process.argv.slice(2);
if (args.length === 0 || args[0] === "serve") {
  runServer();
} else {
  runCli(args);
}
