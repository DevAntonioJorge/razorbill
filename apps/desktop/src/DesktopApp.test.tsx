// @vitest-environment happy-dom

import {
  FakeClock,
  InMemoryFileSystemAdapter,
  InMemoryMetaStore,
  type VaultChangeEvent,
} from "@razorbill/core";
import { ok } from "@razorbill/protocol";
import { createVaultStore } from "@razorbill/ui";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { DesktopApp } from "./DesktopApp.tsx";
import type { DesktopBridge } from "./ipc-contract.ts";

afterEach(() => {
  cleanup();
});

const createMockBridge = (selectedPath: string | null) => {
  const listeners = new Set<(events: readonly VaultChangeEvent[]) => void>();
  const pickVault = vi.fn(async () => selectedPath);
  const getNoteMeta = vi.fn<DesktopBridge["meta"]["getNoteMeta"]>(async () => null);
  const saveNoteMeta = vi.fn<DesktopBridge["meta"]["saveNoteMeta"]>(async () => undefined);
  const bridge: DesktopBridge = {
    fs: {
      read: vi.fn(),
      write: vi.fn(),
      delete: vi.fn(),
      move: vi.fn(),
      list: vi.fn(async () => ok([])),
      stat: vi.fn(),
      hash: vi.fn(async () => "hash"),
    },
    meta: {
      getDeviceState: vi.fn(async () => null),
      saveDeviceState: vi.fn(async () => undefined),
      getNoteMeta,
      listNoteMeta: vi.fn(async () => []),
      saveNoteMeta,
      deleteNoteMeta: vi.fn(async () => undefined),
    },
    pickVault,
    onVaultChanges: vi.fn((listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
  };
  return {
    bridge,
    pickVault,
    getNoteMeta,
    saveNoteMeta,
    emit: (events: readonly VaultChangeEvent[]) => {
      for (const listener of listeners) {
        listener(events);
      }
    },
    listenerCount: () => listeners.size,
  };
};

describe("DesktopApp", () => {
  it("renders folder picker slot, picks a Vault folder, tests /health, and subscribes to watcher events", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
    const fs = new InMemoryFileSystemAdapter({ clock });
    const meta = new InMemoryMetaStore();
    await fs.write("Welcome.md", "# Welcome\n\nDesktop Vault note.");

    const store = createVaultStore({ fs, meta, clock });
    const loadVaultSpy = vi.spyOn(store.getState(), "loadVault");
    const { bridge, pickVault, emit, listenerCount } = createMockBridge("/Users/dev/Notes");
    const onVaultSelected = vi.fn();
    const onVaultChanges = vi.fn();
    const fetchFn = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/health")) {
        return new Response(JSON.stringify({ ok: true, runtime: "bun", journalMode: "wal" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ cursor: 0, hasMore: false, changes: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const { unmount } = render(
      <DesktopApp
        store={store}
        bridge={bridge}
        onVaultSelected={onVaultSelected}
        onVaultChanges={onVaultChanges}
        fetchFn={fetchFn}
      />,
    );

    expect(screen.getByText("No folder selected yet")).toBeDefined();
    expect(listenerCount()).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "Choose Vault folder" }));
    await waitFor(() => {
      expect(screen.getByText("/Users/dev/Notes")).toBeDefined();
    });
    expect(onVaultSelected).toHaveBeenCalledWith("/Users/dev/Notes");
    expect(loadVaultSpy).toHaveBeenCalled();

    // Watcher event triggers reload
    const event: VaultChangeEvent = {
      type: "create",
      path: "External.md",
      hash: "h-1",
      bytes: 12,
    };
    emit([event]);
    expect(onVaultChanges).toHaveBeenCalledWith([event]);

    // Configure sync via Device Token fallback calls /health + /v1/changes
    fireEvent.click(screen.getByRole("button", { name: "Use Device Token" }));
    fireEvent.change(screen.getByLabelText("Server URL"), {
      target: { value: "https://sync.example.com" },
    });
    fireEvent.change(screen.getByLabelText("Device Token"), {
      target: { value: "rzb_test_token" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Test & Connect" }));

    await waitFor(() => {
      expect(screen.getByRole("complementary", { name: "Vault sidebar" })).toBeDefined();
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);

    // Post-onboarding vault switcher invokes bridge.pickVault()
    const pickCallsBefore = pickVault.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Switch Vault folder" }));
    await waitFor(() => {
      expect(pickVault.mock.calls.length).toBe(pickCallsBefore + 1);
    });

    unmount();
    expect(listenerCount()).toBe(0);
  });

  it("rejects onboarding when /v1/changes returns 401 for an invalid Device Token", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
    const fs = new InMemoryFileSystemAdapter({ clock });
    const meta = new InMemoryMetaStore();
    const store = createVaultStore({ fs, meta, clock });
    const fetchFn = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/health")) {
        return new Response(JSON.stringify({ ok: true, runtime: "bun", journalMode: "wal" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ error: "Invalid token" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    });

    render(<DesktopApp store={store} fetchFn={fetchFn} needsOnboarding={true} />);

    fireEvent.click(screen.getByRole("button", { name: "Use Device Token" }));
    fireEvent.change(screen.getByLabelText("Server URL"), {
      target: { value: "https://sync.example.com" },
    });
    fireEvent.change(screen.getByLabelText("Device Token"), {
      target: { value: "rzb_bad_token" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Test & Connect" }));

    await waitFor(() => {
      expect(screen.getByText(/invalid|unauthorized|token/i)).toBeDefined();
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(store.getState().deviceState).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Vault sidebar" })).toBeNull();
  });

  it("preserves noteId on external rename before loadVault, triggers syncNow when configured, and re-subscribes on bridge change", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
    const fs = new InMemoryFileSystemAdapter({ clock });
    const meta = new InMemoryMetaStore();
    await fs.write(
      "Old.md",
      "# Long note body\n\nLong enough for guarded-hash rename detection.\n",
    );
    const hash = await fs.hash(
      "# Long note body\n\nLong enough for guarded-hash rename detection.\n",
    );
    await meta.saveDeviceState({
      serverUrl: "https://sync.example.com",
      deviceId: "desktop-1",
      lastCursor: 1,
    });
    await meta.saveNoteMeta({
      noteId: "note-1",
      path: "Old.md",
      lastSyncedRev: 1,
      lastSyncedHash: hash,
      lastLocalHash: hash,
      deleted: false,
      baseSnapshot: "# Long note body\n\nLong enough for guarded-hash rename detection.\n",
    });

    const store = createVaultStore({ fs, meta, clock });
    await store.getState().loadVault();

    const callOrder: string[] = [];
    const loadVaultSpy = vi.spyOn(store.getState(), "loadVault").mockImplementation(async () => {
      const updated = await meta.getNoteMeta("note-1");
      callOrder.push(`loadVault:${updated?.path ?? "missing"}`);
      return ok(undefined);
    });
    const syncNowSpy = vi.spyOn(store.getState(), "syncNow").mockResolvedValue(
      ok({
        pulled: 0,
        pushed: 0,
        deleted: 0,
        merged: 0,
        conflicts: 0,
        conflictCopies: [],
        cursor: 1,
      }),
    );

    const bridge1 = createMockBridge("/vault-1");
    bridge1.getNoteMeta.mockImplementation(async (id) => meta.getNoteMeta(id));
    bridge1.saveNoteMeta.mockImplementation(async (nextMeta) => {
      callOrder.push("saveNoteMeta");
      await meta.saveNoteMeta(nextMeta);
    });

    const bridge2 = createMockBridge("/vault-2");

    const { rerender, unmount } = render(
      <DesktopApp store={store} bridge={bridge1.bridge} initialVaultPath="/vault-1" />,
    );
    expect(bridge1.listenerCount()).toBe(1);
    expect(bridge2.listenerCount()).toBe(0);

    // Emit external rename event
    const renameEvent: VaultChangeEvent = {
      type: "rename",
      from: "Old.md",
      to: "New.md",
      hash: "new-hash",
      bytes: 64,
      noteId: "note-1",
    };
    bridge1.emit([renameEvent]);

    await waitFor(() => {
      expect(syncNowSpy).toHaveBeenCalledTimes(1);
    });
    expect(loadVaultSpy).toHaveBeenCalled();
    expect(callOrder.slice(0, 2)).toEqual(["saveNoteMeta", "loadVault:New.md"]);
    expect(await meta.getNoteMeta("note-1")).toMatchObject({
      noteId: "note-1",
      path: "New.md",
      lastLocalHash: "new-hash",
    });

    // Swapping bridge unsubscribes old bridge and subscribes new bridge
    rerender(<DesktopApp store={store} bridge={bridge2.bridge} initialVaultPath="/vault-2" />);
    expect(bridge1.listenerCount()).toBe(0);
    expect(bridge2.listenerCount()).toBe(1);

    unmount();
    expect(bridge2.listenerCount()).toBe(0);
  });
});
