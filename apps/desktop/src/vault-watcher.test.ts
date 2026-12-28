import { copyFile, mkdtemp, rename, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { FakeClock, type VaultChangeEvent } from "@razorbill/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { FileMetaStore } from "./file-meta-store.ts";
import { NodeFileSystemAdapter } from "./node-fs-adapter.ts";
import { VaultWatcher, shouldIgnoreWatchPath, type NativeWatchListener } from "./vault-watcher.ts";

describe("VaultWatcher", () => {
  let vaultRoot: string;
  let userDataDir: string;
  let clock: FakeClock;
  let fsAdapter: NodeFileSystemAdapter;
  let metaStore: FileMetaStore;
  let nativeListener: NativeWatchListener | null;
  let closeMock: ReturnType<typeof vi.fn<() => void>>;
  let scheduled: { readonly callback: () => void; readonly delayMs: number }[];
  let canceled: unknown[];

  beforeEach(async () => {
    vaultRoot = await mkdtemp(path.join(tmpdir(), "razorbill-watcher-vault-"));
    userDataDir = await mkdtemp(path.join(tmpdir(), "razorbill-watcher-meta-"));
    clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
    fsAdapter = new NodeFileSystemAdapter({ vaultRoot, clock, selfWriteWindowMs: 500 });
    metaStore = new FileMetaStore({ userDataDir, vaultRoot });
    nativeListener = null;
    closeMock = vi.fn<() => void>();
    scheduled = [];
    canceled = [];
  });

  afterEach(async () => {
    await rm(vaultRoot, { recursive: true, force: true });
    await rm(userDataDir, { recursive: true, force: true });
  });

  const createWatcher = (onChanges: (events: readonly VaultChangeEvent[]) => void) =>
    new VaultWatcher({
      fs: fsAdapter,
      meta: metaStore,
      clock,
      debounceMs: 300,
      onChanges,
      watchFn: (_root, _opts, listener) => {
        nativeListener = listener;
        return { close: closeMock };
      },
      scheduleFn: (callback, delayMs) => {
        const handle = { callback, delayMs };
        scheduled.push(handle);
        return handle;
      },
      cancelFn: (handle) => {
        canceled.push(handle);
      },
    });

  it("detects external create, update (preserving noteId), and mv rename (>= 32B)", async () => {
    const longContent =
      "# Project Alpha\n\nThis note body is definitely longer than thirty-two bytes for guarded-hash rename detection.\n";
    await fsAdapter.write("Alpha.md", longContent);
    const initialHash = await fsAdapter.hash(longContent);
    await metaStore.saveNoteMeta({
      noteId: "note-alpha",
      path: "Alpha.md",
      lastSyncedRev: 1,
      lastSyncedHash: initialHash,
      lastLocalHash: initialHash,
      deleted: false,
      baseSnapshot: longContent,
    });

    const emitted: VaultChangeEvent[][] = [];
    const watcher = createWatcher((events) => {
      emitted.push([...events]);
    });
    await watcher.start();
    expect(watcher.isRunning()).toBe(true);

    // 1. External create
    await writeFile(path.join(vaultRoot, "NewNote.md"), "# New note\n", "utf8");
    const createEvents = await watcher.flushNow();
    expect(createEvents).toHaveLength(1);
    expect(createEvents[0]?.type).toBe("create");
    if (createEvents[0]?.type === "create") {
      expect(createEvents[0].path).toBe("NewNote.md");
    }

    // 2. External update preserving noteId
    const updatedContent = `${longContent}\nEdited externally.\n`;
    await writeFile(path.join(vaultRoot, "Alpha.md"), updatedContent, "utf8");
    const updateEvents = await watcher.flushNow();
    expect(updateEvents).toHaveLength(1);
    expect(updateEvents[0]).toMatchObject({
      type: "update",
      path: "Alpha.md",
      noteId: "note-alpha",
    });

    // 3. External mv rename (>= 32B) preserving noteId
    await rename(path.join(vaultRoot, "Alpha.md"), path.join(vaultRoot, "RenamedAlpha.md"));
    const renameEvents = await watcher.flushNow();
    expect(renameEvents).toHaveLength(1);
    expect(renameEvents[0]).toMatchObject({
      type: "rename",
      from: "Alpha.md",
      to: "RenamedAlpha.md",
      noteId: "note-alpha",
    });

    expect(emitted).toHaveLength(3);
    watcher.stop();
    expect(watcher.isRunning()).toBe(false);
    expect(closeMock).toHaveBeenCalledTimes(1);
  });

  it("does NOT merge cp + rm as a rename when a surviving copy shares the hash", async () => {
    const sharedBody =
      "# Shared Template\n\nThis template is intentionally well over thirty-two bytes long.\n";
    await fsAdapter.write("source.md", sharedBody);
    await fsAdapter.write("backup.md", sharedBody);
    const sharedHash = await fsAdapter.hash(sharedBody);
    await metaStore.saveNoteMeta({
      noteId: "note-src",
      path: "source.md",
      lastSyncedRev: 1,
      lastSyncedHash: sharedHash,
      lastLocalHash: sharedHash,
      deleted: false,
      baseSnapshot: sharedBody,
    });

    const watcher = createWatcher(() => undefined);
    await watcher.start();

    await copyFile(path.join(vaultRoot, "source.md"), path.join(vaultRoot, "copied.md"));
    await unlink(path.join(vaultRoot, "source.md"));

    const events = await watcher.flushNow();
    expect(events.map((e) => e.type)).toEqual(["create", "delete"]);
    expect(events.some((e) => e.type === "rename")).toBe(false);
    watcher.stop();
  });

  it("suppresses self-write echoes and ignores .tmp, dotfiles, and non-.md events", async () => {
    const watcher = createWatcher(() => undefined);
    await watcher.start();

    // Ignored extensions / hidden paths
    nativeListener?.("change", "notes/file.md.tmp");
    nativeListener?.("change", ".git/index");
    nativeListener?.("change", "notes/image.png");
    expect(scheduled).toHaveLength(0);
    expect(shouldIgnoreWatchPath("notes/.hidden.md")).toBe(true);
    expect(shouldIgnoreWatchPath("notes/ok.md")).toBe(false);

    // Self-write echo suppression
    await fsAdapter.write("self.md", "# Written by app");
    nativeListener?.("change", "self.md");
    expect(scheduled).toHaveLength(0);

    // After self-write window expires, external event schedules debounced flush
    clock.advance(600);
    nativeListener?.("change", "self.md");
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]?.delayMs).toBe(300);
    expect(watcher.hasPendingFlush()).toBe(true);

    // Burst event cancels previous timer and reschedules
    nativeListener?.("change", null);
    expect(canceled).toHaveLength(1);
    expect(scheduled).toHaveLength(2);

    watcher.stop();
    expect(canceled).toHaveLength(2);
    expect(watcher.hasPendingFlush()).toBe(false);
  });

  it("initializes snapshot when flushNow is called before start and executes scheduled callback", async () => {
    const emitted: VaultChangeEvent[][] = [];
    const watcher = createWatcher((events) => {
      emitted.push([...events]);
    });

    await writeFile(path.join(vaultRoot, "pre.md"), "# Pre-start\n", "utf8");
    expect(await watcher.flushNow()).toEqual([]);

    await watcher.start();
    // Calling start twice is a no-op
    await watcher.start();

    await writeFile(path.join(vaultRoot, "scheduled.md"), "# Scheduled\n", "utf8");
    nativeListener?.("change", "scheduled.md");
    expect(scheduled).toHaveLength(1);
    scheduled[0]?.callback();

    // Flush returns any remaining pending changes deterministically
    await vi.waitFor(() => {
      expect(emitted).toHaveLength(1);
    });
    expect(emitted[0]?.[0]?.type).toBe("create");
    watcher.stop();
  });

  it("does not emit phantom events for earlier self-writes when an unrelated external edit arrives later", async () => {
    const initialBody = "# Initial\n\nOriginal content.\n";
    await fsAdapter.write("self.md", initialBody);
    await fsAdapter.write("to-delete.md", "# Will be deleted by app\n");
    await fsAdapter.write("external.md", "# External\n");

    const emitted: VaultChangeEvent[][] = [];
    const watcher = createWatcher((events) => {
      emitted.push([...events]);
    });
    await watcher.start();

    // Perform app self-writes (create, update, delete) and deliver their native echo events
    await fsAdapter.write("created-by-app.md", "# Created by app\n");
    nativeListener?.("rename", "created-by-app.md");
    await fsAdapter.write("self.md", "# Updated by app\n\nNew content.\n");
    nativeListener?.("change", "self.md");
    await fsAdapter.delete("to-delete.md");
    nativeListener?.("rename", "to-delete.md");
    expect(scheduled).toHaveLength(0);

    // Later, after the self-write window expires, an unrelated file is edited externally
    clock.advance(600);
    await writeFile(path.join(vaultRoot, "external.md"), "# External\n\nEdited!\n", "utf8");
    nativeListener?.("change", "external.md");
    expect(scheduled).toHaveLength(1);

    const events = await watcher.flushNow();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "update",
      path: "external.md",
    });
    expect(emitted).toHaveLength(1);
    watcher.stop();
  });
});
