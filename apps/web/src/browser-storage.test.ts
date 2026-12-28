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

  it("handles corrupt storage payloads and null storage gracefully", async () => {
    const corruptStorage: StorageLike = {
      getItem: () => "{not-valid-json",
      setItem: () => {
        throw new Error("quota exceeded");
      },
    };
    const fsCorrupt = new BrowserFileSystemAdapter({
      storage: corruptStorage,
      seedIfEmpty: DEFAULT_WELCOME_NOTES,
    });
    expect((await fsCorrupt.list()).ok).toBe(true);

    const fsNull = new BrowserFileSystemAdapter({
      storage: null,
      seedIfEmpty: { "A.md": "alpha" },
    });
    await fsNull.write("B.md", "beta");
    expect(await fsNull.list()).toEqual({ ok: true, value: ["A.md", "B.md"] });

    const metaCorrupt = new BrowserMetaStore({ storage: corruptStorage });
    expect(await metaCorrupt.getDeviceState()).toBeNull();
    expect(await metaCorrupt.listNoteMeta()).toEqual([]);

    const metaNull = new BrowserMetaStore({ storage: null });
    await metaNull.saveDeviceState({
      serverUrl: "http://127.0.0.1:8787",
      deviceId: "web-null",
      lastCursor: 0,
    });
    expect((await metaNull.getDeviceState())?.deviceId).toBe("web-null");
  });

  it("persists deviceState and noteMeta across BrowserMetaStore instances", async () => {
    const storage = createMemoryStorage();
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
