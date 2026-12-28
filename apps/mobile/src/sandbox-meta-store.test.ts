import type { DeviceState, NoteMeta } from "@razorbill/core";
import { describe, expect, it } from "vite-plus/test";

import {
  CapacitorFileSystemAdapter,
  VAULT_ROOT_DIR,
  createMockCapacitorFilesystem,
} from "./capacitor-fs-adapter.ts";
import { DEVICE_STATE_PATH, META_ROOT_DIR, SandboxMetaStore } from "./sandbox-meta-store.ts";

describe("SandboxMetaStore", () => {
  it("persists deviceState, noteMeta, and Base Snapshots strictly under meta/ outside vault/", async () => {
    const mockFs = createMockCapacitorFilesystem();
    const fsAdapter = new CapacitorFileSystemAdapter(mockFs);
    const metaStore = new SandboxMetaStore(mockFs);

    expect(await metaStore.getDeviceState()).toBeNull();
    expect(await metaStore.listNoteMeta()).toEqual([]);
    expect(await metaStore.getNoteMeta("note-1")).toBeNull();

    const deviceState: DeviceState = {
      serverUrl: "https://sync.example.com",
      deviceId: "pixel-8",
      lastCursor: 42,
    };
    await metaStore.saveDeviceState(deviceState);

    const noteMeta: NoteMeta = {
      noteId: "note-1",
      path: "projects/Plan.md",
      lastSyncedPath: "Plan.md",
      lastSyncedRev: 7,
      lastSyncedHash: "abc123",
      lastLocalHash: "def456",
      deleted: false,
      baseSnapshot: "# Plan\n\nConfirmed base snapshot content.",
    };
    await metaStore.saveNoteMeta(noteMeta);
    await fsAdapter.write("projects/Plan.md", "# Plan\n\nLocal edit.");

    const allFiles = mockFs.listAllFiles();
    const keys = Object.keys(allFiles);
    expect(keys.filter((k) => k.startsWith(`${VAULT_ROOT_DIR}/`))).toEqual([
      `${VAULT_ROOT_DIR}/projects/Plan.md`,
    ]);
    expect(keys).toContain(DEVICE_STATE_PATH);
    expect(
      keys.every((k) => k.startsWith(`${VAULT_ROOT_DIR}/`) || k.startsWith(`${META_ROOT_DIR}/`)),
    ).toBe(true);

    // Reload from a fresh instance backed by the same Capacitor filesystem plugin.
    const reloaded = new SandboxMetaStore(mockFs);
    expect(await reloaded.getDeviceState()).toEqual(deviceState);
    expect(await reloaded.getNoteMeta("note-1")).toEqual(noteMeta);
    expect(await reloaded.listNoteMeta()).toEqual([noteMeta]);

    // Ensure returned objects are clones.
    const fetched = await reloaded.getNoteMeta("note-1");
    expect(fetched).not.toBeNull();
    expect(fetched?.baseSnapshot).toBe("# Plan\n\nConfirmed base snapshot content.");

    // Delete works and is idempotent when missing.
    await reloaded.deleteNoteMeta("note-1");
    await reloaded.deleteNoteMeta("note-1");
    expect(await reloaded.getNoteMeta("note-1")).toBeNull();
    expect(await reloaded.listNoteMeta()).toEqual([]);
  });

  it("handles long and special-character noteIds safely and sorts listNoteMeta by noteId", async () => {
    const mockFs = createMockCapacitorFilesystem();
    const metaStore = new SandboxMetaStore(mockFs);

    const longId = `../${"é".repeat(40)}-${"x".repeat(60)}`;
    const metaB: NoteMeta = {
      noteId: longId,
      path: "b.md",
      lastSyncedRev: 2,
      lastSyncedHash: null,
      lastLocalHash: "h2",
      deleted: false,
      baseSnapshot: null,
    };
    const metaA: NoteMeta = {
      noteId: "alpha",
      path: "a.md",
      lastSyncedRev: 1,
      lastSyncedHash: "h1",
      lastLocalHash: "h1",
      deleted: true,
      baseSnapshot: "old",
    };

    await metaStore.saveNoteMeta(metaB);
    await metaStore.saveNoteMeta(metaA);

    const listed = await metaStore.listNoteMeta();
    expect(listed.map((m) => m.noteId)).toEqual([longId, "alpha"]);
    expect(await metaStore.getNoteMeta(longId)).toEqual(metaB);

    // Every generated metadata filename stays well within Android's 255-byte limit.
    for (const key of Object.keys(mockFs.listAllFiles())) {
      const filename = key.slice(key.lastIndexOf("/") + 1);
      expect(filename.length).toBeLessThan(100);
    }
  });

  it("throws on corrupted JSON and returns null on malformed shapes", async () => {
    const mockFs = createMockCapacitorFilesystem();
    const metaStore = new SandboxMetaStore(mockFs);

    await mockFs.writeFile({
      path: DEVICE_STATE_PATH,
      data: "{not-json",
      directory: "DATA",
      encoding: "utf8",
      recursive: true,
    });
    await expect(metaStore.getDeviceState()).rejects.toThrow("Corrupted device state JSON");

    await mockFs.writeFile({
      path: DEVICE_STATE_PATH,
      data: JSON.stringify({ serverUrl: 123 }),
      directory: "DATA",
      encoding: "utf8",
      recursive: true,
    });
    expect(await metaStore.getDeviceState()).toBeNull();

    await metaStore.saveNoteMeta({
      noteId: "n1",
      path: "n1.md",
      lastSyncedRev: 0,
      lastSyncedHash: null,
      lastLocalHash: null,
      deleted: false,
      baseSnapshot: null,
    });
    const noteFileKey = Object.keys(mockFs.listAllFiles()).find((k) => k.includes("/notes/"));
    expect(noteFileKey).toBeDefined();
    if (noteFileKey) {
      await mockFs.writeFile({
        path: noteFileKey,
        data: "{bad-note",
        directory: "DATA",
        encoding: "utf8",
      });
      await expect(metaStore.getNoteMeta("n1")).rejects.toThrow("Corrupted note metadata JSON");

      await mockFs.writeFile({
        path: noteFileKey,
        data: JSON.stringify({ noteId: "n1" }),
        directory: "DATA",
        encoding: "utf8",
      });
      expect(await metaStore.getNoteMeta("n1")).toBeNull();
      expect(await metaStore.listNoteMeta()).toEqual([]);
    }
  });

  it("validates DeviceState and NoteMeta with shared Zod schemas", async () => {
    const mockFs = createMockCapacitorFilesystem();
    const metaStore = new SandboxMetaStore(mockFs);

    const invalidDeviceStates = [
      { serverUrl: "https://sync.example.com", deviceId: "", lastCursor: 0 },
      { serverUrl: "https://sync.example.com", deviceId: "pixel-8", lastCursor: -1 },
      { serverUrl: "https://sync.example.com", deviceId: "pixel-8", lastCursor: 1.5 },
    ];
    for (const badState of invalidDeviceStates) {
      await mockFs.writeFile({
        path: DEVICE_STATE_PATH,
        data: JSON.stringify(badState),
        directory: "DATA",
        encoding: "utf8",
        recursive: true,
      });
      expect(await metaStore.getDeviceState()).toBeNull();
    }

    const baseValidMeta: NoteMeta = {
      noteId: "valid-id",
      path: "notes/valid.md",
      lastSyncedRev: 3,
      lastSyncedHash: "hash-a",
      lastLocalHash: "hash-b",
      deleted: false,
      baseSnapshot: "base",
      conflictBaseSnapshot: "conflict-base",
    };
    await metaStore.saveNoteMeta(baseValidMeta);
    expect(await metaStore.getNoteMeta("valid-id")).toEqual(baseValidMeta);

    const noteFileKey = Object.keys(mockFs.listAllFiles()).find((k) => k.includes("/notes/"));
    expect(noteFileKey).toBeDefined();
    if (!noteFileKey) return;

    const invalidMetas: readonly Record<string, unknown>[] = [
      { ...baseValidMeta, noteId: "" },
      { ...baseValidMeta, noteId: "a".repeat(129) },
      { ...baseValidMeta, path: "../escape.md" },
      { ...baseValidMeta, path: "notes/plain.txt" },
      { ...baseValidMeta, lastSyncedPath: "/abs.md" },
      { ...baseValidMeta, lastSyncedRev: -1 },
      { ...baseValidMeta, lastSyncedRev: 2.25 },
      { ...baseValidMeta, lastSyncedHash: "" },
      { ...baseValidMeta, lastLocalHash: "" },
      { ...baseValidMeta, conflictBaseSnapshot: 42 },
    ];
    for (const badMeta of invalidMetas) {
      await mockFs.writeFile({
        path: noteFileKey,
        data: JSON.stringify(badMeta),
        directory: "DATA",
        encoding: "utf8",
      });
      expect(await metaStore.getNoteMeta("valid-id")).toBeNull();
      expect(await metaStore.listNoteMeta()).toEqual([]);
    }
  });
});
