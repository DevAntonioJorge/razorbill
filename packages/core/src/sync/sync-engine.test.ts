import { err, ok } from "@razorbill/protocol";
import type {
  ChangesResponse,
  DeleteNoteResponse,
  HealthResponse,
  NoteId,
  PutNoteRequest,
  PutNoteResponse,
  Result,
} from "@razorbill/protocol";
import { describe, expect, it } from "vite-plus/test";

import { FakeClock } from "../adapters/fake-clock.ts";
import { InMemoryFileSystemAdapter } from "../adapters/in-memory-fs.ts";
import { InMemoryMetaStore } from "../adapters/in-memory-meta-store.ts";
import type { FsError, SyncError } from "../errors.ts";
import type { FileStat, FileSystemAdapter, SyncTransport } from "../ports.ts";
import { InMemorySyncServer } from "./in-memory-transport.ts";
import { SyncEngine, formatConflictCopyPath, type MergeMode } from "./sync-engine.ts";

interface DeviceHarness {
  readonly fs: InMemoryFileSystemAdapter;
  readonly meta: InMemoryMetaStore;
  readonly transport: SyncTransport;
  readonly engine: SyncEngine;
  readonly deviceId: string;
}

const createSequentialIdGenerator = (prefix: string): (() => NoteId) => {
  let counter = 0;
  return () => {
    counter += 1;
    return `${prefix}-note-${String(counter)}`;
  };
};

const createDevice = (
  server: InMemorySyncServer,
  clock: FakeClock,
  deviceId: string,
  options: {
    readonly token?: string;
    readonly mergeMode?: MergeMode;
    readonly pageLimit?: number;
    readonly maxConflictRetries?: number;
    readonly fs?: InMemoryFileSystemAdapter;
    readonly meta?: InMemoryMetaStore;
  } = {},
): DeviceHarness => {
  const fs = options.fs ?? new InMemoryFileSystemAdapter({ clock });
  const meta = options.meta ?? new InMemoryMetaStore();
  const transport = server.createTransport(options.token ?? `token-${deviceId}`);
  const engine = new SyncEngine({
    fs,
    meta,
    transport,
    clock,
    serverUrl: "in-memory://sync",
    deviceId,
    generateNoteId: createSequentialIdGenerator(deviceId),
    ...(options.mergeMode !== undefined ? { mergeMode: options.mergeMode } : {}),
    ...(options.pageLimit !== undefined ? { pageLimit: options.pageLimit } : {}),
    ...(options.maxConflictRetries !== undefined
      ? { maxConflictRetries: options.maxConflictRetries }
      : {}),
  });
  return { fs, meta, transport, engine, deviceId };
};

const readAllFiles = async (fs: InMemoryFileSystemAdapter): Promise<Record<string, string>> => {
  const listRes = await fs.list();
  if (!listRes.ok) {
    throw new Error(listRes.error.message);
  }
  const files: Record<string, string> = {};
  for (const path of listRes.value) {
    const readRes = await fs.read(path);
    if (!readRes.ok) {
      throw new Error(readRes.error.message);
    }
    files[path] = readRes.value;
  }
  return files;
};

describe("formatConflictCopyPath", () => {
  it("formats UTC conflict copy names and avoids collisions", () => {
    const ts = Date.UTC(2026, 11, 28, 14, 5); // 2026-12-28 1405
    const existing = new Set<string>();
    const first = formatConflictCopyPath("folder/notes.md", ts, "desktop-123456", existing);
    expect(first).toBe("folder/notes (conflict 2026-12-28 1405 desktop-).md");

    existing.add(first);
    const second = formatConflictCopyPath("folder/notes.md", ts, "desktop-123456", existing);
    expect(second).toBe("folder/notes (conflict 2026-12-28 1405 desktop-) 2.md");

    const rootPath = formatConflictCopyPath("todo.md", ts, "!!!", new Set());
    expect(rootPath).toBe("todo (conflict 2026-12-28 1405 device).md");
  });
});

