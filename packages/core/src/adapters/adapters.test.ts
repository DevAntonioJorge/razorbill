import { describe, expect, it } from "vite-plus/test";

import { FakeClock } from "./fake-clock.ts";
import { InMemoryFileSystemAdapter } from "./in-memory-fs.ts";
import { InMemoryMetaStore } from "./in-memory-meta-store.ts";

describe("FakeClock", () => {
  it("tracks, advances, and sets time deterministically", () => {
    const clock = new FakeClock(1_000);
    expect(clock.nowMs()).toBe(1_000);
    expect(clock.advance(250)).toBe(1_250);
    expect(clock.nowMs()).toBe(1_250);
    clock.set(5_000);
    expect(clock.nowMs()).toBe(5_000);
  });

  it("rejects invalid non-finite or negative durations", () => {
    expect(() => new FakeClock(Number.NaN)).toThrow(RangeError);
    const clock = new FakeClock();
    expect(() => clock.advance(-1)).toThrow(RangeError);
    expect(() => clock.advance(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => clock.set(Number.NaN)).toThrow(RangeError);
  });
});

describe("InMemoryFileSystemAdapter", () => {
  it("supports write, read, stat, list, move, delete, and hash", async () => {
    const clock = new FakeClock(100);
    const fs = new InMemoryFileSystemAdapter({
      clock,
      initialFiles: {
        "z.md": "last",
        "a/first.md": "café",
      },
    });

    const initialList = await fs.list();
    expect(initialList).toEqual({ ok: true, value: ["a/first.md", "z.md"] });

    clock.advance(50);
    const writeRes = await fs.write("b.md", "updated body");
    expect(writeRes.ok).toBe(true);

    const readRes = await fs.read("b.md");
    expect(readRes).toEqual({ ok: true, value: "updated body" });

    const statRes = await fs.stat("a/first.md");
    expect(statRes).toEqual({
      ok: true,
      value: { path: "a/first.md", bytes: 5, mtimeMs: 100 },
    });

    const bStat = await fs.stat("b.md");
    expect(bStat).toEqual({
      ok: true,
      value: { path: "b.md", bytes: 12, mtimeMs: 150 },
    });

    // Atomic overwrite preserves exact new contents.
    const overwriteRes = await fs.write("b.md", "new");
    expect(overwriteRes.ok).toBe(true);
    expect(await fs.read("b.md")).toEqual({ ok: true, value: "new" });

    // Move same path is a no-op.
    expect(await fs.move("b.md", "b.md")).toEqual({ ok: true, value: undefined });

    // Move to new path removes source and updates mtime.
    clock.advance(25);
    expect(await fs.move("b.md", "archive/b-moved.md")).toEqual({ ok: true, value: undefined });
    expect((await fs.read("b.md")).ok).toBe(false);
    expect(await fs.read("archive/b-moved.md")).toEqual({ ok: true, value: "new" });
    expect(await fs.stat("archive/b-moved.md")).toEqual({
      ok: true,
      value: { path: "archive/b-moved.md", bytes: 3, mtimeMs: 175 },
    });

    // Move overwrites destination atomically.
    expect(await fs.move("archive/b-moved.md", "z.md")).toEqual({ ok: true, value: undefined });
    expect(await fs.read("z.md")).toEqual({ ok: true, value: "new" });
    expect(await fs.list()).toEqual({ ok: true, value: ["a/first.md", "z.md"] });

    // Delete works and second delete fails cleanly.
    expect(await fs.delete("z.md")).toEqual({ ok: true, value: undefined });
    const missingDelete = await fs.delete("z.md");
    expect(missingDelete.ok).toBe(false);

    expect(await fs.hash("hello")).toBe(
      "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
    );
  });

  it("rejects invalid paths in constructor and operations", async () => {
    expect(() => new InMemoryFileSystemAdapter({ initialFiles: { "../bad.md": "x" } })).toThrow();

    const fs = new InMemoryFileSystemAdapter();
    expect((await fs.read("/abs.md")).ok).toBe(false);
    expect((await fs.write("notes\\a.md", "x")).ok).toBe(false);
    expect((await fs.delete("notes/a.txt")).ok).toBe(false);
    expect((await fs.move("../a.md", "b.md")).ok).toBe(false);
    expect((await fs.move("a.md", "../b.md")).ok).toBe(false);
    expect((await fs.stat("a//b.md")).ok).toBe(false);
    expect((await fs.move("missing.md", "dest.md")).ok).toBe(false);
    expect((await fs.stat("missing.md")).ok).toBe(false);
  });

  it("returns FsError with AbortedError cause when AbortSignal is aborted", async () => {
    const fs = new InMemoryFileSystemAdapter({ initialFiles: { "note.md": "content" } });
    const controller = new AbortController();
    controller.abort();

    const calls = [
      fs.read("note.md", controller.signal),
      fs.write("note.md", "new", controller.signal),
      fs.delete("note.md", controller.signal),
      fs.move("note.md", "other.md", controller.signal),
      fs.list(controller.signal),
      fs.stat("note.md", controller.signal),
    ];

    for (const promise of calls) {
      const result = await promise;
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error._tag).toBe("FsError");
        expect(result.error.cause).toEqual({
          _tag: "AbortedError",
          message: "Operation aborted",
        });
      }
    }
  });
});

describe("InMemoryMetaStore", () => {
  it("stores and defensively copies deviceState and noteMeta", async () => {
    const store = new InMemoryMetaStore();
    expect(await store.getDeviceState()).toBeNull();
    expect(await store.getNoteMeta("n1")).toBeNull();
    expect(await store.listNoteMeta()).toEqual([]);

    const state = {
      serverUrl: "https://sync.example.com",
      deviceId: "dev-1",
      lastCursor: 4,
    };
    await store.saveDeviceState(state);
    state.lastCursor = 999;
    expect(await store.getDeviceState()).toEqual({
      serverUrl: "https://sync.example.com",
      deviceId: "dev-1",
      lastCursor: 4,
    });

    const fetchedState = await store.getDeviceState();
    if (fetchedState) {
      (fetchedState as { lastCursor: number }).lastCursor = 123;
    }
    expect((await store.getDeviceState())?.lastCursor).toBe(4);

    const metaB = {
      noteId: "n-b",
      path: "b.md",
      lastSyncedRev: 2,
      lastSyncedHash: "h2",
      lastLocalHash: "h2",
      deleted: false,
      baseSnapshot: "body b",
    };
    const metaA = {
      noteId: "n-a",
      path: "a.md",
      lastSyncedRev: 1,
      lastSyncedHash: "h1",
      lastLocalHash: "h1",
      deleted: false,
      baseSnapshot: "body a",
    };

    await store.saveNoteMeta(metaB);
    await store.saveNoteMeta(metaA);
    metaA.deleted = true;

    expect(await store.getNoteMeta("n-a")).toEqual({
      ...metaA,
      deleted: false,
    });
    expect((await store.listNoteMeta()).map((entry) => entry.noteId)).toEqual(["n-a", "n-b"]);

    await store.deleteNoteMeta("n-a");
    expect(await store.getNoteMeta("n-a")).toBeNull();
    expect((await store.listNoteMeta()).map((entry) => entry.noteId)).toEqual(["n-b"]);
  });
});
