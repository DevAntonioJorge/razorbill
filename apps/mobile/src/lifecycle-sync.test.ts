// @vitest-environment happy-dom

import { describe, expect, it, vi } from "vite-plus/test";

import {
  MobileLifecycleSync,
  type CapacitorAppPlugin,
  type CapacitorAppState,
  type CapacitorNetworkPlugin,
  type CapacitorNetworkStatus,
} from "./lifecycle-sync.ts";

const createFakeAppPlugin = () => {
  const listeners = new Set<(state: CapacitorAppState) => void>();
  const removeSpy = vi.fn(() => Promise.resolve());

  const plugin: CapacitorAppPlugin = {
    addListener: (_eventName, listener) => {
      listeners.add(listener);
      return Promise.resolve({
        remove: () => {
          listeners.delete(listener);
          return removeSpy();
        },
      });
    },
  };

  return {
    plugin,
    removeSpy,
    emit(isActive: boolean) {
      for (const listener of listeners) {
        listener({ isActive });
      }
    },
  };
};

const createFakeNetworkPlugin = () => {
  const listeners = new Set<(status: CapacitorNetworkStatus) => void>();
  const removeSpy = vi.fn(() => Promise.resolve());

  const plugin: CapacitorNetworkPlugin = {
    addListener: (_eventName, listener) => {
      listeners.add(listener);
      return Promise.resolve({
        remove: () => {
          listeners.delete(listener);
          return removeSpy();
        },
      });
    },
  };

  return {
    plugin,
    removeSpy,
    emit(connected: boolean) {
      for (const listener of listeners) {
        listener({ connected });
      }
    },
  };
};

describe("MobileLifecycleSync", () => {
  it("triggers sync on app resume, visibility visible, network online, and window online", async () => {
    const app = createFakeAppPlugin();
    const network = createFakeNetworkPlugin();
    const onSync = vi.fn(() => Promise.resolve());
    const targetWindow = window;
    const targetDocument = document;

    const lifecycle = new MobileLifecycleSync({
      onSync,
      appPlugin: app.plugin,
      networkPlugin: network.plugin,
      targetWindow,
      targetDocument,
    });

    lifecycle.start();
    lifecycle.start(); // idempotent
    await Promise.resolve();

    // Backgrounding should not trigger sync.
    app.emit(false);
    await Promise.resolve();
    expect(onSync).toHaveBeenCalledTimes(0);

    // Resume triggers sync.
    app.emit(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(onSync).toHaveBeenCalledTimes(1);

    // Disconnecting should not trigger sync.
    network.emit(false);
    await Promise.resolve();
    expect(onSync).toHaveBeenCalledTimes(1);

    // Reconnecting triggers sync.
    network.emit(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(onSync).toHaveBeenCalledTimes(2);

    // Window online event triggers sync.
    targetWindow.dispatchEvent(new Event("online"));
    await Promise.resolve();
    await Promise.resolve();
    expect(onSync).toHaveBeenCalledTimes(3);

    // Document visibilitychange to visible triggers sync.
    Object.defineProperty(targetDocument, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    targetDocument.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
    expect(onSync).toHaveBeenCalledTimes(3);

    Object.defineProperty(targetDocument, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    targetDocument.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
    await Promise.resolve();
    expect(onSync).toHaveBeenCalledTimes(4);

    lifecycle.dispose();
    expect(app.removeSpy).toHaveBeenCalledTimes(1);
    expect(network.removeSpy).toHaveBeenCalledTimes(1);

    // Events after dispose do not trigger sync.
    app.emit(true);
    network.emit(true);
    targetWindow.dispatchEvent(new Event("online"));
    await lifecycle.triggerSync();
    expect(onSync).toHaveBeenCalledTimes(4);
  });

  it("deduplicates concurrent sync calls and forwards event errors to onError", async () => {
    let resolveSync: (() => void) | undefined;
    const onSync = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSync = resolve;
        }),
    );
    const onError = vi.fn();
    const app = createFakeAppPlugin();

    const lifecycle = new MobileLifecycleSync({
      onSync,
      onError,
      appPlugin: app.plugin,
    });

    const first = lifecycle.triggerSync();
    const second = lifecycle.triggerSync();
    expect(lifecycle.isSyncing()).toBe(true);
    expect(first).toBe(second);
    expect(onSync).toHaveBeenCalledTimes(1);

    resolveSync?.();
    await Promise.all([first, second]);
    expect(lifecycle.isSyncing()).toBe(false);

    // Error handling when triggered by lifecycle event.
    lifecycle.start();
    const failure = new Error("offline");
    onSync.mockRejectedValueOnce(failure);
    app.emit(true);
    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledWith(failure);
    });
    expect(lifecycle.isSyncing()).toBe(false);
    lifecycle.dispose();
  });

  it("removes Capacitor listener handles that resolve after dispose()", async () => {
    let resolveHandle: ((handle: { remove(): Promise<void> }) => void) | undefined;
    const removeSpy = vi.fn(() => Promise.resolve());
    const appPlugin: CapacitorAppPlugin = {
      addListener: () =>
        new Promise((resolve) => {
          resolveHandle = resolve;
        }),
    };

    const lifecycle = new MobileLifecycleSync({
      onSync: () => Promise.resolve(),
      appPlugin,
    });

    lifecycle.start();
    lifecycle.dispose();
    resolveHandle?.({ remove: removeSpy });
    await Promise.resolve();
    await Promise.resolve();

    expect(removeSpy).toHaveBeenCalledTimes(1);
  });
});