describe("InMemorySyncServer", () => {
  it("mirrors /v1 semantics: health, auth revocation, e2e-v1 rejection, 404, 409, pagination", async () => {
    const clock = new FakeClock(1_000);
    const server = new InMemorySyncServer({ clock, allowedTokens: ["tok-a", "tok-b"] });
    const tA = server.createTransport("tok-a");
    const bad = server.createTransport("tok-unknown");

    expect((await tA.health()).ok).toBe(true);
    expect(server.getRevisionCount()).toBe(0);

    const unauthPut = await bad.putNote("n1", {
      path: "a.md",
      baseRev: 0,
      encoding: "plain",
      content: "hi",
    });
    expect(unauthPut.ok ? "" : unauthPut.error._tag).toBe("UnauthorizedError");

    const encErr = await tA.putNote("n1", {
      path: "a.md",
      baseRev: 0,
      encoding: "e2e-v1",
      content: "ciphertext",
    });
    expect(encErr.ok ? "" : encErr.error._tag).toBe("UnsupportedEncodingError");

    const hashMismatch = await tA.putNote("n1", {
      path: "a.md",
      baseRev: 0,
      encoding: "plain",
      content: "hi",
      contentHash: "wrong-hash",
    });
    expect(hashMismatch.ok ? "" : hashMismatch.error).toMatchObject({
      _tag: "NetworkError",
      status: 400,
    });

    const missingDel = await tA.deleteNote("missing", 1);
    expect(missingDel.ok ? "" : missingDel.error._tag).toBe("NotFoundError");

    const p1 = await tA.putNote("n1", {
      path: "a.md",
      baseRev: 0,
      encoding: "plain",
      content: "v1",
    });
    expect(p1.ok).toBe(true);
    expect(server.getNote("n1")?.rev).toBe(1);

    const conflictDel = await tA.deleteNote("n1", 0);
    expect(conflictDel.ok ? "" : conflictDel.error._tag).toBe("ConflictError");

    const p2 = await tA.putNote("n2", {
      path: "b.md",
      baseRev: 0,
      encoding: "plain",
      content: "v2",
    });
    expect(p2.ok).toBe(true);

    const page1 = await tA.getChanges(0, 1);
    expect(page1.ok).toBe(true);
    if (page1.ok) {
      expect(page1.value.hasMore).toBe(true);
      expect(page1.value.cursor).toBe(1);
      expect(page1.value.changes).toHaveLength(1);
    }

    const page2 = await tA.getChanges(1, 10);
    expect(page2.ok).toBe(true);
    if (page2.ok) {
      expect(page2.value.hasMore).toBe(false);
      expect(page2.value.cursor).toBe(2);
      expect(page2.value.changes).toHaveLength(1);
    }

    server.revokeToken("tok-a");
    expect((await tA.getChanges(0, 10)).ok ? "" : "err").toBe("err");
    server.restoreToken("tok-a");
    expect((await tA.getChanges(0, 10)).ok).toBe(true);

    const delOk = await tA.deleteNote("n1", 1);
    expect(delOk).toEqual({ ok: true, value: { noteId: "n1", rev: 3, tombstone: true } });
    expect(server.getNote("n1")?.deleted).toBe(true);
  });
});

