import { describe, expect, it } from "vite-plus/test";

import { FakeClock } from "./adapters/fake-clock.ts";
import {
  DEFAULT_DEBOUNCE_MS,
  GuardedHashDetector,
  MIN_RENAME_BYTES,
  classifyVaultChanges,
} from "./guarded-hash.ts";

describe("classifyVaultChanges (S1-S11)", () => {
  it("S1: classifies unique mv rename >= 32 B as rename preserving noteId", () => {
    const events = classifyVaultChanges(
      { "old.md": { hash: "h-unique", bytes: 120, noteId: "n1" } },
      { "folder/new.md": { hash: "h-unique", bytes: 120 } },
    );

    expect(events).toEqual([
      {
        type: "rename",
        from: "old.md",
        to: "folder/new.md",
        hash: "h-unique",
        bytes: 120,
        noteId: "n1",
      },
    ]);
  });

  it("S2: classifies atomic save (same path, changed hash) as update preserving noteId", () => {
    const events = classifyVaultChanges(
      { "note.md": { hash: "h-v1", bytes: 64, noteId: "n1" } },
      { "note.md": { hash: "h-v2", bytes: 80 } },
    );

    expect(events).toEqual([
      {
        type: "update",
        path: "note.md",
        hash: "h-v2",
        bytes: 80,
        previousHash: "h-v1",
        noteId: "n1",
      },
    ]);
  });

  it("S3: falls back to delete + create when mv and edit happen in the same window", () => {
    const events = classifyVaultChanges(
      { "draft.md": { hash: "h-old", bytes: 100, noteId: "n1" } },
      { "published.md": { hash: "h-edited", bytes: 112 } },
    );

    expect(events).toEqual([
      {
        type: "delete",
        path: "draft.md",
        previousHash: "h-old",
        previousBytes: 100,
        noteId: "n1",
      },
      {
        type: "create",
        path: "published.md",
        hash: "h-edited",
        bytes: 112,
      },
    ]);
  });

  it("S4: avoids cp + rm false positive when a surviving copy shares the hash", () => {
    const events = classifyVaultChanges(
      {
        "original.md": { hash: "h-shared", bytes: 96, noteId: "n1" },
        "backup.md": { hash: "h-shared", bytes: 96, noteId: "n2" },
      },
      {
        "backup.md": { hash: "h-shared", bytes: 96, noteId: "n2" },
        "copy.md": { hash: "h-shared", bytes: 96 },
      },
    );

    expect(events).toEqual([
      {
        type: "create",
        path: "copy.md",
        hash: "h-shared",
        bytes: 96,
      },
      {
        type: "delete",
        path: "original.md",
        previousHash: "h-shared",
        previousBytes: 96,
        noteId: "n1",
      },
    ]);
  });

  it("S5: falls back to delete + create when hash appears multiple times in deleted", () => {
    const events = classifyVaultChanges(
      {
        "a.md": { hash: "h-dup", bytes: 64, noteId: "n1" },
        "b.md": { hash: "h-dup", bytes: 64, noteId: "n2" },
      },
      {
        "c.md": { hash: "h-dup", bytes: 64 },
      },
    );

    expect(events).toEqual([
      { type: "delete", path: "a.md", previousHash: "h-dup", previousBytes: 64, noteId: "n1" },
      { type: "delete", path: "b.md", previousHash: "h-dup", previousBytes: 64, noteId: "n2" },
      { type: "create", path: "c.md", hash: "h-dup", bytes: 64 },
    ]);
  });

  it("S6: falls back to delete + create when hash appears multiple times in created", () => {
    const events = classifyVaultChanges(
      { "a.md": { hash: "h-dup", bytes: 64, noteId: "n1" } },
      {
        "b.md": { hash: "h-dup", bytes: 64 },
        "c.md": { hash: "h-dup", bytes: 64 },
      },
    );

    expect(events).toEqual([
      { type: "delete", path: "a.md", previousHash: "h-dup", previousBytes: 64, noteId: "n1" },
      { type: "create", path: "b.md", hash: "h-dup", bytes: 64 },
      { type: "create", path: "c.md", hash: "h-dup", bytes: 64 },
    ]);
  });

  it("S7: falls back to delete + create for empty files (0 B)", () => {
    const events = classifyVaultChanges(
      { "empty.md": { hash: "e3b0c442", bytes: 0, noteId: "n1" } },
      { "empty-renamed.md": { hash: "e3b0c442", bytes: 0 } },
    );

    expect(events).toEqual([
      { type: "create", path: "empty-renamed.md", hash: "e3b0c442", bytes: 0 },
      {
        type: "delete",
        path: "empty.md",
        previousHash: "e3b0c442",
        previousBytes: 0,
        noteId: "n1",
      },
    ]);
  });

  it("S8: falls back to delete + create for short stubs below 32 B and renames at 32 B", () => {
    const shortStub = classifyVaultChanges(
      { "todo.md": { hash: "h-stub", bytes: 7, noteId: "n1" } },
      { "tasks.md": { hash: "h-stub", bytes: 7 } },
    );
    expect(shortStub.map((event) => event.type)).toEqual(["create", "delete"]);

    const justBelow = classifyVaultChanges(
      { "a.md": { hash: "h-31", bytes: MIN_RENAME_BYTES - 1 } },
      { "b.md": { hash: "h-31", bytes: MIN_RENAME_BYTES - 1 } },
    );
    expect(justBelow.map((event) => event.type)).toEqual(["delete", "create"]);

    const atThreshold = classifyVaultChanges(
      { "a.md": { hash: "h-32", bytes: MIN_RENAME_BYTES } },
      { "b.md": { hash: "h-32", bytes: MIN_RENAME_BYTES } },
    );
    expect(atThreshold).toEqual([
      { type: "rename", from: "a.md", to: "b.md", hash: "h-32", bytes: MIN_RENAME_BYTES },
    ]);
  });

  it("S9: emits create for newly added notes", () => {
    const events = classifyVaultChanges({}, { "new.md": { hash: "h-new", bytes: 42 } });
    expect(events).toEqual([{ type: "create", path: "new.md", hash: "h-new", bytes: 42 }]);
  });

  it("S10: emits delete for removed notes and nothing for unchanged notes", () => {
    const events = classifyVaultChanges(
      {
        "keep.md": { hash: "h-keep", bytes: 50, noteId: "n1" },
        "gone.md": { hash: "h-gone", bytes: 50, noteId: "n2" },
      },
      {
        "keep.md": { hash: "h-keep", bytes: 50, noteId: "n1" },
      },
    );
    expect(events).toEqual([
      { type: "delete", path: "gone.md", previousHash: "h-gone", previousBytes: 50, noteId: "n2" },
    ]);
  });

  it("S11: emits two updates for simultaneous swap a.md <-> b.md", () => {
    const events = classifyVaultChanges(
      {
        "a.md": { hash: "h-a", bytes: 100, noteId: "n1" },
        "b.md": { hash: "h-b", bytes: 120, noteId: "n2" },
      },
      {
        "a.md": { hash: "h-b", bytes: 120 },
        "b.md": { hash: "h-a", bytes: 100 },
      },
    );

    expect(events).toEqual([
      { type: "update", path: "a.md", hash: "h-b", bytes: 120, previousHash: "h-a", noteId: "n1" },
      { type: "update", path: "b.md", hash: "h-a", bytes: 100, previousHash: "h-b", noteId: "n2" },
    ]);
  });

  it("supports Map snapshots cleanly", () => {
    const prev = new Map([["a.md", { hash: "h1", bytes: 40, noteId: "n1" }]]);
    const curr = new Map([["b.md", { hash: "h1", bytes: 40 }]]);
    expect(classifyVaultChanges(prev, curr)).toEqual([
      { type: "rename", from: "a.md", to: "b.md", hash: "h1", bytes: 40, noteId: "n1" },
    ]);
  });
});

