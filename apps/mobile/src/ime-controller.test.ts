// @vitest-environment happy-dom

import { describe, expect, it, vi } from "vite-plus/test";

import {
  ImeController,
  type CapacitorKeyboardInfo,
  type CapacitorKeyboardPlugin,
  type ImeViewportWindow,
} from "./ime-controller.ts";

const createFakeViewport = (initialHeight: number) => {
  const listeners = new Map<string, Set<EventListener>>();
  const viewport = {
    height: initialHeight,
    offsetTop: 0,
    addEventListener(type: string, listener: EventListener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type: string, listener: EventListener) {
      listeners.get(type)?.delete(listener);
    },
    emit(type: string) {
      for (const listener of listeners.get(type) ?? []) {
        listener(new Event(type));
      }
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
  return viewport;
};

const createFakeKeyboardPlugin = () => {
  const showListeners = new Set<(info: CapacitorKeyboardInfo) => void>();
  const hideListeners = new Set<() => void>();
  const removeSpy = vi.fn(() => Promise.resolve());

  const plugin: CapacitorKeyboardPlugin = {
    addListener(
      eventName: "keyboardWillShow" | "keyboardDidShow" | "keyboardWillHide" | "keyboardDidHide",
      listener: (info: CapacitorKeyboardInfo) => void,
    ) {
      if (eventName === "keyboardWillShow" || eventName === "keyboardDidShow") {
        showListeners.add(listener);
        return Promise.resolve({
          remove: () => {
            showListeners.delete(listener);
            return removeSpy();
          },
        });
      }
      const hideListener = (): void => {
        listener({ keyboardHeight: 0 });
      };
      hideListeners.add(hideListener);
      return Promise.resolve({
        remove: () => {
          hideListeners.delete(hideListener);
          return removeSpy();
        },
      });
    },
  };

  return {
    plugin,
    removeSpy,
    emitShow(keyboardHeight: number) {
      for (const listener of showListeners) {
        listener({ keyboardHeight });
      }
    },
    emitHide() {
      for (const listener of hideListeners) {
        listener();
      }
    },
  };
};

describe("ImeController", () => {
  it("tracks visualViewport resize and scroll events and ignores small chrome deltas", () => {
    const viewport = createFakeViewport(800);
    const fakeWindow: ImeViewportWindow = {
      innerHeight: 800,
      visualViewport: viewport,
    };

    const controller = new ImeController({ targetWindow: fakeWindow, minKeyboardHeight: 80 });
    const updates: Array<{ imeOpen: boolean; keyboardHeight: number }> = [];
    const unsubscribe = controller.subscribe((state) => {
      updates.push(state);
    });

    controller.start();
    controller.start(); // idempotent

    // Small browser chrome resize is ignored.
    viewport.height = 750;
    viewport.emit("resize");
    expect(controller.getState()).toEqual({ imeOpen: false, keyboardHeight: 0 });

    // Virtual keyboard opens (~300px).
    viewport.height = 500;
    viewport.emit("resize");
    expect(controller.getState()).toEqual({ imeOpen: true, keyboardHeight: 300 });

    // Scroll updates offsetTop -> adjusts effective keyboard height.
    viewport.offsetTop = 20;
    viewport.emit("scroll");
    expect(controller.getState()).toEqual({ imeOpen: true, keyboardHeight: 280 });

    // Virtual keyboard closes.
    viewport.height = 800;
    viewport.offsetTop = 0;
    viewport.emit("resize");
    expect(controller.getState()).toEqual({ imeOpen: false, keyboardHeight: 0 });

    expect(updates).toEqual([
      { imeOpen: true, keyboardHeight: 300 },
      { imeOpen: true, keyboardHeight: 280 },
      { imeOpen: false, keyboardHeight: 0 },
    ]);

    unsubscribe();
    controller.dispose();
    expect(viewport.listenerCount("resize")).toBe(0);
    expect(viewport.listenerCount("scroll")).toBe(0);
  });

  it("tracks Capacitor Keyboard plugin events and cleans up handles on dispose", async () => {
    const viewport = createFakeViewport(800);
    const fakeWindow: ImeViewportWindow = {
      innerHeight: 800,
      visualViewport: viewport,
    };
    const keyboard = createFakeKeyboardPlugin();

    const controller = new ImeController({
      targetWindow: fakeWindow,
      keyboardPlugin: keyboard.plugin,
    });
    controller.start();
    await Promise.resolve();

    keyboard.emitShow(312.6);
    expect(controller.getState()).toEqual({ imeOpen: true, keyboardHeight: 313 });

    // Viewport staying full height does not override native keyboard state.
    viewport.emit("resize");
    expect(controller.getState()).toEqual({ imeOpen: true, keyboardHeight: 313 });

    keyboard.emitHide();
    expect(controller.getState()).toEqual({ imeOpen: false, keyboardHeight: 0 });

    controller.dispose();
    expect(keyboard.removeSpy).toHaveBeenCalledTimes(4);
  });

  it("removes Capacitor listener handles that resolve after dispose()", async () => {
    let resolveHandle: ((handle: { remove(): Promise<void> }) => void) | undefined;
    const removeSpy = vi.fn(() => Promise.resolve());
    const plugin: CapacitorKeyboardPlugin = {
      addListener: () =>
        new Promise((resolve) => {
          resolveHandle = resolve;
        }),
    };

    const controller = new ImeController({ keyboardPlugin: plugin });
    controller.start();
    controller.dispose();

    resolveHandle?.({ remove: removeSpy });
    await Promise.resolve();
    await Promise.resolve();

    expect(removeSpy).toHaveBeenCalled();
  });
});
