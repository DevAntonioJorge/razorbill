import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AuthResponseSchema,
  ChangesResponseSchema,
  ConflictResponseSchema,
  DeleteNoteResponseSchema,
  HealthResponseSchema,
  PutNoteResponseSchema,
} from "@razorbill/protocol";

import { sha256Hex } from "./crypto.ts";
import { createSyncDatabase, SCHEMA_VERSION } from "./db.ts";
import { createSyncHandler, createSyncServer } from "./server.ts";

const tempDirs: string[] = [];

const makeTempDbPath = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "razorbill-sync-test-"));
  tempDirs.push(dir);
  return join(dir, "sync.sqlite");
};

const authHeaders = (token: string): HeadersInit => ({
  authorization: `Bearer ${token}`,
  "content-type": "application/json",
});

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("sync-server SQLite storage & device tokens", () => {
  it("configures WAL mode, schema_version, and stores only SHA-256 token hash", () => {
    const dbPath = makeTempDbPath();
    const db = createSyncDatabase(dbPath, { now: () => 1_700_000_000_000 });

    try {
      expect(db.getJournalMode()).toBe("wal");
      expect(db.getSchemaVersion()).toBe(SCHEMA_VERSION);

      const created = db.createDevice("Laptop");
      expect(created.token).toMatch(/^rzb_[A-Za-z0-9_-]{32}$/);
      expect(created.device.tokenPrefix).toBe(created.token.slice(0, 12));
      expect(created.device.label).toBe("Laptop");
      expect(created.device.lastCursor).toBe(0);
      expect(created.device.createdAt).toBe(1_700_000_000_000);
      expect(created.device.lastSeenAt).toBeNull();
      expect(created.device.revokedAt).toBeNull();

      const devices = db.listDevices();
      expect(devices).toHaveLength(1);
      expect(devices[0]).toEqual(created.device);
      expect(JSON.stringify(devices)).not.toContain(created.token);
      expect(JSON.stringify(devices)).not.toContain(sha256Hex(created.token));

      const rawDb = new Database(dbPath, { readonly: true });
      try {
        const row = rawDb
          .prepare<{ token_hash: string; token_prefix: string }, [string]>(
            "SELECT token_hash, token_prefix FROM devices WHERE id = ?",
          )
          .get(created.device.id);
        expect(row?.token_hash).toBe(sha256Hex(created.token));
        expect(row?.token_prefix).toBe(created.token.slice(0, 12));
      } finally {
        rawDb.close();
      }
    } finally {
      db.checkpointAndClose();
    }
  });

  it("rejects empty device labels and handles revoke idempotently", () => {
    let clock = 1000;
    const db = createSyncDatabase(makeTempDbPath(), { now: () => clock });
    try {
      expect(() => db.createDevice("   ")).toThrow("Device label must be non-empty");
      expect(db.revokeDevice("non-existent-id")).toBeNull();

      const created = db.createDevice("Phone");
      clock = 2000;
      const firstRevoke = db.revokeDevice(created.device.id);
      expect(firstRevoke?.revokedAt).toBe(2000);

      clock = 3000;
      const secondRevoke = db.revokeDevice(created.device.id);
      expect(secondRevoke?.revokedAt).toBe(2000);
      expect(db.authenticateToken(created.token)).toBeNull();
    } finally {
      db.checkpointAndClose();
    }
  });
});

