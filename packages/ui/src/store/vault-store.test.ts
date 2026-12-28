// @vitest-environment happy-dom

import {
  FakeClock,
  InMemoryFileSystemAdapter,
  InMemoryMetaStore,
  InMemorySyncServer,
  InMemorySyncTransport,
  SyncEngine,
  type FileSystemAdapter,
  type SyncTransport,
} from "@razorbill/core";
import { err, type NoteId } from "@razorbill/protocol";
import { describe, expect, it, vi } from "vite-plus/test";

import { createVaultStore, getOriginalPathFromConflictCopy, isConflictCopyPath } from "../index.ts";

const makeIdGenerator = (prefix = "note") => {
  let counter = 0;
  return (): NoteId => {
    counter += 1;
    return `${prefix}-${String(counter)}`;
  };
};

describe("Conflict Copy path helpers", () => {
  it("recognizes Conflict Copy paths and derives original paths", () => {
    const conflictPath = "notes/Plan (conflict 2026-12-28 1430 device-a).md";
    expect(isConflictCopyPath(conflictPath)).toBe(true);
    expect(isConflictCopyPath("notes/Plan.md")).toBe(false);
    expect(getOriginalPathFromConflictCopy(conflictPath)).toBe("notes/Plan.md");
    expect(getOriginalPathFromConflictCopy("notes/Plan.md")).toBeNull();

    const numbered = "Plan (conflict 2026-12-28 1430 device-a) 2.md";
    expect(isConflictCopyPath(numbered)).toBe(true);
    expect(getOriginalPathFromConflictCopy(numbered)).toBe("Plan.md");
  });
});

