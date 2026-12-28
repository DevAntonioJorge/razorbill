import { FakeClock } from "@razorbill/core";
import { describe, expect, it } from "vite-plus/test";

import {
  BrowserFileSystemAdapter,
  BrowserMetaStore,
  DEFAULT_WELCOME_NOTES,
  type StorageLike,
} from "./browser-storage.ts";

const createMemoryStorage = (): StorageLike => {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
};

describe("browser-storage", () => {
  it("seeds initial notes and persists writes, moves, and deletes across instances", async () => {
    const storage = createMemoryStorage();
    const clock = new FakeClock(1_000);
    const fs1 = new BrowserFileSystemAdapter({
      clock,
      storage,
      seedIfEmpty: { "Welcome.md": "# Hello" },
    });

    const listed1 = await fs1.list();
    expect(listed1).toEqual({ ok: true, value: ["Welcome.md"] });

    await fs1.write("Draft.md", "Draft body");
    await fs1.move("Draft.md", "Notes/Final.md");
    await fs1.delete("Welcome.md");

    const fs2 = new BrowserFileSystemAdapter({
      clock,
      storage,
      seedIfEmpty: { "ShouldNotSeed.md": "ignored" },
    });
    const listed2 = await fs2.list();
    expect(listed2).toEqual({ ok: true, value: ["Notes/Final.md"] });
    const content = await fs2.read("Notes/Final.md");
    expect(content).toEqual({ ok: true, value: "Draft body" });
    const stat = await fs2.stat("Notes/Final.md");
    expect(stat.ok).toBe(true);
    const digest = await fs2.hash("Draft body");
    expect(digest).toHaveLength(64);
  });

  it("does not resurrect deleted notes when the vault is intentionally emptied", async () => {
    const storage = createMemoryStorage();
    const fs1 = new BrowserFileSystemAdapter({
      storage,
      seedIfEmpty: { "Welcome.md": "# Hello" },
    });
    await fs1.delete("Welcome.md");

    const fs2 = new BrowserFileSystemAdapter({
      storage,
      seedIfEmpty: { "Welcome.md": "# Resurrected" },
    });
    expect(await fs2.list()).toEqual({ ok: true, value: [] });
  });

  it("drops invalid stored path keys and handles throwing storage cleanly", async () => {
    const badKeysStorage: StorageLike = {
      getItem: () =>
        JSON.stringify({
          version: 1,
          initialized: true,
          files: {
            "../escape.md": "bad",
            "notes.txt": "bad",
            "": "bad",
            "Valid.md": "ok",
          },
        }),
      setItem: () => undefined,
    };
    const fsValid = new BrowserFileSystemAdapter({ storage: badKeysStorage });
    expect(await fsValid.list()).toEqual({ ok: true, value: ["Valid.md"] });

    const throwingGetStorage: StorageLike = {
      getItem: () => {
        throw new Error("storage blocked");
      },
      setItem: () => {
        throw new Error("quota exceeded");
      },
    };
    const fsBlocked = new BrowserFileSystemAdapter({
      storage: throwingGetStorage,
      seedIfEmpty: DEFAULT_WELCOME_NOTES,
    });
    expect((await fsBlocked.list()).ok).toBe(true);
    const writeErr = await fsBlocked.write("Fail.md", "body");
    expect(writeErr.ok).toBe(false);
    expect(await fsBlocked.read("Fail.md")).toMatchObject({ ok: false });

    const fsNull = new BrowserFileSystemAdapter({
      storage: null,
      seedIfEmpty: { "A.md": "alpha" },
    });
    await fsNull.write("B.md", "beta");
    expect(await fsNull.list()).toEqual({ ok: true, value: ["A.md", "B.md"] });

    const metaCorrupt = new BrowserMetaStore({ storage: throwingGetStorage });
    expect(await metaCorrupt.getDeviceState()).toBeNull();
    expect(await metaCorrupt.listNoteMeta()).toEqual([]);

    let failWrites = false;
    const map = new Map<string, string>();
    const flakyStorage: StorageLike = {
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, value) => {
        if (failWrites) {
          throw new Error("quota exceeded");
        }
        map.set(key, value);
      },
    };
    const metaFlaky = new BrowserMetaStore({ storage: flakyStorage });
    await metaFlaky.saveDeviceState({
      serverUrl: "http://127.0.0.1:8787",
      deviceId: "before-fail",
      lastCursor: 1,
    });
    await metaFlaky.saveNoteMeta({
      noteId: "keep-me",
      path: "Keep.md",
      lastSyncedRev: 1,
      lastSyncedHash: "h1",
      lastLocalHash: "h1",
      deleted: false,
      baseSnapshot: "ok",
    });
    failWrites = true;
    await expect(
      metaFlaky.saveDeviceState({
        serverUrl: "http://127.0.0.1:8787",
        deviceId: "after-fail",
        lastCursor: 2,
      }),
    ).rejects.toThrow("quota exceeded");
    await expect(
      metaFlaky.saveNoteMeta({
        noteId: "new-fail",
        path: "Fail.md",
        lastSyncedRev: 1,
        lastSyncedHash: "h2",
        lastLocalHash: "h2",
        deleted: false,
        baseSnapshot: "no",
      }),
    ).rejects.toThrow("quota exceeded");
    await expect(metaFlaky.deleteNoteMeta("keep-me")).rejects.toThrow("quota exceeded");
    expect((await metaFlaky.getDeviceState())?.deviceId).toBe("before-fail");
    expect((await metaFlaky.listNoteMeta()).map((n) => n.noteId)).toEqual(["keep-me"]);

    const metaNull = new BrowserMetaStore({ storage: null });
    await metaNull.saveDeviceState({
      serverUrl: "http://127.0.0.1:8787",
      deviceId: "web-null",
      lastCursor: 0,
    });
    expect((await metaNull.getDeviceState())?.deviceId).toBe("web-null");
  });

  it("serializes concurrent writes and persists deviceState and noteMeta", async () => {
    const storage = createMemoryStorage();
    const fs = new BrowserFileSystemAdapter({ storage });
    await Promise.all([
      fs.write("One.md", "1"),
      fs.write("Two.md", "2"),
      fs.write("Three.md", "3"),
    ]);
    const reloaded = new BrowserFileSystemAdapter({ storage });
    expect(await reloaded.list()).toEqual({ ok: true, value: ["One.md", "Three.md", "Two.md"] });

    const meta1 = new BrowserMetaStore({ storage });
    await meta1.saveDeviceState({
      serverUrl: "http://127.0.0.1:8787",
      deviceId: "web-1",
      lastCursor: 5,
    });
    await meta1.saveNoteMeta({
      noteId: "note-1",
      path: "Welcome.md",
      lastSyncedRev: 2,
      lastSyncedHash: "abc",
      lastLocalHash: "abc",
      deleted: false,
      baseSnapshot: "# Hi",
    });

    const meta2 = new BrowserMetaStore({ storage });
    expect(await meta2.getDeviceState()).toEqual({
      serverUrl: "http://127.0.0.1:8787",
      deviceId: "web-1",
      lastCursor: 5,
    });
    expect((await meta2.getNoteMeta("note-1"))?.path).toBe("Welcome.md");
    expect(await meta2.listNoteMeta()).toHaveLength(1);

    await meta2.deleteNoteMeta("note-1");
    const meta3 = new BrowserMetaStore({ storage });
    expect(await meta3.listNoteMeta()).toEqual([]);
  });
});