describe("sync-server /v1 HTTP API", () => {
  it("serves unauthenticated /health with real wal journal mode", async () => {
    const db = createSyncDatabase(makeTempDbPath());
    try {
      const handler = createSyncHandler(db);
      const res = await handler(new Request("http://localhost/health"));
      expect(res.status).toBe(200);

      const payload = HealthResponseSchema.parse(await res.json());
      expect(payload.ok).toBe(true);
      expect(payload.runtime).toBe(`bun/${Bun.version}`);
      expect(payload.journalMode).toBe("wal");
    } finally {
      db.checkpointAndClose();
    }
  });

  it("enforces bearer auth on all /v1 routes and rejects revoked tokens", async () => {
    let clock = 5000;
    const db = createSyncDatabase(makeTempDbPath(), { now: () => clock });
    try {
      const handler = createSyncHandler(db);
      const { device, token } = db.createDevice("Desktop");

      const noAuth = await handler(new Request("http://localhost/v1/changes"));
      expect(noAuth.status).toBe(401);

      const wrongScheme = await handler(
        new Request("http://localhost/v1/changes", {
          headers: { authorization: `Basic ${token}` },
        }),
      );
      expect(wrongScheme.status).toBe(401);

      const unknownV1 = await handler(new Request("http://localhost/v1/unknown"));
      expect(unknownV1.status).toBe(401);

      const badToken = await handler(
        new Request("http://localhost/v1/changes", {
          headers: { authorization: "Bearer rzb_not_a_real_token" },
        }),
      );
      expect(badToken.status).toBe(401);

      clock = 6000;
      const valid = await handler(
        new Request("http://localhost/v1/changes", {
          headers: { authorization: `Bearer ${token}` },
        }),
      );
      expect(valid.status).toBe(200);
      expect(db.listDevices()[0]?.lastSeenAt).toBe(6000);

      const unknownAuthed = await handler(
        new Request("http://localhost/v1/unknown", {
          headers: { authorization: `Bearer ${token}` },
        }),
      );
      expect(unknownAuthed.status).toBe(404);

      db.revokeDevice(device.id);
      const revoked = await handler(
        new Request("http://localhost/v1/changes", {
          headers: { authorization: `Bearer ${token}` },
        }),
      );
      expect(revoked.status).toBe(401);
    } finally {
      db.checkpointAndClose();
    }
  });

  it("handles PUT create, update, contentHash verification, and 409 optimistic concurrency", async () => {
    const db = createSyncDatabase(makeTempDbPath(), { now: () => 10_000 });
    try {
      const handler = createSyncHandler(db);
      const { token } = db.createDevice("Laptop");

      // Create with baseRev = 0
      const contentV1 = "# Hello\n\nFirst draft.";
      const createRes = await handler(
        new Request("http://localhost/v1/notes/note-1", {
          method: "PUT",
          headers: authHeaders(token),
          body: JSON.stringify({
            path: "folder/hello.md",
            baseRev: 0,
            encoding: "plain",
            content: contentV1,
          }),
        }),
      );
      expect(createRes.status).toBe(200);
      const created = PutNoteResponseSchema.parse(await createRes.json());
      expect(created).toEqual({
        noteId: "note-1",
        rev: 1,
        contentHash: sha256Hex(contentV1),
        encoding: "plain",
      });

      // Conflict when creating a brand-new note with stale non-zero baseRev
      const newConflictRes = await handler(
        new Request("http://localhost/v1/notes/note-missing", {
          method: "PUT",
          headers: authHeaders(token),
          body: JSON.stringify({
            path: "missing.md",
            baseRev: 3,
            encoding: "plain",
            content: "nope",
          }),
        }),
      );
      expect(newConflictRes.status).toBe(409);
      const newConflict = ConflictResponseSchema.parse(await newConflictRes.json());
      expect(newConflict).toEqual({
        conflict: true,
        currentRev: 0,
        deleted: false,
      });

      // Conflict on existing note with stale baseRev
      const staleRes = await handler(
        new Request("http://localhost/v1/notes/note-1", {
          method: "PUT",
          headers: authHeaders(token),
          body: JSON.stringify({
            path: "folder/hello.md",
            baseRev: 0,
            encoding: "plain",
            content: "conflicting edit",
          }),
        }),
      );
      expect(staleRes.status).toBe(409);
      const conflict = ConflictResponseSchema.parse(await staleRes.json());
      expect(conflict).toEqual({
        conflict: true,
        currentRev: 1,
        deleted: false,
        note: {
          noteId: "note-1",
          rev: 1,
          path: "folder/hello.md",
          deleted: false,
          encoding: "plain",
          content: contentV1,
          contentHash: sha256Hex(contentV1),
          updatedAt: 10_000,
        },
      });

      // Update with matching baseRev and explicit valid contentHash
      const contentV2 = "# Hello\n\nSecond draft.";
      const hashV2 = sha256Hex(contentV2);
      const updateRes = await handler(
        new Request("http://localhost/v1/notes/note-1", {
          method: "PUT",
          headers: authHeaders(token),
          body: JSON.stringify({
            path: "renamed/hello.md",
            baseRev: 1,
            encoding: "plain",
            content: contentV2,
            contentHash: hashV2,
          }),
        }),
      );
      expect(updateRes.status).toBe(200);
      const updated = PutNoteResponseSchema.parse(await updateRes.json());
      expect(updated.rev).toBe(2);
      expect(updated.contentHash).toBe(hashV2);

      // Mismatched contentHash rejected with 400
      const mismatchRes = await handler(
        new Request("http://localhost/v1/notes/note-1", {
          method: "PUT",
          headers: authHeaders(token),
          body: JSON.stringify({
            path: "renamed/hello.md",
            baseRev: 2,
            encoding: "plain",
            content: "actual",
            contentHash: sha256Hex("other"),
          }),
        }),
      );
      expect(mismatchRes.status).toBe(400);
      expect(await mismatchRes.json()).toEqual({ error: "content_hash_mismatch" });
    } finally {
      db.checkpointAndClose();
    }
  });

  it("rejects e2e-v1 encoding and malformed payloads with 400", async () => {
    const db = createSyncDatabase(makeTempDbPath());
    try {
      const handler = createSyncHandler(db);
      const { token } = db.createDevice("Android");

      const e2eRes = await handler(
        new Request("http://localhost/v1/notes/note-e2e", {
          method: "PUT",
          headers: authHeaders(token),
          body: JSON.stringify({
            path: "secret.md",
            baseRev: 0,
            encoding: "e2e-v1",
            content: "ciphertext",
          }),
        }),
      );
      expect(e2eRes.status).toBe(400);
      expect(await e2eRes.json()).toEqual({ error: "unsupported_encoding" });

      const malformedJsonRes = await handler(
        new Request("http://localhost/v1/notes/note-bad", {
          method: "PUT",
          headers: authHeaders(token),
          body: "{not json",
        }),
      );
      expect(malformedJsonRes.status).toBe(400);
      expect(await malformedJsonRes.json()).toEqual({ error: "invalid_json" });

      const invalidPathRes = await handler(
        new Request("http://localhost/v1/notes/note-bad", {
          method: "PUT",
          headers: authHeaders(token),
          body: JSON.stringify({
            path: "../escape.md",
            baseRev: 0,
            encoding: "plain",
            content: "bad",
          }),
        }),
      );
      expect(invalidPathRes.status).toBe(400);
      const invalidPathBody: unknown = await invalidPathRes.json();
      expect(invalidPathBody).toMatchObject({ error: "invalid_request" });

      const badEncodingIdRes = await handler(
        new Request("http://localhost/v1/notes/%E0%A4%A", {
          method: "PUT",
          headers: authHeaders(token),
          body: JSON.stringify({
            path: "ok.md",
            baseRev: 0,
            encoding: "plain",
            content: "ok",
          }),
        }),
      );
      expect(badEncodingIdRes.status).toBe(400);

      const nestedPathRes = await handler(
        new Request("http://localhost/v1/notes/a/b", {
          method: "PUT",
          headers: authHeaders(token),
          body: JSON.stringify({
            path: "ok.md",
            baseRev: 0,
            encoding: "plain",
            content: "ok",
          }),
        }),
      );
      expect(nestedPathRes.status).toBe(404);
    } finally {
      db.checkpointAndClose();
    }
  });

  it("handles DELETE 404, 400, 409, Tombstone creation, and subsequent restore", async () => {
    const db = createSyncDatabase(makeTempDbPath(), { now: () => 20_000 });
    try {
      const handler = createSyncHandler(db);
      const { token } = db.createDevice("Desktop");

      const badParamRes = await handler(
        new Request("http://localhost/v1/notes/n1", {
          method: "DELETE",
          headers: { authorization: `Bearer ${token}` },
        }),
      );
      expect(badParamRes.status).toBe(400);

      const missingRes = await handler(
        new Request("http://localhost/v1/notes/n1?baseRev=0", {
          method: "DELETE",
          headers: { authorization: `Bearer ${token}` },
        }),
      );
      expect(missingRes.status).toBe(404);

      await handler(
        new Request("http://localhost/v1/notes/n1", {
          method: "PUT",
          headers: authHeaders(token),
          body: JSON.stringify({
            path: "a.md",
            baseRev: 0,
            encoding: "plain",
            content: "hello",
          }),
        }),
      );

      const conflictRes = await handler(
        new Request("http://localhost/v1/notes/n1?baseRev=0", {
          method: "DELETE",
          headers: { authorization: `Bearer ${token}` },
        }),
      );
      expect(conflictRes.status).toBe(409);
      const conflict = ConflictResponseSchema.parse(await conflictRes.json());
      expect(conflict.currentRev).toBe(1);
      expect(conflict.deleted).toBe(false);
      expect(conflict.note?.noteId).toBe("n1");

      const deleteRes = await handler(
        new Request("http://localhost/v1/notes/n1?baseRev=1", {
          method: "DELETE",
          headers: { authorization: `Bearer ${token}` },
        }),
      );
      expect(deleteRes.status).toBe(200);
      const deleted = DeleteNoteResponseSchema.parse(await deleteRes.json());
      expect(deleted).toEqual({
        noteId: "n1",
        rev: 2,
        tombstone: true,
      });

      const restoreConflictRes = await handler(
        new Request("http://localhost/v1/notes/n1", {
          method: "PUT",
          headers: authHeaders(token),
          body: JSON.stringify({
            path: "a.md",
            baseRev: 1,
            encoding: "plain",
            content: "stale write",
          }),
        }),
      );
      expect(restoreConflictRes.status).toBe(409);
      const restoreConflict = ConflictResponseSchema.parse(await restoreConflictRes.json());
      expect(restoreConflict.deleted).toBe(true);
      expect(restoreConflict.currentRev).toBe(2);

      const restoreRes = await handler(
        new Request("http://localhost/v1/notes/n1", {
          method: "PUT",
          headers: authHeaders(token),
          body: JSON.stringify({
            path: "a.md",
            baseRev: 2,
            encoding: "plain",
            content: "restored",
          }),
        }),
      );
      expect(restoreRes.status).toBe(200);
      const restored = PutNoteResponseSchema.parse(await restoreRes.json());
      expect(restored.rev).toBe(3);
    } finally {
      db.checkpointAndClose();
    }
  });

  it("paginates GET /v1/changes in rev ASC order and advances device last_cursor monotonically", async () => {
    const db = createSyncDatabase(makeTempDbPath(), { now: () => 30_000 });
    try {
      const handler = createSyncHandler(db);
      const deviceA = db.createDevice("Device A");
      const deviceB = db.createDevice("Device B");

      for (let i = 1; i <= 5; i++) {
        const res = await handler(
          new Request(`http://localhost/v1/notes/note-${i}`, {
            method: "PUT",
            headers: authHeaders(deviceA.token),
            body: JSON.stringify({
              path: `note-${i}.md`,
              baseRev: 0,
              encoding: "plain",
              content: `body ${i}`,
            }),
          }),
        );
        expect(res.status).toBe(200);
      }

      const p1Res = await handler(
        new Request("http://localhost/v1/changes?since=0&limit=2", {
          headers: { authorization: `Bearer ${deviceB.token}` },
        }),
      );
      expect(p1Res.status).toBe(200);
      const p1 = ChangesResponseSchema.parse(await p1Res.json());
      expect(p1.hasMore).toBe(true);
      expect(p1.cursor).toBe(2);
      expect(p1.changes.map((c) => c.rev)).toEqual([1, 2]);
      expect(db.listDevices().find((d) => d.id === deviceB.device.id)?.lastCursor).toBe(2);

      const p2Res = await handler(
        new Request("http://localhost/v1/changes?since=2&limit=2", {
          headers: { authorization: `Bearer ${deviceB.token}` },
        }),
      );
      const p2 = ChangesResponseSchema.parse(await p2Res.json());
      expect(p2.hasMore).toBe(true);
      expect(p2.cursor).toBe(4);
      expect(p2.changes.map((c) => c.rev)).toEqual([3, 4]);

      const p3Res = await handler(
        new Request("http://localhost/v1/changes?since=4&limit=2", {
          headers: { authorization: `Bearer ${deviceB.token}` },
        }),
      );
      const p3 = ChangesResponseSchema.parse(await p3Res.json());
      expect(p3.hasMore).toBe(false);
      expect(p3.cursor).toBe(5);
      expect(p3.changes.map((c) => c.rev)).toEqual([5]);
      expect(db.listDevices().find((d) => d.id === deviceB.device.id)?.lastCursor).toBe(5);

      // Re-reading from since=0 must not regress last_cursor
      const replayRes = await handler(
        new Request("http://localhost/v1/changes?since=0&limit=9999", {
          headers: { authorization: `Bearer ${deviceB.token}` },
        }),
      );
      const replay = ChangesResponseSchema.parse(await replayRes.json());
      expect(replay.changes).toHaveLength(5);
      expect(db.listDevices().find((d) => d.id === deviceB.device.id)?.lastCursor).toBe(5);

      // limit=0 clamps to 1
      const clampedZeroRes = await handler(
        new Request("http://localhost/v1/changes?since=0&limit=0", {
          headers: { authorization: `Bearer ${deviceB.token}` },
        }),
      );
      const clampedZero = ChangesResponseSchema.parse(await clampedZeroRes.json());
      expect(clampedZero.changes).toHaveLength(1);
      expect(clampedZero.hasMore).toBe(true);

      // Invalid params return 400
      const invalidSince = await handler(
        new Request("http://localhost/v1/changes?since=-1", {
          headers: { authorization: `Bearer ${deviceB.token}` },
        }),
      );
      expect(invalidSince.status).toBe(400);

      const invalidLimit = await handler(
        new Request("http://localhost/v1/changes?limit=abc", {
          headers: { authorization: `Bearer ${deviceB.token}` },
        }),
      );
      expect(invalidLimit.status).toBe(400);
    } finally {
      db.checkpointAndClose();
    }
  });

  it("persists devices, revisions, tombstones, and cursors across checkpointAndClose + reopen", async () => {
    const dbPath = makeTempDbPath();
    const db1 = createSyncDatabase(dbPath, { now: () => 40_000 });
    const instance1 = createSyncServer({ db: db1, hostname: "127.0.0.1", port: 0 });
    const { device, token } = db1.createDevice("Workstation");

    try {
      const putRes = await fetch(`${instance1.url}/v1/notes/persist-1`, {
        method: "PUT",
        headers: authHeaders(token),
        body: JSON.stringify({
          path: "persist.md",
          baseRev: 0,
          encoding: "plain",
          content: "survives restart",
        }),
      });
      expect(putRes.status).toBe(200);

      const delRes = await fetch(`${instance1.url}/v1/notes/persist-1?baseRev=1`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(delRes.status).toBe(200);

      const changesRes = await fetch(`${instance1.url}/v1/changes?since=0`, {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(changesRes.status).toBe(200);
    } finally {
      await instance1.stop(true);
    }

    // Second stop/close call must be a safe no-op
    db1.checkpointAndClose();

    const db2 = createSyncDatabase(dbPath, { now: () => 50_000 });
    const instance2 = createSyncServer({ db: db2, hostname: "127.0.0.1", port: 0 });
    try {
      const healthRes = await fetch(`${instance2.url}/health`);
      const health = HealthResponseSchema.parse(await healthRes.json());
      expect(health.journalMode).toBe("wal");

      const devices = db2.listDevices();
      expect(devices).toHaveLength(1);
      expect(devices[0]?.id).toBe(device.id);
      expect(devices[0]?.lastCursor).toBe(2);

      const changesRes = await fetch(`${instance2.url}/v1/changes?since=0`, {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(changesRes.status).toBe(200);
      const changes = ChangesResponseSchema.parse(await changesRes.json());
      expect(changes.cursor).toBe(2);
      expect(changes.changes).toHaveLength(2);
      expect(changes.changes[0]?.deleted).toBe(false);
      expect(changes.changes[0]?.content).toBe("survives restart");
      expect(changes.changes[1]?.deleted).toBe(true);
      expect(changes.changes[1]?.content).toBeNull();

      // Optimistic concurrency still remembers rev 2 after reopen
      const staleRes = await fetch(`${instance2.url}/v1/notes/persist-1`, {
        method: "PUT",
        headers: authHeaders(token),
        body: JSON.stringify({
          path: "persist.md",
          baseRev: 1,
          encoding: "plain",
          content: "stale after restart",
        }),
      });
      expect(staleRes.status).toBe(409);
    } finally {
      await instance2.stop(true);
    }
  });

  it("supports /v1/auth/register, /v1/auth/login, CORS preflight, and isolates vaults per user", async () => {
    const db = createSyncDatabase(makeTempDbPath(), { now: () => 60_000 });
    try {
      const handler = createSyncHandler(db);

      const preflight = await handler(
        new Request("http://localhost/v1/auth/register", { method: "OPTIONS" }),
      );
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get("access-control-allow-origin")).toBe("*");

      // Register user A
      const regA = await handler(
        new Request("http://localhost/v1/auth/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            email: "Alice@Example.com",
            password: "strong-password-1",
            deviceLabel: "alice-laptop",
          }),
        }),
      );
      expect(regA.status).toBe(201);
      const authA = AuthResponseSchema.parse(await regA.json());
      expect(authA.email).toBe("alice@example.com");
      expect(authA.deviceId).toBe("alice-laptop");
      expect(authA.token).toMatch(/^rzb_/);

      // Duplicate email rejected with 409
      const dupRes = await handler(
        new Request("http://localhost/v1/auth/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            email: "alice@example.com",
            password: "strong-password-1",
          }),
        }),
      );
      expect(dupRes.status).toBe(409);

      // Login with wrong password -> 401
      const badLogin = await handler(
        new Request("http://localhost/v1/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            email: "alice@example.com",
            password: "wrong-password-1",
          }),
        }),
      );
      expect(badLogin.status).toBe(401);

      // Login with valid password -> 200 and new device token
      const loginA = await handler(
        new Request("http://localhost/v1/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            email: "alice@example.com",
            password: "strong-password-1",
            deviceLabel: "alice-phone",
          }),
        }),
      );
      expect(loginA.status).toBe(200);
      const authA2 = AuthResponseSchema.parse(await loginA.json());
      expect(authA2.userId).toBe(authA.userId);
      expect(authA2.deviceId).toBe("alice-phone");
      expect(authA2.token).not.toBe(authA.token);

      // Register user B
      const regB = await handler(
        new Request("http://localhost/v1/auth/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            email: "bob@example.com",
            password: "strong-password-2",
          }),
        }),
      );
      expect(regB.status).toBe(201);
      const authB = AuthResponseSchema.parse(await regB.json());

      // User A writes a note; User B cannot see it and can use the same noteId independently
      const putA = await handler(
        new Request("http://localhost/v1/notes/shared-id", {
          method: "PUT",
          headers: authHeaders(authA.token),
          body: JSON.stringify({
            path: "secret.md",
            baseRev: 0,
            encoding: "plain",
            content: "Alice private note",
          }),
        }),
      );
      expect(putA.status).toBe(200);

      const changesB = await handler(
        new Request("http://localhost/v1/changes?since=0", {
          headers: { authorization: `Bearer ${authB.token}` },
        }),
      );
      const parsedB = ChangesResponseSchema.parse(await changesB.json());
      expect(parsedB.changes).toHaveLength(0);

      const changesA2 = await handler(
        new Request("http://localhost/v1/changes?since=0", {
          headers: { authorization: `Bearer ${authA2.token}` },
        }),
      );
      const parsedA2 = ChangesResponseSchema.parse(await changesA2.json());
      expect(parsedA2.changes).toHaveLength(1);
      expect(parsedA2.changes[0]?.content).toBe("Alice private note");
    } finally {
      db.checkpointAndClose();
    }
  });
});