describe("GuardedHashDetector", () => {
  it("debounces snapshot transitions using injected Clock with zero global timers", () => {
    const clock = new FakeClock(1_000);
    const detector = new GuardedHashDetector({
      clock,
      initialSnapshot: { "a.md": { hash: "h1", bytes: 64, noteId: "n1" } },
    });

    expect(detector.hasPending()).toBe(false);
    expect(detector.nextFlushMs()).toBeNull();
    expect(detector.flushIfReady()).toBeNull();
    expect(detector.flushNow()).toEqual([]);

    // Intermediate delete at t=1000.
    detector.record({});
    expect(detector.hasPending()).toBe(true);
    expect(detector.nextFlushMs()).toBe(1_000 + DEFAULT_DEBOUNCE_MS);

    // Matching create arrives at t=1150 -> resets debounce window.
    clock.advance(150);
    detector.record({ "b.md": { hash: "h1", bytes: 64 } });
    expect(detector.nextFlushMs()).toBe(1_150 + DEFAULT_DEBOUNCE_MS);

    // Not ready at t=1449.
    clock.advance(DEFAULT_DEBOUNCE_MS - 1);
    expect(detector.flushIfReady()).toBeNull();

    // Ready at t=1450 -> emits single rename.
    clock.advance(1);
    expect(detector.flushIfReady()).toEqual([
      { type: "rename", from: "a.md", to: "b.md", hash: "h1", bytes: 64, noteId: "n1" },
    ]);
    expect(detector.hasPending()).toBe(false);
    expect(detector.nextFlushMs()).toBeNull();
    expect(Array.from(detector.getCommittedSnapshot().keys())).toEqual(["b.md"]);
  });

  it("supports custom debounceMs, flushNow, and rejects invalid debounceMs", () => {
    const clock = new FakeClock(0);
    expect(() => new GuardedHashDetector({ clock, debounceMs: -5 })).toThrow(RangeError);

    const detector = new GuardedHashDetector({ clock, debounceMs: 500 });
    detector.record({ "new.md": { hash: "h-new", bytes: 48 } });
    expect(detector.flushNow()).toEqual([
      { type: "create", path: "new.md", hash: "h-new", bytes: 48 },
    ]);
    expect(detector.hasPending()).toBe(false);
  });
});
