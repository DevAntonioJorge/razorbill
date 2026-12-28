import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { FakeClock, type VaultChangeEvent } from "@razorbill/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { FileMetaStore } from "./file-meta-store.ts";
import { IpcFileSystemAdapter, IpcMetaStore } from "./ipc-adapters.ts";
import {
  IPC_CHANNELS,
  assertDeviceStateArg,
  assertNoteIdArg,
  assertNoteMetaArg,
  assertStringArg,
  type DesktopIpcInvokeChannel,
  type DesktopIpcInvokeMap,
  type IpcMainLike,
  type IpcRendererLike,
  type IpcRendererListener,
} from "./ipc-contract.ts";
import {
  broadcastVaultChanges,
  createDesktopSession,
  createMainWindowOptions,
  registerDesktopIpcHandlers,
} from "./main.ts";
import { NodeFileSystemAdapter } from "./node-fs-adapter.ts";
import {
  DESKTOP_BRIDGE_GLOBAL_KEY,
  createDesktopPreloadApi,
  exposeDesktopBridge,
} from "./preload.ts";

type HandlerTable = {
  [K in DesktopIpcInvokeChannel]?: (
    _event: unknown,
    ...args: readonly unknown[]
  ) => DesktopIpcInvokeMap[K]["result"] | Promise<DesktopIpcInvokeMap[K]["result"]>;
};