describe("SyncEngine (two-device simulations)", () => {
  it("syncs create, edit, in-app rename, and delete Tombstones without resurrection", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0));
    const server = new InMemorySyncServer({ clock });
    const deviceA = createDevice(server, clock, "desktop-a", { pageLimit: 1 });
    const deviceB = createDevice(server, clock, "android-b", { pageLimit: 1 });

    // Create two notes on Device A and sync.
    await deviceA.fs.write("inbox.md", "# Inbox\nFirst item.\n");
    await deviceA.fs.write("projects/plan.md", "# Plan\nInitial draft.\n");
    const s1 = await deviceA.engine.sync();
    expect(s1.ok).toBe(true);
    if (s1.ok) {
      expect(s1.value.pushed).toBe(2);
    }

    // Device B pulls both notes across paginated pages (pageLimit: 1).
    const s2 = await deviceB.engine.sync();
    expect(s2.ok).toBe(true);
    if (s2.ok) {
      expect(s2.value.pulled).toBe(2);
      expect(s2.value.cursor).toBe(2);
    }
    expect(await readAllFiles(deviceB.fs)).toEqual(await readAllFiles(deviceA.fs));

    // Device A renames projects/plan.md -> projects/roadmap.md in-app and edits inbox.md.
    const metaA = (await deviceA.meta.listNoteMeta()).find((m) => m.path === "projects/plan.md");
    expect(metaA).toBeDefined();
    if (metaA) {
      const renameRes = await deviceA.engine.renameNote(metaA.noteId, "projects/roadmap.md");
      expect(renameRes.ok).toBe(true);
    }
    await deviceA.fs.write("inbox.md", "# Inbox\nFirst item.\nSecond item.\n");
    const s3 = await deviceA.engine.sync();
    expect(s3.ok).toBe(true);
    if (s3.ok) {
      expect(s3.value.pushed).toBe(2);
    }

    // Device B pulls rename + edit.
    const s4 = await deviceB.engine.sync();
    expect(s4.ok).toBe(true);
    expect(await readAllFiles(deviceB.fs)).toEqual({
      "inbox.md": "# Inbox\nFirst item.\nSecond item.\n",
      "projects/roadmap.md": "# Plan\nInitial draft.\n",
    });

    // Device A deletes inbox.md (Tombstone).
    await deviceA.fs.delete("inbox.md");
    const s5 = await deviceA.engine.sync();
    expect(s5.ok).toBe(true);
    if (s5.ok) {
      expect(s5.value.deleted).toBe(1);
    }

    // Device B syncs and deletes inbox.md locally; syncing again does NOT resurrect it.
    const s6 = await deviceB.engine.sync();
    expect(s6.ok).toBe(true);
    expect(await readAllFiles(deviceB.fs)).toEqual({
      "projects/roadmap.md": "# Plan\nInitial draft.\n",
    });

    const s7 = await deviceB.engine.sync();
    expect(s7.ok).toBe(true);
    const s8 = await deviceA.engine.sync();
    expect(s8.ok).toBe(true);
    expect(await readAllFiles(deviceA.fs)).toEqual({
      "projects/roadmap.md": "# Plan\nInitial draft.\n",
    });
  });

  it("converges cleanly on identical offline edits without creating a Conflict Copy", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0));
    const server = new InMemorySyncServer({ clock });
    const deviceA = createDevice(server, clock, "dev-a");
    const deviceB = createDevice(server, clock, "dev-b");

    await deviceA.fs.write("note.md", "base\n");
    await deviceA.engine.sync();
    await deviceB.engine.sync();

    await deviceA.fs.write("note.md", "convergent\n");
    await deviceB.fs.write("note.md", "convergent\n");

    await deviceA.engine.sync();
    const resB = await deviceB.engine.sync();
    expect(resB.ok).toBe(true);
    if (resB.ok) {
      expect(resB.value.conflicts).toBe(0);
      expect(resB.value.conflictCopies).toEqual([]);
    }
    expect(await readAllFiles(deviceA.fs)).toEqual({ "note.md": "convergent\n" });
    expect(await readAllFiles(deviceB.fs)).toEqual({ "note.md": "convergent\n" });
  });

  it("cleanly 3-way merges disjoint offline edits and converges across both Devices", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0));
    const server = new InMemorySyncServer({ clock });
    const deviceA = createDevice(server, clock, "dev-a");
    const deviceB = createDevice(server, clock, "dev-b");

    const base = "# Doc\n\nSection A\n\nMiddle unchanged\n\nSection B\n";
    await deviceA.fs.write("doc.md", base);
    await deviceA.engine.sync();
    await deviceB.engine.sync();

    // Device A edits Section A; Device B edits Section B while offline.
    await deviceA.fs.write(
      "doc.md",
      "# Doc\n\nSection A (from A)\n\nMiddle unchanged\n\nSection B\n",
    );
    await deviceB.fs.write(
      "doc.md",
      "# Doc\n\nSection A\n\nMiddle unchanged\n\nSection B (from B)\n",
    );

    await deviceA.engine.sync();
    const syncB = await deviceB.engine.sync();
    expect(syncB.ok).toBe(true);
    if (syncB.ok) {
      expect(syncB.value.merged).toBe(1);
      expect(syncB.value.conflicts).toBe(0);
      expect(syncB.value.pushed).toBe(1);
    }

    await deviceA.engine.sync();
    const expected = "# Doc\n\nSection A (from A)\n\nMiddle unchanged\n\nSection B (from B)\n";
    expect(await readAllFiles(deviceA.fs)).toEqual({ "doc.md": expected });
    expect(await readAllFiles(deviceB.fs)).toEqual({ "doc.md": expected });
  });

  it("creates a Conflict Copy on overlapping edits with zero silent byte loss", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 15, 30));
    const server = new InMemorySyncServer({ clock });
    const deviceA = createDevice(server, clock, "dev-a");
    const deviceB = createDevice(server, clock, "dev-b");

    await deviceA.fs.write("notes/daily.md", "line 1\nline 2\nline 3\n");
    await deviceA.engine.sync();
    await deviceB.engine.sync();

    await deviceA.fs.write("notes/daily.md", "line 1\nedit from A\nline 3\n");
    await deviceB.fs.write("notes/daily.md", "line 1\nedit from B\nline 3\n");

    await deviceA.engine.sync();
    const syncB = await deviceB.engine.sync();
    expect(syncB.ok).toBe(true);
    if (syncB.ok) {
      expect(syncB.value.conflicts).toBe(1);
      expect(syncB.value.conflictCopies).toHaveLength(1);
    }

    await deviceA.engine.sync();
    const filesA = await readAllFiles(deviceA.fs);
    const filesB = await readAllFiles(deviceB.fs);
    expect(filesA).toEqual(filesB);
    expect(filesA["notes/daily.md"]).toBe("line 1\nedit from A\nline 3\n");
    expect(filesA["notes/daily (conflict 2026-12-28 1530 dev-b).md"]).toBe(
      "line 1\nedit from B\nline 3\n",
    );
  });

  it("preserves local edits as a Conflict Copy on delete-vs-edit Tombstone conflict", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 16, 0));
    const server = new InMemorySyncServer({ clock });
    const deviceA = createDevice(server, clock, "dev-a");
    const deviceB = createDevice(server, clock, "dev-b");

    await deviceA.fs.write("important.md", "original\n");
    await deviceA.engine.sync();
    await deviceB.engine.sync();

    // Device A deletes; Device B edits offline.
    await deviceA.fs.delete("important.md");
    await deviceB.fs.write("important.md", "important unsynced edits from B\n");

    await deviceA.engine.sync();
    const syncB = await deviceB.engine.sync();
    expect(syncB.ok).toBe(true);
    if (syncB.ok) {
      expect(syncB.value.conflicts).toBe(1);
      expect(syncB.value.conflictCopies).toEqual(["important (conflict 2026-12-28 1600 dev-b).md"]);
    }

    await deviceA.engine.sync();
    const expected = {
      "important (conflict 2026-12-28 1600 dev-b).md": "important unsynced edits from B\n",
    };
    expect(await readAllFiles(deviceB.fs)).toEqual(expected);
    expect(await readAllFiles(deviceA.fs)).toEqual(expected);
  });

  it("falls back to Conflict Copy in lww mode or when Base Snapshot is missing", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 17, 0));
    const server = new InMemorySyncServer({ clock });
    const deviceA = createDevice(server, clock, "dev-a");
    const deviceBLww = createDevice(server, clock, "dev-b", { mergeMode: "lww" });

    const base = "top\n\nmiddle\n\nbottom\n";
    await deviceA.fs.write("lww.md", base);
    await deviceA.engine.sync();
    await deviceBLww.engine.sync();

    await deviceA.fs.write("lww.md", "TOP\n\nmiddle\n\nbottom\n");
    await deviceBLww.fs.write("lww.md", "top\n\nmiddle\n\nBOTTOM\n");

    await deviceA.engine.sync();
    const resLww = await deviceBLww.engine.sync();
    expect(resLww.ok).toBe(true);
    if (resLww.ok) {
      expect(resLww.value.merged).toBe(0);
      expect(resLww.value.conflicts).toBe(1);
    }

    // Missing baseSnapshot in three-way mode also creates a Conflict Copy.
    const deviceC = createDevice(server, clock, "dev-c", { mergeMode: "three-way" });
    await deviceC.engine.sync();
    const metaC = (await deviceC.meta.listNoteMeta()).find((m) => m.path === "lww.md");
    expect(metaC).toBeDefined();
    if (metaC) {
      await deviceC.meta.saveNoteMeta({ ...metaC, baseSnapshot: null });
    }
    await deviceA.fs.write("lww.md", "TOP2\n\nmiddle\n\nbottom\n");
    await deviceC.fs.write("lww.md", "TOP\n\nmiddle\n\nBOTTOM-C\n");
    await deviceA.engine.sync();

    const resC = await deviceC.engine.sync();
    expect(resC.ok).toBe(true);
    if (resC.ok) {
      expect(resC.value.merged).toBe(0);
      expect(resC.value.conflicts).toBe(1);
      expect(resC.value.conflictCopies).toEqual(["lww (conflict 2026-12-28 1700 dev-c).md"]);
    }
  });

  it("restores remote content when local note was deleted while remote edited", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 17, 30));
    const server = new InMemorySyncServer({ clock });
    const deviceA = createDevice(server, clock, "dev-a");
    const deviceB = createDevice(server, clock, "dev-b");

    await deviceA.fs.write("shared.md", "v1\n");
    await deviceA.engine.sync();
    await deviceB.engine.sync();

    await deviceA.fs.write("shared.md", "v2 edited by A\n");
    await deviceB.fs.delete("shared.md");

    await deviceA.engine.sync();
    const resB = await deviceB.engine.sync();
    expect(resB.ok).toBe(true);
    expect(await readAllFiles(deviceB.fs)).toEqual({ "shared.md": "v2 edited by A\n" });
  });

  it("handles two devices independently creating the same path offline without losing bytes", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 18, 0));
    const server = new InMemorySyncServer({ clock });
    const deviceA = createDevice(server, clock, "dev-a");
    const deviceB = createDevice(server, clock, "dev-b");

    await deviceA.fs.write("same.md", "created on A\n");
    await deviceB.fs.write("same.md", "created on B\n");

    await deviceA.engine.sync();
    const resB = await deviceB.engine.sync();
    expect(resB.ok).toBe(true);
    if (resB.ok) {
      expect(resB.value.conflicts).toBe(1);
    }

    await deviceA.engine.sync();
    expect(await readAllFiles(deviceA.fs)).toEqual({
      "same.md": "created on A\n",
      "same (conflict 2026-12-28 1800 dev-b).md": "created on B\n",
    });
    expect(await readAllFiles(deviceB.fs)).toEqual(await readAllFiles(deviceA.fs));
  });

  it("handles multi-round offline ping-pong convergence", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 19, 0));
    const server = new InMemorySyncServer({ clock });
    const deviceA = createDevice(server, clock, "dev-a");
    const deviceB = createDevice(server, clock, "dev-b");

    await deviceA.fs.write("journal.md", "Header\n\nA-slot: 0\n\nDivider\n\nB-slot: 0\n");
    await deviceA.engine.sync();
    await deviceB.engine.sync();

    for (let round = 1; round <= 3; round += 1) {
      const aContent = await deviceA.fs.read("journal.md");
      const bContent = await deviceB.fs.read("journal.md");
      if (!aContent.ok || !bContent.ok) {
        throw new Error("Expected journal.md to exist");
      }
      await deviceA.fs.write(
        "journal.md",
        aContent.value.replace(/A-slot: \d+/, `A-slot: ${String(round)}`),
      );
      await deviceB.fs.write(
        "journal.md",
        bContent.value.replace(/B-slot: \d+/, `B-slot: ${String(round)}`),
      );
      await deviceA.engine.sync();
      const sB = await deviceB.engine.sync();
      expect(sB.ok).toBe(true);
      await deviceA.engine.sync();
    }

    const expected = "Header\n\nA-slot: 3\n\nDivider\n\nB-slot: 3\n";
    expect(await readAllFiles(deviceA.fs)).toEqual({ "journal.md": expected });
    expect(await readAllFiles(deviceB.fs)).toEqual({ "journal.md": expected });
  });

  it("does NOT advance lastCursor when an FS write fails mid-page", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 20, 0));
    const server = new InMemorySyncServer({ clock });
    const source = createDevice(server, clock, "source");
    await source.fs.write("a.md", "first\n");
    await source.fs.write("b.md", "second\n");
    await source.engine.sync();

    const backingFs = new InMemoryFileSystemAdapter({ clock });
    let failOnSecond = true;
    const flakyFs: FileSystemAdapter = {
      read: (path, signal) => backingFs.read(path, signal),
      write: (path, content, signal): Promise<Result<void, FsError>> => {
        if (failOnSecond && path === "b.md") {
          return Promise.resolve(
            err({ _tag: "FsError", path, operation: "write", message: "disk full" }),
          );
        }
        return backingFs.write(path, content, signal);
      },
      delete: (path, signal) => backingFs.delete(path, signal),
      move: (from, to, signal) => backingFs.move(from, to, signal),
      list: (signal) => backingFs.list(signal),
      stat: (path, signal): Promise<Result<FileStat, FsError>> => backingFs.stat(path, signal),
      hash: (content) => backingFs.hash(content),
    };

    const meta = new InMemoryMetaStore();
    const engine = new SyncEngine({
      fs: flakyFs,
      meta,
      transport: server.createTransport("tok-flaky"),
      clock,
      deviceId: "flaky",
    });

    const failedSync = await engine.sync();
    expect(failedSync.ok).toBe(false);
    if (!failedSync.ok) {
      expect(failedSync.error._tag).toBe("FsError");
    }
    expect((await meta.getDeviceState())?.lastCursor).toBe(0);

    // Retry after disk space recovers: full page replays cleanly and advances cursor.
    failOnSecond = false;
    const recoveredSync = await engine.sync();
    expect(recoveredSync.ok).toBe(true);
    expect((await meta.getDeviceState())?.lastCursor).toBe(2);
    expect(await readAllFiles(backingFs)).toEqual({ "a.md": "first\n", "b.md": "second\n" });
  });

  it("retries on 409 ConflictError up to maxConflictRetries and returns ConflictError on exhaustion", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 21, 0));
    const fs = new InMemoryFileSystemAdapter({ clock, initialFiles: { "race.md": "local\n" } });
    const meta = new InMemoryMetaStore();

    let putAttempts = 0;
    const alwaysConflictTransport: SyncTransport = {
      health: (): Promise<Result<HealthResponse, SyncError>> =>
        Promise.resolve(ok({ ok: true, runtime: "mock", journalMode: "memory" })),
      putNote: (
        noteId: NoteId,
        _req: PutNoteRequest,
      ): Promise<Result<PutNoteResponse, SyncError>> => {
        putAttempts += 1;
        return Promise.resolve(
          err({
            _tag: "ConflictError",
            noteId,
            conflict: { conflict: true, currentRev: putAttempts, deleted: false },
            message: "persistent conflict",
          }),
        );
      },
      deleteNote: (_noteId: NoteId): Promise<Result<DeleteNoteResponse, SyncError>> =>
        Promise.resolve(err({ _tag: "NotFoundError", target: "x", message: "missing" })),
      getChanges: (since: number): Promise<Result<ChangesResponse, SyncError>> =>
        Promise.resolve(ok({ cursor: since, hasMore: false, changes: [] })),
    };

    const engine = new SyncEngine({
      fs,
      meta,
      transport: alwaysConflictTransport,
      clock,
      deviceId: "racer",
      maxConflictRetries: 2,
    });

    const result = await engine.sync();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error._tag).toBe("ConflictError");
    }
    // 1 initial attempt + 2 retries = 3 attempts.
    expect(putAttempts).toBe(3);
  });

  it("respects AbortSignal cancellation cleanly", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 22, 0));
    const server = new InMemorySyncServer({ clock });
    const device = createDevice(server, clock, "abort-dev");
    await device.fs.write("a.md", "hello\n");

    const controller = new AbortController();
    controller.abort();

    const syncRes = await device.engine.sync(controller.signal);
    expect(syncRes.ok ? "" : syncRes.error._tag).toBe("AbortedError");

    const renameRes = await device.engine.renameNote("n1", "b.md", controller.signal);
    expect(renameRes.ok ? "" : renameRes.error._tag).toBe("AbortedError");

    const t = server.createTransport("tok");
    expect((await t.health(controller.signal)).ok ? "" : "err").toBe("err");
    expect(
      (
        await t.putNote(
          "n1",
          { path: "a.md", baseRev: 0, encoding: "plain", content: "x" },
          controller.signal,
        )
      ).ok
        ? ""
        : "err",
    ).toBe("err");
    expect((await t.deleteNote("n1", 0, controller.signal)).ok ? "" : "err").toBe("err");
    expect((await t.getChanges(0, 10, controller.signal)).ok ? "" : "err").toBe("err");
  });

  it("handles convergent delete, fresh pull of tombstone, identical-content same-path create, and 409 DELETE retry", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 23, 0));
    const server = new InMemorySyncServer({ clock });
    const deviceA = createDevice(server, clock, "dev-a");
    const deviceB = createDevice(server, clock, "dev-b");

    // Create + sync note, then both devices delete it offline (convergent tombstone).
    await deviceA.fs.write("both-del.md", "gone\n");
    await deviceA.engine.sync();
    await deviceB.engine.sync();

    await deviceA.fs.delete("both-del.md");
    await deviceB.fs.delete("both-del.md");
    await deviceA.engine.sync();
    const convDel = await deviceB.engine.sync();
    expect(convDel.ok).toBe(true);
    expect(await readAllFiles(deviceB.fs)).toEqual({});

    // Fresh Device C pulls tombstone directly without ever creating the .md file.
    const deviceC = createDevice(server, clock, "dev-c");
    const freshPull = await deviceC.engine.sync();
    expect(freshPull.ok).toBe(true);
    expect(await readAllFiles(deviceC.fs)).toEqual({});

    // Identical content created independently at the same path adopts remote without conflict copy.
    await deviceA.fs.write("twin.md", "same text\n");
    await deviceB.fs.write("twin.md", "same text\n");
    await deviceA.engine.sync();
    const twinRes = await deviceB.engine.sync();
    expect(twinRes.ok).toBe(true);
    if (twinRes.ok) {
      expect(twinRes.value.conflicts).toBe(0);
    }
    expect(await readAllFiles(deviceB.fs)).toEqual({ "twin.md": "same text\n" });

    // Local note never synced then deleted locally emits no Tombstone.
    await deviceA.meta.saveNoteMeta({
      noteId: "unsynced-temp",
      path: "temp.md",
      lastSyncedRev: 0,
      lastSyncedHash: null,
      lastLocalHash: "h",
      deleted: false,
      baseSnapshot: null,
    });
    await deviceA.engine.sync();
    expect(await deviceA.meta.getNoteMeta("unsynced-temp")).toBeNull();

    // 409 retry on DELETE exhausts cleanly and returns ConflictError.
    const fsD = new InMemoryFileSystemAdapter({ clock });
    const metaD = new InMemoryMetaStore();
    await metaD.saveNoteMeta({
      noteId: "del-race",
      path: "del-race.md",
      lastSyncedPath: "del-race.md",
      lastSyncedRev: 1,
      lastSyncedHash: "h1",
      lastLocalHash: "h1",
      deleted: false,
      baseSnapshot: "v1",
    });
    let deleteAttempts = 0;
    const conflictDeleteTransport: SyncTransport = {
      health: () => Promise.resolve(ok({ ok: true, runtime: "mock", journalMode: "memory" })),
      putNote: () =>
        Promise.resolve(err({ _tag: "NotFoundError", target: "x", message: "unused" })),
      deleteNote: (noteId: NoteId) => {
        deleteAttempts += 1;
        return Promise.resolve(
          err({
            _tag: "ConflictError",
            noteId,
            conflict: { conflict: true, currentRev: deleteAttempts + 1, deleted: false },
            message: "delete conflict",
          }),
        );
      },
      getChanges: (since: number) =>
        Promise.resolve(ok({ cursor: since, hasMore: false, changes: [] })),
    };
    const engineD = new SyncEngine({
      fs: fsD,
      meta: metaD,
      transport: conflictDeleteTransport,
      clock,
      deviceId: "dev-d",
      maxConflictRetries: 1,
    });
    const delRaceRes = await engineD.sync();
    expect(delRaceRes.ok).toBe(false);
    if (!delRaceRes.ok) {
      expect(delRaceRes.error._tag).toBe("ConflictError");
    }
    expect(deleteAttempts).toBe(2);
  });

  it("handles renameNote edge cases (missing note and same path no-op) and remote rename with convergent edit", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 23, 30));
    const server = new InMemorySyncServer({ clock });
    const deviceA = createDevice(server, clock, "dev-a");
    const deviceB = createDevice(server, clock, "dev-b");

    const missing = await deviceA.engine.renameNote("missing", "x.md");
    expect(missing.ok ? "" : missing.error._tag).toBe("NotFoundError");

    await deviceA.fs.write("old.md", "base\n");
    await deviceA.engine.sync();
    await deviceB.engine.sync();

    const metaA = (await deviceA.meta.listNoteMeta())[0];
    expect(metaA).toBeDefined();
    if (metaA) {
      expect((await deviceA.engine.renameNote(metaA.noteId, "old.md")).ok).toBe(true);
      expect((await deviceA.engine.renameNote(metaA.noteId, "new.md")).ok).toBe(true);
    }
    await deviceA.fs.write("new.md", "edited both\n");
    await deviceB.fs.write("old.md", "edited both\n");

    await deviceA.engine.sync();
    const resB = await deviceB.engine.sync();
    expect(resB.ok).toBe(true);
    expect(await readAllFiles(deviceB.fs)).toEqual({ "new.md": "edited both\n" });
  });

  it("displaces an existing path occupant instead of overwriting it on convergent edit + remote rename", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 23, 45));
    const server = new InMemorySyncServer({ clock });
    const deviceA = createDevice(server, clock, "dev-a");
    const deviceB = createDevice(server, clock, "dev-b");

    await deviceA.fs.write("old.md", "base\n");
    await deviceA.engine.sync();
    await deviceB.engine.sync();

    // Device A renames old.md -> target.md and edits it.
    const metaA = (await deviceA.meta.listNoteMeta()).find((m) => m.path === "old.md");
    expect(metaA).toBeDefined();
    if (metaA) {
      expect((await deviceA.engine.renameNote(metaA.noteId, "target.md")).ok).toBe(true);
    }
    await deviceA.fs.write("target.md", "convergent edit\n");

    // Device B makes the identical edit at old.md AND creates an unrelated note at target.md.
    await deviceB.fs.write("old.md", "convergent edit\n");
    await deviceB.fs.write("target.md", "unrelated local note at target\n");

    await deviceA.engine.sync();
    const resB = await deviceB.engine.sync();
    expect(resB.ok).toBe(true);
    if (resB.ok) {
      expect(resB.value.conflicts).toBe(1);
      expect(resB.value.conflictCopies).toEqual(["target (conflict 2026-12-28 2345 dev-b).md"]);
    }

    expect(await readAllFiles(deviceB.fs)).toEqual({
      "target.md": "convergent edit\n",
      "target (conflict 2026-12-28 2345 dev-b).md": "unrelated local note at target\n",
    });
  });

  it("preserves pre-conflict baseSnapshot on Conflict Copy even after pushing it", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 23, 50));
    const server = new InMemorySyncServer({ clock });
    const deviceA = createDevice(server, clock, "dev-a");
    const deviceB = createDevice(server, clock, "dev-b");

    const baseText = "line 1\nbase line 2\nline 3\n";
    await deviceA.fs.write("shared.md", baseText);
    await deviceA.engine.sync();
    await deviceB.engine.sync();

    await deviceA.fs.write("shared.md", "line 1\nremote line 2\nline 3\n");
    await deviceB.fs.write("shared.md", "line 1\nlocal line 2\nline 3\n");

    await deviceA.engine.sync();
    const syncB = await deviceB.engine.sync();
    expect(syncB.ok).toBe(true);
    if (syncB.ok) {
      expect(syncB.value.conflicts).toBe(1);
      expect(syncB.value.pushed).toBe(1);
      const conflictPath = syncB.value.conflictCopies[0];
      expect(conflictPath).toBeDefined();
      const conflictMeta = (await deviceB.meta.listNoteMeta()).find((m) => m.path === conflictPath);
      expect(conflictMeta).toBeDefined();
      expect(conflictMeta?.lastSyncedRev).toBeGreaterThan(0);
      expect(conflictMeta?.conflictBaseSnapshot).toBe(baseText);
    }
  });

  it("propagates non-missing-file FsError from delete when removing unclaimed old path", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 23, 55));
    const server = new InMemorySyncServer({ clock });
    const deviceA = createDevice(server, clock, "dev-a");

    await deviceA.fs.write("before.md", "v1\n");
    await deviceA.engine.sync();

    const backingFs = new InMemoryFileSystemAdapter({ clock });
    const metaB = new InMemoryMetaStore();
    let failDelete = false;
    const flakyDeleteFs: FileSystemAdapter = {
      read: (path, signal) => backingFs.read(path, signal),
      write: (path, content, signal) => backingFs.write(path, content, signal),
      delete: (path, signal): Promise<Result<void, FsError>> => {
        if (failDelete && path === "before.md") {
          return Promise.resolve(
            err({ _tag: "FsError", path, operation: "delete", message: "permission denied" }),
          );
        }
        return backingFs.delete(path, signal);
      },
      move: (from, to, signal) => backingFs.move(from, to, signal),
      list: (signal) => backingFs.list(signal),
      stat: (path, signal) => backingFs.stat(path, signal),
      hash: (content) => backingFs.hash(content),
    };
    const engineB = new SyncEngine({
      fs: flakyDeleteFs,
      meta: metaB,
      transport: server.createTransport("tok-flaky-del"),
      clock,
      deviceId: "dev-b",
    });

    expect((await engineB.sync()).ok).toBe(true);

    const metaA = (await deviceA.meta.listNoteMeta()).find((m) => m.path === "before.md");
    expect(metaA).toBeDefined();
    if (metaA) {
      expect((await deviceA.engine.renameNote(metaA.noteId, "after.md")).ok).toBe(true);
    }
    await deviceA.engine.sync();

    failDelete = true;
    const failRes = await engineB.sync();
    expect(failRes.ok).toBe(false);
    if (!failRes.ok) {
      expect(failRes.error._tag).toBe("FsError");
      expect(failRes.error.message).toBe("permission denied");
    }
    expect((await metaB.getDeviceState())?.lastCursor).toBe(1);
  });
});
