import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { DeviceState, NoteMeta } from "@razorbill/core";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { FileMetaStore } from "./file-meta-store.ts";

describe("FileMetaStore", () => {
  let userDataDir: string;
  let vaultRoot: string;

  beforeEach(async () => {
    userDataDir = await mkdtemp(path.join(tmpdir(), "razorbill-desktop-userdata-"));
    vaultRoot = await mkdtemp(path.join(tmpdir(), "razorbill-desktop-vault-"));
  });

  afterEach(async () => {
    await rm(userDataDir, { recursive: true, force: true });
    await rm(vaultRoot, { recursive: true, force: true });
  });

  it("persists deviceState, noteMeta, and base snapshots outside the Vault across restarts", async () => {
    const store1 = new FileMetaStore({ userDataDir, vaultRoot });
    expect(await store1.getDeviceState()).toBeNull();
    expect(await store1.listNoteMeta()).toEqual([]);

    const deviceState: DeviceState = {
      serverUrl: "https://sync.example.com",
      deviceId: "desktop-dev-1",
      lastCursor: 42,
    };
    await store1.saveDeviceState(deviceState);

    const noteA: NoteMeta = {
      noteId: "note-a",
      path: "projects/Alpha.md",
      lastSyncedPath: "Alpha.md",
      lastSyncedRev: 3,
      lastSyncedHash: "hash-synced",
      lastLocalHash: "hash-local",
      deleted: false,
      baseSnapshot: "# Alpha\n\nConfirmed base snapshot content.",
      conflictBaseSnapshot: "# Alpha\n\nConflict base snapshot.",
    };
    const noteTricky: NoteMeta = {
      noteId: "../evil/note:1",
      path: "Tricky.md",
      lastSyncedRev: 1,
      lastSyncedHash: "hash-t",
      lastLocalHash: "hash-t",
      deleted: false,
      baseSnapshot: "Tricky base snapshot",
    };

    // Concurrent writes should serialize without clobbering
    await Promise.all([store1.saveNoteMeta(noteA), store1.saveNoteMeta(noteTricky)]);

    // Verify ZERO files written inside the user's Vault directory
    expect(await readdir(vaultRoot)).toEqual([]);

    // Reload with a brand-new FileMetaStore instance
    const store2 = new FileMetaStore({ userDataDir, vaultRoot });
    expect(await store2.getDeviceState()).toEqual(deviceState);
    expect(await store2.getNoteMeta("note-a")).toEqual(noteA);
    expect(await store2.getNoteMeta("../evil/note:1")).toEqual(noteTricky);
    expect(await store2.getNoteMeta("missing")).toBeNull();

    const listed = await store2.listNoteMeta();
    expect(listed.map((item) => item.noteId)).toEqual(["../evil/note:1", "note-a"]);

    // Clearing baseSnapshot removes the snapshot file
    await store2.saveNoteMeta({ ...noteA, baseSnapshot: null });
    expect((await store2.getNoteMeta("note-a"))?.baseSnapshot).toBeNull();

    // Deleting noteMeta removes both JSON entry and snapshot file
    await store2.deleteNoteMeta("../evil/note:1");
    expect(await store2.getNoteMeta("../evil/note:1")).toBeNull();
    const snapEntries = await readdir(path.join(store2.getMetaDir(), "snapshots"));
    expect(snapEntries).toEqual([]);
  });

  it("refuses to store metadata inside the Vault root", () => {
    expect(() => new FileMetaStore({ userDataDir: vaultRoot, vaultRoot })).toThrow(RangeError);
    expect(
      () => new FileMetaStore({ userDataDir: path.join(vaultRoot, "nested"), vaultRoot }),
    ).toThrow(RangeError);
  });

  it("ignores malformed persisted entries when reading metadata files", async () => {
    const store = new FileMetaStore({ userDataDir, vaultRoot });
    await store.saveDeviceState({
      serverUrl: "https://sync.example.com",
      deviceId: "d1",
      lastCursor: 1,
    });
    const metaDir = store.getMetaDir();
    await writeFile(path.join(metaDir, "device-state.json"), JSON.stringify({ broken: true }));
    await writeFile(
      path.join(metaDir, "notes-meta.json"),
      JSON.stringify({
        "bad-key": {
          noteId: "other-key",
          path: "a.md",
          lastSyncedRev: 0,
          lastSyncedHash: null,
          lastLocalHash: null,
          deleted: false,
        },
        "bad-path": {
          noteId: "bad-path",
          path: "../escape.md",
          lastSyncedRev: 0,
          lastSyncedHash: null,
          lastLocalHash: null,
          deleted: false,
        },
      }),
    );

    expect(await store.getDeviceState()).toBeNull();
    expect(await store.listNoteMeta()).toEqual([]);
  });
});