const createFakeIpcBus = () => {
  const handlers: HandlerTable = {};
  const listeners = new Map<string, Set<IpcRendererListener>>();

  const ipcMain: IpcMainLike = {
    handle(channel, listener) {
      Object.defineProperty(handlers, channel, {
        value: listener,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    },
  };

  const callRaw = async (channel: DesktopIpcInvokeChannel, ...args: unknown[]) => {
    const handler = handlers[channel];
    if (!handler) {
      throw new Error(`No IPC handler for ${channel}`);
    }
    return handler({}, ...args);
  };

  const ipcRenderer: IpcRendererLike = {
    invoke: async <K extends DesktopIpcInvokeChannel>(
      channel: K,
      ...args: DesktopIpcInvokeMap[K]["args"]
    ): Promise<DesktopIpcInvokeMap[K]["result"]> => {
      const handler = handlers[channel];
      if (!handler) {
        throw new Error(`No IPC handler for ${channel}`);
      }
      return await handler({}, ...args);
    },
    on(channel, listener) {
      let set = listeners.get(channel);
      if (!set) {
        set = new Set();
        listeners.set(channel, set);
      }
      set.add(listener);
    },
    removeListener(channel, listener) {
      listeners.get(channel)?.delete(listener);
    },
  };

  const sendToRenderer = (channel: string, ...args: unknown[]) => {
    for (const listener of listeners.get(channel) ?? []) {
      listener({}, ...args);
    }
  };

  return { ipcMain, ipcRenderer, callRaw, sendToRenderer, listeners };
};

describe("Electron IPC isolation and bridge", () => {
  let vaultRoot: string;
  let userDataDir: string;
  let clock: FakeClock;

  beforeEach(async () => {
    vaultRoot = await mkdtemp(path.join(tmpdir(), "razorbill-ipc-vault-"));
    userDataDir = await mkdtemp(path.join(tmpdir(), "razorbill-ipc-meta-"));
    clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
  });

  afterEach(async () => {
    await rm(vaultRoot, { recursive: true, force: true });
    await rm(userDataDir, { recursive: true, force: true });
  });

  it("enforces contextIsolation, disables nodeIntegration, and enables sandbox", () => {
    const options = createMainWindowOptions("/app/preload.js");
    expect(options.webPreferences).toEqual({
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: "/app/preload.js",
    });
  });

  it("routes fs, meta, dialog, and watcher events cleanly across typed IPC", async () => {
    const bus = createFakeIpcBus();
    let activeFs: NodeFileSystemAdapter | null = null;
    let activeMeta: FileMetaStore | null = null;
    const selectedVaults: string[] = [];

    let cancelDialog = false;
    const dialog = {
      showOpenDialog: vi.fn(async () =>
        cancelDialog
          ? { canceled: true, filePaths: [] }
          : { canceled: false, filePaths: [vaultRoot] },
      ),
    };

    registerDesktopIpcHandlers(bus.ipcMain, dialog, {
      getFs: () => activeFs,
      getMeta: () => activeMeta,
      onVaultSelected: (root) => {
        selectedVaults.push(root);
        activeFs = new NodeFileSystemAdapter({ vaultRoot: root, clock });
        activeMeta = new FileMetaStore({ userDataDir, vaultRoot: root });
      },
    });

    const exposed = new Map<string, unknown>();
    const bridge = exposeDesktopBridge(
      {
        exposeInMainWorld(key, api) {
          exposed.set(key, api);
        },
      },
      bus.ipcRenderer,
    );
    expect(exposed.get(DESKTOP_BRIDGE_GLOBAL_KEY)).toBe(bridge);

    const ipcFs = new IpcFileSystemAdapter(bridge);
    const ipcMeta = new IpcMetaStore(bridge);

    // Before picking a Vault folder, fs returns FsError and meta throws
    expect((await ipcFs.list()).ok).toBe(false);
    expect((await ipcFs.read("a.md")).ok).toBe(false);
    expect((await ipcFs.write("a.md", "hi")).ok).toBe(false);
    expect((await ipcFs.delete("a.md")).ok).toBe(false);
    expect((await ipcFs.move("a.md", "b.md")).ok).toBe(false);
    expect((await ipcFs.stat("a.md")).ok).toBe(false);
    await expect(ipcFs.hash("hi")).rejects.toThrow(/No Vault folder/i);
    await expect(ipcMeta.getDeviceState()).rejects.toThrow(/No Vault folder/i);

    // Canceled folder dialog
    cancelDialog = true;
    expect(await bridge.pickVault()).toBeNull();

    // Selecting a Vault initializes Node FS & FileMetaStore
    cancelDialog = false;
    expect(await bridge.pickVault()).toBe(vaultRoot);
    expect(selectedVaults).toEqual([vaultRoot]);

    // Round-trip FS operations
    expect((await ipcFs.write("notes/Home.md", "# Home\n\nWelcome")).ok).toBe(true);
    const readRes = await ipcFs.read("notes/Home.md");
    expect(readRes.ok && readRes.value).toBe("# Home\n\nWelcome");
    const listRes = await ipcFs.list();
    expect(listRes.ok && listRes.value).toEqual(["notes/Home.md"]);
    const statRes = await ipcFs.stat("notes/Home.md");
    expect(statRes.ok && statRes.value.path).toBe("notes/Home.md");
    expect((await ipcFs.hash("abc")).length).toBe(64);
    expect((await ipcFs.move("notes/Home.md", "notes/Start.md")).ok).toBe(true);
    expect((await ipcFs.delete("notes/Start.md")).ok).toBe(true);

    // Path traversal rejected in IPC handler
    expect((await ipcFs.read("../escape.md")).ok).toBe(false);

    // Round-trip MetaStore operations
    await ipcMeta.saveDeviceState({
      serverUrl: "https://sync.example.com",
      deviceId: "desktop-1",
      lastCursor: 5,
    });
    expect(await ipcMeta.getDeviceState()).toEqual({
      serverUrl: "https://sync.example.com",
      deviceId: "desktop-1",
      lastCursor: 5,
    });

    await ipcMeta.saveNoteMeta({
      noteId: "n-1",
      path: "notes/Start.md",
      lastSyncedPath: "notes/Home.md",
      lastSyncedRev: 2,
      lastSyncedHash: "h1",
      lastLocalHash: "h2",
      deleted: false,
      baseSnapshot: "# Home",
      conflictBaseSnapshot: "# Conflict base",
    });
    const savedNoteMeta = await ipcMeta.getNoteMeta("n-1");
    expect(savedNoteMeta?.baseSnapshot).toBe("# Home");
    expect(savedNoteMeta?.conflictBaseSnapshot).toBe("# Conflict base");
    expect(await ipcMeta.listNoteMeta()).toHaveLength(1);
    await ipcMeta.deleteNoteMeta("n-1");
    expect(await ipcMeta.listNoteMeta()).toHaveLength(0);

    // Watcher broadcast and unsubscribe
    const received: VaultChangeEvent[][] = [];
    const unsubscribe = bridge.onVaultChanges((events) => {
      received.push([...events]);
    });
    const sampleEvents: VaultChangeEvent[] = [
      { type: "create", path: "external.md", hash: "h-ext", bytes: 10 },
    ];
    broadcastVaultChanges({ send: bus.sendToRenderer }, []);
    broadcastVaultChanges({ send: bus.sendToRenderer }, sampleEvents);
    expect(received).toEqual([sampleEvents]);
    unsubscribe();
    broadcastVaultChanges({ send: bus.sendToRenderer }, sampleEvents);
    expect(received).toHaveLength(1);
  });

  it("rejects malformed arguments on IPC handlers and honors AbortSignal on IpcFileSystemAdapter", async () => {
    const bus = createFakeIpcBus();
    const fsAdapter = new NodeFileSystemAdapter({ vaultRoot, clock });
    const metaStore = new FileMetaStore({ userDataDir, vaultRoot });
    registerDesktopIpcHandlers(
      bus.ipcMain,
      { showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })) },
      { getFs: () => fsAdapter, getMeta: () => metaStore },
    );

    await expect(bus.callRaw(IPC_CHANNELS.fsRead, 123)).rejects.toThrow(TypeError);
    await expect(bus.callRaw(IPC_CHANNELS.metaGetNoteMeta, "")).rejects.toThrow(TypeError);
    await expect(
      bus.callRaw(IPC_CHANNELS.metaSaveDeviceState, {
        serverUrl: "",
        deviceId: "d",
        lastCursor: 0,
      }),
    ).rejects.toThrow(TypeError);
    await expect(
      bus.callRaw(IPC_CHANNELS.metaSaveNoteMeta, {
        noteId: "n1",
        path: "a.md",
        lastSyncedRev: -1,
        lastSyncedHash: null,
        lastLocalHash: null,
        deleted: false,
        baseSnapshot: null,
      }),
    ).rejects.toThrow(TypeError);

    expect(() => assertStringArg(42, "x")).toThrow(TypeError);
    expect(() => assertNoteIdArg("")).toThrow(TypeError);
    expect(() => assertDeviceStateArg(null)).toThrow(TypeError);
    expect(() =>
      assertDeviceStateArg({ serverUrl: "https://x", deviceId: "", lastCursor: 0 }),
    ).toThrow(TypeError);
    expect(() =>
      assertDeviceStateArg({ serverUrl: "https://x", deviceId: "d", lastCursor: -1 }),
    ).toThrow(TypeError);
    expect(() => assertNoteMetaArg(null)).toThrow(TypeError);
    expect(() => assertNoteMetaArg({ noteId: "", path: "a.md" })).toThrow(TypeError);
    expect(() => assertNoteMetaArg({ noteId: "n1", path: "bad.txt" })).toThrow(TypeError);
    expect(() =>
      assertNoteMetaArg({
        noteId: "n1",
        path: "a.md",
        lastSyncedPath: "../bad.md",
        lastSyncedRev: 0,
        lastSyncedHash: null,
        lastLocalHash: null,
        deleted: false,
        baseSnapshot: null,
      }),
    ).toThrow(TypeError);
    expect(() =>
      assertNoteMetaArg({
        noteId: "n1",
        path: "a.md",
        lastSyncedRev: 0,
        lastSyncedHash: 123,
        lastLocalHash: null,
        deleted: false,
        baseSnapshot: null,
      }),
    ).toThrow(TypeError);
    expect(() =>
      assertNoteMetaArg({
        noteId: "n1",
        path: "a.md",
        lastSyncedRev: 0,
        lastSyncedHash: null,
        lastLocalHash: 123,
        deleted: false,
        baseSnapshot: null,
      }),
    ).toThrow(TypeError);
    expect(() =>
      assertNoteMetaArg({
        noteId: "n1",
        path: "a.md",
        lastSyncedRev: 0,
        lastSyncedHash: null,
        lastLocalHash: null,
        deleted: "no",
        baseSnapshot: null,
      }),
    ).toThrow(TypeError);
    expect(() =>
      assertNoteMetaArg({
        noteId: "n1",
        path: "a.md",
        lastSyncedRev: 0,
        lastSyncedHash: null,
        lastLocalHash: null,
        deleted: false,
        baseSnapshot: 99,
      }),
    ).toThrow(TypeError);
    expect(() =>
      assertNoteMetaArg({
        noteId: "n1",
        path: "a.md",
        lastSyncedRev: 0,
        lastSyncedHash: null,
        lastLocalHash: null,
        deleted: false,
        baseSnapshot: null,
        conflictBaseSnapshot: 123,
      }),
    ).toThrow(TypeError);
    expect(
      assertNoteMetaArg({
        noteId: "n1",
        path: "a.md",
        lastSyncedRev: 0,
        lastSyncedHash: null,
        lastLocalHash: null,
        deleted: false,
        baseSnapshot: null,
        conflictBaseSnapshot: null,
      }).conflictBaseSnapshot,
    ).toBeNull();

    const bridge = createDesktopPreloadApi(bus.ipcRenderer);
    const ipcFs = new IpcFileSystemAdapter(bridge);
    const controller = new AbortController();
    controller.abort();

    for (const res of await Promise.all([
      ipcFs.read("a.md", controller.signal),
      ipcFs.write("a.md", "x", controller.signal),
      ipcFs.delete("a.md", controller.signal),
      ipcFs.move("a.md", "b.md", controller.signal),
      ipcFs.list(controller.signal),
      ipcFs.stat("a.md", controller.signal),
    ])) {
      expect(res.ok).toBe(false);
    }
  });

  it("creates and stops a desktop session cleanly", async () => {
    const close = vi.fn();
    const session = createDesktopSession({
      vaultRoot,
      userDataDir,
      clock,
      onChanges: () => undefined,
      watchFn: () => ({ close }),
    });
    await session.start();
    expect(session.vaultRoot).toBe(path.resolve(vaultRoot));
    expect(session.watcher.isRunning()).toBe(true);
    session.stop();
    expect(session.watcher.isRunning()).toBe(false);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