describe("createVaultStore", () => {
  it("loads vault, manages notes, folders, daily notes, favorites, theme, and editor mode", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
    const fs = new InMemoryFileSystemAdapter({ clock });
    const meta = new InMemoryMetaStore();
    const applyTheme = vi.fn();

    await fs.write("projects/Alpha.md", "# Alpha\n\nLink to [[Beta]]. #roadmap");
    await fs.write("projects/Beta.md", "# Beta\n\nBody text. #design");

    const store = createVaultStore({
      fs,
      meta,
      clock,
      generateNoteId: makeIdGenerator("id"),
      applyTheme,
    });

    expect(store.getState().syncState).toBe("offline");

    const loadRes = await store.getState().loadVault();
    expect(loadRes.ok).toBe(true);
    expect(Object.keys(store.getState().notes)).toHaveLength(2);
    expect(store.getState().folders).toEqual(["projects"]);

    const alphaId = Object.values(store.getState().notes).find(
      (note) => note.path === "projects/Alpha.md",
    )?.noteId;
    expect(alphaId).toBeDefined();
    if (!alphaId) return;

    const openRes = await store.getState().openNote(alphaId);
    expect(openRes.ok).toBe(true);
    expect(store.getState().activeNoteId).toBe(alphaId);
    expect(store.getState().activeNotePath).toBe("projects/Alpha.md");
    expect(store.getState().activeNoteContent).toContain("[[Beta]]");

    const missingOpen = await store.getState().openNote("missing-id");
    expect(missingOpen.ok).toBe(false);

    // Reloading preserves activeNoteId and prunes deleted favorites
    store.getState().toggleFavorite(alphaId);
    store.getState().toggleFavorite("stale-id");
    expect(store.getState().favorites).toEqual([alphaId, "stale-id"]);
    await store.getState().loadVault();
    expect(store.getState().activeNoteId).toBe(alphaId);
    expect(store.getState().favorites).toEqual([alphaId]);

    store.getState().toggleFavorite(alphaId);
    expect(store.getState().favorites).toEqual([]);

    // Explicit folder creation
    store.getState().createFolder("archive/2026");
    expect(store.getState().folders).toContain("archive");
    expect(store.getState().folders).toContain("archive/2026");

    // Duplicate note rejection & invalid path rejection
    const dupRes = await store.getState().createNote("projects/Alpha.md", "dup");
    expect(dupRes.ok).toBe(false);
    const badPathRes = await store.getState().createNote("../escape.md", "bad");
    expect(badPathRes.ok).toBe(false);

    // Daily note creation and idempotent reopen
    const dailyRes1 = await store.getState().createDailyNote();
    expect(dailyRes1.ok).toBe(true);
    expect(store.getState().activeNotePath).toBe("daily/2026-12-28.md");
    const dailyRes2 = await store.getState().createDailyNote();
    expect(dailyRes2.ok).toBe(true);
    if (dailyRes1.ok && dailyRes2.ok) {
      expect(dailyRes2.value).toBe(dailyRes1.value);
    }

    // Update content & missing note error
    const updateRes = await store
      .getState()
      .updateNoteContent(alphaId, "# Alpha\n\nUpdated [[Beta]] #roadmap");
    expect(updateRes.ok).toBe(true);
    expect(store.getState().notes[alphaId]?.content).toContain("Updated");
    expect((await store.getState().updateNoteContent("missing-id", "x")).ok).toBe(false);

    // Editor mode, theme mode, and note font
    store.getState().setEditorMode("source");
    expect(store.getState().editorMode).toBe("source");
    store.getState().setThemeMode("dark");
    expect(store.getState().themeMode).toBe("dark");
    expect(applyTheme).toHaveBeenLastCalledWith("dark", "sans");
    store.getState().setNoteFont("serif");
    expect(store.getState().noteFont).toBe("serif");
    expect(applyTheme).toHaveBeenLastCalledWith("dark", "serif");
  });

  it("handles rename with Wikilink rewriting, move, search, tags, backlinks, and delete Tombstone", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
    const fs = new InMemoryFileSystemAdapter({ clock });
    const meta = new InMemoryMetaStore();

    const store = createVaultStore({
      fs,
      meta,
      clock,
      generateNoteId: makeIdGenerator("n"),
    });

    const betaRes = await store.getState().createNote("notes/Beta.md", "# Beta\n\nSee [[Beta]]");
    const alphaRes = await store
      .getState()
      .createNote("notes/Alpha.md", "# Alpha\n\nRef [[Beta]] and [[Beta#Top|alias]]. #core");
    expect(betaRes.ok && alphaRes.ok).toBe(true);
    if (!betaRes.ok || !alphaRes.ok) return;

    const betaId = betaRes.value;
    const alphaId = alphaRes.value;

    // Backlinks, outgoing links, tags, wikilink resolution
    expect(store.getState().getBacklinks("notes/Beta.md")).toHaveLength(3);
    expect(store.getState().getOutgoingLinks(alphaId)).toHaveLength(2);
    expect(store.getState().getTags()).toEqual([{ tag: "core", count: 1 }]);
    expect(store.getState().resolveWikilink("Beta")).toBe(betaId);

    // Tag filter & search
    store.getState().setSelectedTag("#core");
    expect(store.getState().selectedTag).toBe("core");
    expect(store.getState().searchResults.map((r) => r.noteId)).toEqual([alphaId]);
    const hits = store.getState().searchNotes("Alpha");
    expect(hits.map((r) => r.noteId)).toEqual([alphaId]);
    store.getState().setSelectedTag(null);
    expect(store.getState().searchNotes("").length).toBe(0);

    // Preview count matches Wikilinks across Vault (2 in Alpha + 1 self-link in Beta = 3)
    expect(store.getState().countWikilinksToUpdate("notes/Beta.md")).toBe(3);

    // Rename with rewriteWikilinks = true
    const renameRes = await store.getState().renameNote(betaId, "notes/Gamma.md");
    expect(renameRes.ok).toBe(true);
    if (renameRes.ok) {
      expect(renameRes.value.updatedNotes).toBe(2);
    }
    expect(store.getState().notes[alphaId]?.content).toContain("[[Gamma]]");
    expect(store.getState().notes[alphaId]?.content).toContain("[[Gamma#Top|alias]]");
    expect(store.getState().notes[betaId]?.content).toContain("[[Gamma]]");

    // No-op rename & error paths
    const noopRename = await store.getState().renameNote(betaId, "notes/Gamma.md");
    expect(noopRename.ok).toBe(true);
    expect((await store.getState().renameNote("missing", "notes/X.md")).ok).toBe(false);
    expect((await store.getState().renameNote(betaId, "../bad.md")).ok).toBe(false);

    // Move to another folder updates Wikilinks to full path
    const moveRes = await store.getState().moveNote(betaId, "archive");
    expect(moveRes.ok).toBe(true);
    expect(store.getState().notes[betaId]?.path).toBe("archive/Gamma.md");
    expect(store.getState().notes[alphaId]?.content).toContain("[[archive/Gamma]]");
    expect((await store.getState().moveNote("missing", "archive")).ok).toBe(false);

    // Delete removes MetaStore record for never-synced notes and clears file + active state
    await store.getState().openNote(alphaId);
    store.getState().toggleFavorite(alphaId);
    const deleteRes = await store.getState().deleteNote(alphaId);
    expect(deleteRes.ok).toBe(true);
    expect(store.getState().activeNoteId).toBeNull();
    expect(store.getState().notes[alphaId]).toBeUndefined();
    expect(store.getState().favorites).toEqual([]);
    const deletedMeta = await meta.getNoteMeta(alphaId);
    expect(deletedMeta).toBeNull();
    expect((await fs.read("notes/Alpha.md")).ok).toBe(false);
    expect((await store.getState().deleteNote(alphaId)).ok).toBe(false);

    // Delete saves a Tombstone record for previously synced notes
    const betaMeta = await meta.getNoteMeta(betaId);
    expect(betaMeta).not.toBeNull();
    if (betaMeta) {
      await meta.saveNoteMeta({ ...betaMeta, lastSyncedRev: 2 });
    }
    const deleteSyncedRes = await store.getState().deleteNote(betaId);
    expect(deleteSyncedRes.ok).toBe(true);
    const tombstonedMeta = await meta.getNoteMeta(betaId);
    expect(tombstonedMeta?.deleted).toBe(true);
    expect(tombstonedMeta?.lastLocalHash).toBeNull();
  });

  it("serializes concurrent updateNoteContent calls and prevents lost keystrokes", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
    const baseFs = new InMemoryFileSystemAdapter({ clock });
    const meta = new InMemoryMetaStore();
    const writeOrder: string[] = [];
    let releaseFirst: (() => void) | undefined;
    const firstWriteGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let writeCount = 0;

    const delayedFs: FileSystemAdapter = {
      read: (path, signal) => baseFs.read(path, signal),
      delete: (path, signal) => baseFs.delete(path, signal),
      move: (from, to, signal) => baseFs.move(from, to, signal),
      list: (signal) => baseFs.list(signal),
      stat: (path, signal) => baseFs.stat(path, signal),
      hash: (content) => baseFs.hash(content),
      async write(path, content, signal) {
        writeCount += 1;
        if (writeCount === 2) {
          // Delay the first updateNoteContent write longer than subsequent writes
          await firstWriteGate;
        }
        writeOrder.push(content);
        return baseFs.write(path, content, signal);
      },
    };

    const store = createVaultStore({
      fs: delayedFs,
      meta,
      clock,
      generateNoteId: makeIdGenerator("seq"),
    });

    const created = await store.getState().createNote("Typing.md", "a");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const noteId = created.value;

    // Fire 3 concurrent keystrokes without awaiting
    const p1 = store.getState().updateNoteContent(noteId, "ab");
    const p2 = store.getState().updateNoteContent(noteId, "abc");
    const p3 = store.getState().updateNoteContent(noteId, "abcd");

    // Optimistic state already reflects the latest keystroke before write 1 finishes
    expect(store.getState().activeNoteContent).toBe("abcd");
    expect(store.getState().notes[noteId]?.content).toBe("abcd");
    expect(
      store
        .getState()
        .index.search("abcd")
        .map((r) => r.noteId),
    ).toEqual([noteId]);

    // Release the first write and wait for all queued writes
    releaseFirst?.();
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(r1.ok && r2.ok && r3.ok).toBe(true);

    expect(writeOrder).toEqual(["a", "ab", "abc", "abcd"]);
    expect(store.getState().activeNoteContent).toBe("abcd");
    expect(store.getState().notes[noteId]?.content).toBe("abcd");
    const diskRead = await baseFs.read("Typing.md");
    expect(diskRead.ok && diskRead.value).toBe("abcd");
    const savedMeta = await meta.getNoteMeta(noteId);
    expect(savedMeta?.lastLocalHash).toBe(await baseFs.hash("abcd"));
  });

  it("rejects renameNote when another active note already exists at target path", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
    const fs = new InMemoryFileSystemAdapter({ clock });
    const meta = new InMemoryMetaStore();
    const store = createVaultStore({
      fs,
      meta,
      clock,
      generateNoteId: makeIdGenerator("col"),
    });

    const aRes = await store.getState().createNote("notes/One.md", "first note");
    const bRes = await store.getState().createNote("notes/Two.md", "second note");
    expect(aRes.ok && bRes.ok).toBe(true);
    if (!aRes.ok || !bRes.ok) return;

    const collisionRes = await store.getState().renameNote(aRes.value, "notes/Two.md");
    expect(collisionRes.ok).toBe(false);
    if (!collisionRes.ok) {
      expect(collisionRes.error).toEqual({
        _tag: "FsError",
        path: "notes/Two.md",
        operation: "move",
        message: "A note already exists at that path",
      });
    }
    expect(store.getState().notes[aRes.value]?.content).toBe("first note");
    expect(store.getState().notes[bRes.value]?.content).toBe("second note");
    const diskTwo = await fs.read("notes/Two.md");
    expect(diskTwo.ok && diskTwo.value).toBe("second note");
  });

  it("syncs with InMemorySyncServer, detects Conflict Copies, resolves them, and handles offline/errors", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 15, 0, 0));
    const server = new InMemorySyncServer({ clock });
    const transportA = new InMemorySyncTransport({ server });
    const transportB = new InMemorySyncTransport({ server });

    const fsA = new InMemoryFileSystemAdapter({ clock });
    const metaA = new InMemoryMetaStore();
    const storeA = createVaultStore({
      fs: fsA,
      meta: metaA,
      transport: null,
      clock,
      deviceId: "device-a",
      generateNoteId: makeIdGenerator("a"),
    });

    // Offline sync returns NetworkError and keeps offline state
    const offlineRes = await storeA.getState().syncNow();
    expect(offlineRes.ok).toBe(false);
    expect(storeA.getState().syncState).toBe("offline");

    // Configure sync transport and push initial note
    await storeA.getState().configureSync({
      serverUrl: "https://sync.local",
      deviceId: "device-a",
      transport: transportA,
    });
    expect(storeA.getState().deviceState?.serverUrl).toBe("https://sync.local");
    expect(storeA.getState().syncState).toBe("online");

    const createdA = await storeA.getState().createNote("Shared.md", "line 1\nline 2\nline 3");
    expect(createdA.ok).toBe(true);
    const syncPush = await storeA.getState().syncNow();
    expect(syncPush.ok).toBe(true);
    expect(storeA.getState().syncState).toBe("online");
    expect(storeA.getState().syncMessage).toContain("Synced r");

    // Second sync with no changes reports Up to date
    const syncIdle = await storeA.getState().syncNow();
    expect(syncIdle.ok).toBe(true);
    expect(storeA.getState().syncMessage).toBe("Up to date");

    // Device B pulls Shared.md and edits overlapping line
    const fsB = new InMemoryFileSystemAdapter({ clock });
    const metaB = new InMemoryMetaStore();
    const engineB = new SyncEngine({
      fs: fsB,
      meta: metaB,
      transport: transportB,
      clock,
      deviceId: "device-b",
      generateNoteId: makeIdGenerator("b"),
    });
    expect((await engineB.sync()).ok).toBe(true);
    await fsB.write("Shared.md", "line 1\nremote edit\nline 3");
    expect((await engineB.sync()).ok).toBe(true);

    // Device A edits the same line locally -> conflict copy created on sync
    if (!createdA.ok) return;
    await storeA.getState().updateNoteContent(createdA.value, "line 1\nlocal edit\nline 3");
    const conflictSync = await storeA.getState().syncNow();
    expect(conflictSync.ok).toBe(true);
    expect(storeA.getState().syncState).toBe("conflict");
    expect(storeA.getState().conflicts).toHaveLength(1);

    const conflictPath = storeA.getState().conflicts[0];
    expect(conflictPath).toBeDefined();
    if (!conflictPath) return;

    // Missing conflict path errors
    expect((await storeA.getState().resolveConflictCopy("nope.md", "keep-remote")).ok).toBe(false);
    // Non-conflict path with keep-both errors
    expect((await storeA.getState().resolveConflictCopy("Shared.md", "keep-both")).ok).toBe(false);

    // Resolution 1: keep-local overwrites original and deletes conflict copy
    const keepLocalRes = await storeA.getState().resolveConflictCopy(conflictPath, "keep-local");
    expect(keepLocalRes.ok).toBe(true);
    expect(storeA.getState().conflicts).toHaveLength(0);
    expect(storeA.getState().syncState).toBe("online");
    expect(storeA.getState().notes[createdA.value]?.content).toContain("local edit");

    // Resolution 2: keep-both renames conflict copy to clean copy name
    const manualConflict1 = "Doc (conflict 2026-12-28 1500 device-a).md";
    await storeA.getState().createNote(manualConflict1, "alt version");
    expect(storeA.getState().conflicts).toEqual([manualConflict1]);
    const keepBothRes = await storeA.getState().resolveConflictCopy(manualConflict1, "keep-both");
    expect(keepBothRes.ok).toBe(true);
    expect(storeA.getState().conflicts).toHaveLength(0);
    expect(
      Object.values(storeA.getState().notes).some((note) => note.path === "Doc (copy).md"),
    ).toBe(true);

    // Resolution 3: keep-remote deletes conflict copy
    const manualConflict2 = "Other (conflict 2026-12-28 1500 device-a).md";
    await storeA.getState().createNote(manualConflict2, "discard me");
    const keepRemoteRes = await storeA
      .getState()
      .resolveConflictCopy(manualConflict2, "keep-remote");
    expect(keepRemoteRes.ok).toBe(true);
    expect(storeA.getState().conflicts).toHaveLength(0);

    // Resolution 4: keep-local when original note no longer exists promotes conflict copy
    const orphanConflict = "Orphan (conflict 2026-12-28 1500 device-a).md";
    await storeA.getState().createNote(orphanConflict, "saved local");
    const promoteRes = await storeA.getState().resolveConflictCopy(orphanConflict, "keep-local");
    expect(promoteRes.ok).toBe(true);
    expect(
      Object.values(storeA.getState().notes).some(
        (note) => note.path === "Orphan.md" && note.content === "saved local",
      ),
    ).toBe(true);

    // Transport failure sets syncState to error
    const failingTransport: SyncTransport = {
      health: async () => err({ _tag: "NetworkError", message: "boom" }),
      putNote: async () => err({ _tag: "NetworkError", message: "boom" }),
      deleteNote: async () => err({ _tag: "NetworkError", message: "boom" }),
      getChanges: async () => err({ _tag: "NetworkError", message: "server down" }),
    };
    storeA.getState().setTransport(failingTransport);
    const failRes = await storeA.getState().syncNow();
    expect(failRes.ok).toBe(false);
    expect(storeA.getState().syncState).toBe("error");
    expect(storeA.getState().syncMessage).toBe("server down");

    // FS failure during loadVault surfaces error
    const brokenFs: FileSystemAdapter = {
      read: (path, signal) => fsA.read(path, signal),
      write: (path, content, signal) => fsA.write(path, content, signal),
      delete: (path, signal) => fsA.delete(path, signal),
      move: (from, to, signal) => fsA.move(from, to, signal),
      list: async () => err({ _tag: "FsError", path: "/", operation: "list", message: "disk err" }),
      stat: (path, signal) => fsA.stat(path, signal),
      hash: (content) => fsA.hash(content),
    };
    const brokenStore = createVaultStore({ fs: brokenFs, meta: metaA, clock });
    const brokenLoad = await brokenStore.getState().loadVault();
    expect(brokenLoad.ok).toBe(false);
    expect(brokenStore.getState().lastError?._tag).toBe("FsError");
  });
});
