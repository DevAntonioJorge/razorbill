// @vitest-environment happy-dom

import { FakeClock, InMemorySyncServer, InMemorySyncTransport } from "@razorbill/core";
import { ok, type NoteId } from "@razorbill/protocol";
import { createVaultStore } from "@razorbill/ui";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { MarkdownEditor, type MarkdownEditorHandle } from "@razorbill/editor";

import {
  CapacitorFileSystemAdapter,
  createMockCapacitorFilesystem,
} from "./capacitor-fs-adapter.ts";
import {
  ImeController,
  type CapacitorKeyboardInfo,
  type CapacitorKeyboardPlugin,
} from "./ime-controller.ts";
import { MobileLifecycleSync } from "./lifecycle-sync.ts";
import { MobileApp, createMobileAppRuntime } from "./MobileApp.tsx";
import { MobileKeyboardBar } from "./MobileKeyboardBar.tsx";
import { SandboxMetaStore } from "./sandbox-meta-store.ts";

afterEach(() => {
  cleanup();
});

const hasFocusMethod = (value: unknown): value is { focus: () => void } =>
  typeof value === "object" &&
  value !== null &&
  "focus" in value &&
  typeof value.focus === "function";

// happy-dom dispatches `selectionchange` synchronously during Selection.collapse(),
// causing CodeMirror's DOMObserver to re-enter EditorView.update once focused.
const spyOnEditorViewFocus = () => {
  const probeRef = createRef<MarkdownEditorHandle>();
  const probe = render(<MarkdownEditor value="" editorRef={probeRef} />);
  const probeView = probeRef.current?.getView() ?? null;
  const proto: unknown = probeView !== null ? Object.getPrototypeOf(probeView) : null;
  const focusSpy = hasFocusMethod(proto)
    ? vi.spyOn(proto, "focus").mockImplementation(() => undefined)
    : null;
  probe.unmount();
  return focusSpy;
};

const createFakeKeyboardPlugin = () => {
  const showListeners = new Set<(info: CapacitorKeyboardInfo) => void>();
  const hideListeners = new Set<() => void>();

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
            return Promise.resolve();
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
          return Promise.resolve();
        },
      });
    },
  };

  return {
    plugin,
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

describe("MobileKeyboardBar", () => {
  it("inserts Markdown snippets, invokes undo, and toggles Live/Source on the active editor handle", () => {
    const editorRef = createRef<MarkdownEditorHandle>();
    const onToggleMode = vi.fn();

    render(
      <>
        <MarkdownEditor value="Hello" mode="live" editorRef={editorRef} />
        <MobileKeyboardBar
          mode="live"
          keyboardHeight={296}
          editorHandle={null}
          onToggleMode={onToggleMode}
        />
      </>,
    );

    expect(editorRef.current).not.toBeNull();
    cleanup();

    let mode: "live" | "source" = "live";
    const toggleSpy = vi.fn(() => {
      mode = mode === "live" ? "source" : "live";
    });
    const ref = createRef<MarkdownEditorHandle>();

    const { rerender } = render(
      <>
        <MarkdownEditor value="" mode={mode} editorRef={ref} />
        <MobileKeyboardBar
          mode={mode}
          keyboardHeight={296}
          editorHandle={null}
          onToggleMode={toggleSpy}
        />
      </>,
    );

    // Re-render passing the mounted CodeMirror handle.
    rerender(
      <>
        <MarkdownEditor value="" mode={mode} editorRef={ref} />
        <MobileKeyboardBar
          mode={mode}
          keyboardHeight={296}
          editorHandle={ref.current}
          onToggleMode={toggleSpy}
        />
      </>,
    );

    const view = ref.current?.getView();
    expect(view).not.toBeNull();
    // happy-dom dispatches `selectionchange` synchronously during Selection.collapse(),
    // causing CodeMirror's DOMObserver to re-enter EditorView.update once focused.
    const focusSpy = view ? vi.spyOn(view, "focus").mockImplementation(() => undefined) : null;

    const toolbar = screen.getByRole("toolbar", { name: "Markdown shortcuts" });
    expect(toolbar.style.bottom).toBe("296px");

    const wikilinkBtn = screen.getByRole("button", { name: "Insert Wikilink" });
    // Prevent stealing focus / closing IME keyboard.
    const mouseDownEvent = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    wikilinkBtn.dispatchEvent(mouseDownEvent);
    expect(mouseDownEvent.defaultPrevented).toBe(true);

    fireEvent.click(wikilinkBtn);
    expect(ref.current?.getView()?.state.doc.toString()).toBe("[[]]");
    expect(focusSpy).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(ref.current?.getView()?.state.doc.toString()).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "Insert heading" }));
    expect(ref.current?.getView()?.state.doc.toString()).toBe("# ");

    fireEvent.click(screen.getByRole("button", { name: "Toggle bold" }));
    expect(ref.current?.getView()?.state.doc.toString()).toBe("# ****");

    fireEvent.click(screen.getByRole("button", { name: "Insert checklist item" }));
    expect(ref.current?.getView()?.state.doc.toString()).toBe("- [ ] # ****");

    fireEvent.click(screen.getByRole("button", { name: "Insert inline code" }));
    expect(ref.current?.getView()?.state.doc.toString()).toBe("- [ ] # **``**");

    fireEvent.click(screen.getByRole("button", { name: "Switch to Source mode" }));
    expect(toggleSpy).toHaveBeenCalledTimes(1);

    rerender(
      <>
        <MarkdownEditor value="" mode="source" editorRef={ref} />
        <MobileKeyboardBar
          mode="source"
          keyboardHeight={296}
          editorHandle={ref.current}
          onToggleMode={toggleSpy}
        />
      </>,
    );
    expect(screen.getByRole("button", { name: "Switch to Live mode" })).toBeDefined();

    // Hidden when visible is false.
    rerender(
      <MobileKeyboardBar
        mode="source"
        keyboardHeight={296}
        visible={false}
        onToggleMode={toggleSpy}
      />,
    );
    expect(screen.queryByRole("toolbar", { name: "Markdown shortcuts" })).toBeNull();
  });

  it("supports fallback MarkdownEditorHandle methods when getView() returns null", () => {
    const insertSnippet = vi.fn();
    const undo = vi.fn(() => true);
    const focus = vi.fn();
    const handle: MarkdownEditorHandle = {
      insertSnippet,
      undo,
      redo: vi.fn(() => false),
      focus,
      scrollCursorIntoView: vi.fn(),
      getView: () => null,
    };

    render(
      <MobileKeyboardBar
        mode="live"
        keyboardHeight={240}
        editorHandle={handle}
        onToggleMode={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Insert Wikilink" }));
    expect(insertSnippet).toHaveBeenCalledWith("[[ ]]");
    expect(focus).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledTimes(2);
  });
});

describe("MobileApp", () => {
  it("renders mobile onboarding without a folder picker (sandbox is automatic)", async () => {
    const mockFs = createMockCapacitorFilesystem();
    const server = new InMemorySyncServer({ clock: new FakeClock(1000) });
    const runtime = createMobileAppRuntime({
      filesystem: mockFs,
      clock: new FakeClock(1000),
      createTransport: () => new InMemorySyncTransport({ server }),
    });

    await runtime.store.getState().loadVault();

    render(
      <MobileApp
        store={runtime.store}
        imeController={runtime.imeController}
        lifecycleSync={runtime.lifecycleSync}
        onConfigureConnection={runtime.configureConnection}
      />,
    );

    expect(screen.getByText("Device Setup · Private Sandbox")).toBeDefined();
    expect(screen.queryByLabelText("Local Vault folder")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Use Device Token" }));
    fireEvent.change(screen.getByLabelText("Server URL"), {
      target: { value: "https://sync.example.com" },
    });
    fireEvent.change(screen.getByLabelText("Device Token"), {
      target: { value: "rzb_test_token" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Test & Connect" }));

    await waitFor(() => {
      expect(screen.getByRole("navigation", { name: "Mobile navigation" })).toBeDefined();
    });

    runtime.dispose();
  });

  it("hides MobileIsland and shows MobileKeyboardBar when IME opens, and toggles Source/Live", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
    const mockFs = createMockCapacitorFilesystem({ clock });
    const fs = new CapacitorFileSystemAdapter(mockFs);
    const meta = new SandboxMetaStore(mockFs);
    let seq = 0;

    const store = createVaultStore({
      fs,
      meta,
      clock,
      generateNoteId: (): NoteId => {
        seq += 1;
        return `note-${String(seq)}`;
      },
    });

    await fs.write("Daily.md", "# Daily\n\n");
    await store.getState().configureSync({
      serverUrl: "https://sync.example.com",
      deviceId: "pixel-8",
    });
    await store.getState().loadVault();
    await store.getState().openNote("note-1");

    const focusSpy = spyOnEditorViewFocus();

    const keyboard = createFakeKeyboardPlugin();
    const imeController = new ImeController({ keyboardPlugin: keyboard.plugin });

    render(
      <MobileApp
        store={store}
        imeController={imeController}
        keyboardPlugin={keyboard.plugin}
        needsOnboarding={false}
        onConfigureConnection={vi
          .fn()
          .mockResolvedValue(ok({ ok: true, runtime: "bun", journalMode: "wal" }))}
      />,
    );

    // IME closed -> MobileIsland visible, MobileKeyboardBar hidden.
    expect(screen.getByRole("navigation", { name: "Mobile navigation" })).toBeDefined();
    expect(screen.queryByRole("toolbar", { name: "Markdown shortcuts" })).toBeNull();

    // Open virtual keyboard via Capacitor Keyboard plugin event.
    await act(async () => {
      await Promise.resolve();
      keyboard.emitShow(300);
    });

    // IME open -> MobileIsland hidden, MobileKeyboardBar anchored at 300px.
    expect(screen.queryByRole("navigation", { name: "Mobile navigation" })).toBeNull();
    const toolbar = screen.getByRole("toolbar", { name: "Markdown shortcuts" });
    expect(toolbar.style.bottom).toBe("300px");

    // Live CodeMirror 6 insert & Undo via wired editorRef (no external editorHandle prop).
    fireEvent.click(screen.getByRole("button", { name: "Insert Wikilink" }));
    await waitFor(() => {
      expect(store.getState().activeNoteContent).toBe("[[]]# Daily\n\n");
    });
    expect(focusSpy).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => {
      expect(store.getState().activeNoteContent).toBe("# Daily\n\n");
    });

    // Mode toggle switches editorMode between live and source.
    fireEvent.click(screen.getByRole("button", { name: "Switch to Source mode" }));
    await waitFor(() => {
      expect(store.getState().editorMode).toBe("source");
      expect(screen.getByRole("button", { name: "Switch to Live mode" })).toBeDefined();
    });

    // Close virtual keyboard -> MobileIsland reappears, MobileKeyboardBar hides.
    await act(async () => {
      keyboard.emitHide();
    });
    expect(screen.getByRole("navigation", { name: "Mobile navigation" })).toBeDefined();
    expect(screen.queryByRole("toolbar", { name: "Markdown shortcuts" })).toBeNull();

    focusSpy?.mockRestore();
    imeController.dispose();
  });

  it("scrolls active cursor into view on IME open/height increase and re-subscribes on controller swap", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
    const mockFs = createMockCapacitorFilesystem({ clock });
    const fs = new CapacitorFileSystemAdapter(mockFs);
    const meta = new SandboxMetaStore(mockFs);
    const store = createVaultStore({
      fs,
      meta,
      clock,
      generateNoteId: (): NoteId => "cursor-1",
    });
    await fs.write("Cursor.md", "hello cursor");
    await store.getState().configureSync({ serverUrl: "https://sync.example.com", deviceId: "p8" });
    await store.getState().loadVault();
    await store.getState().openNote("cursor-1");

    const scrollCursorIntoView = vi.fn();
    const editorHandle: MarkdownEditorHandle = {
      insertSnippet: vi.fn(),
      focus: vi.fn(),
      scrollCursorIntoView,
      undo: vi.fn(() => true),
      redo: vi.fn(() => false),
      getView: () => null,
    };

    const kb1 = createFakeKeyboardPlugin();
    const ime1 = new ImeController({ keyboardPlugin: kb1.plugin });
    const kb2 = createFakeKeyboardPlugin();
    const ime2 = new ImeController({ keyboardPlugin: kb2.plugin });
    const lifecycle1 = new MobileLifecycleSync({ onSync: () => Promise.resolve() });
    const lifecycle2 = new MobileLifecycleSync({ onSync: () => Promise.resolve() });
    const start1 = vi.spyOn(lifecycle1, "start");
    const start2 = vi.spyOn(lifecycle2, "start");
    const dispose1 = vi.spyOn(lifecycle1, "dispose");

    const { rerender } = render(
      <MobileApp
        store={store}
        imeController={ime1}
        lifecycleSync={lifecycle1}
        editorHandle={editorHandle}
        needsOnboarding={false}
      />,
    );
    expect(start1).toHaveBeenCalledTimes(1);

    expect(scrollCursorIntoView).not.toHaveBeenCalled();

    await act(async () => {
      await Promise.resolve();
      kb1.emitShow(280);
    });
    expect(scrollCursorIntoView).toHaveBeenCalledTimes(1);

    await act(async () => {
      kb1.emitShow(340);
    });
    expect(scrollCursorIntoView).toHaveBeenCalledTimes(2);

    // Decreasing keyboard height or hiding does not re-trigger scroll.
    await act(async () => {
      kb1.emitShow(300);
      kb1.emitHide();
    });
    expect(scrollCursorIntoView).toHaveBeenCalledTimes(2);

    // Swap imeController & lifecycleSync props: old instances detach without disposing caller-owned refs.
    rerender(
      <MobileApp
        store={store}
        imeController={ime2}
        lifecycleSync={lifecycle2}
        editorHandle={editorHandle}
        needsOnboarding={false}
      />,
    );
    expect(dispose1).not.toHaveBeenCalled();
    expect(start2).toHaveBeenCalledTimes(1);

    await act(async () => {
      await Promise.resolve();
      kb1.emitShow(320);
    });
    expect(screen.queryByRole("toolbar", { name: "Markdown shortcuts" })).toBeNull();
    expect(scrollCursorIntoView).toHaveBeenCalledTimes(2);

    await act(async () => {
      kb2.emitShow(290);
    });
    expect(screen.getByRole("toolbar", { name: "Markdown shortcuts" }).style.bottom).toBe("290px");
    expect(scrollCursorIntoView).toHaveBeenCalledTimes(3);

    ime1.dispose();
    ime2.dispose();
    lifecycle1.dispose();
    lifecycle2.dispose();
  });

  it("mounts and disposes its own controllers when not injected", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
    const mockFs = createMockCapacitorFilesystem({ clock });
    const fs = new CapacitorFileSystemAdapter(mockFs);
    const meta = new SandboxMetaStore(mockFs);
    const store = createVaultStore({ fs, meta, clock });
    await store.getState().loadVault();

    const { unmount } = render(<MobileApp store={store} needsOnboarding={false} />);
    expect(screen.getByRole("navigation", { name: "Mobile navigation" })).toBeDefined();
    unmount();
  });

  it("handles fallback snippets, runtime sync errors, and failed connection checks", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
    const mockFs = createMockCapacitorFilesystem({ clock });
    const server = new InMemorySyncServer({ clock });
    const runtime = createMobileAppRuntime({
      filesystem: mockFs,
      clock,
      createTransport: () => {
        const inner = new InMemorySyncTransport({ server });
        return {
          health: () =>
            Promise.resolve({
              ok: false,
              error: { _tag: "NetworkError", message: "unreachable" },
            }),
          putNote: (noteId, request, signal) => inner.putNote(noteId, request, signal),
          deleteNote: (noteId, baseRev, signal) => inner.deleteNote(noteId, baseRev, signal),
          getChanges: (since, limit, signal) => inner.getChanges(since, limit, signal),
        };
      },
    });

    const failedConfig = await runtime.configureConnection({
      serverUrl: "https://offline.example.com",
      authMode: "token",
      token: "rzb_token",
      deviceId: "pixel-8",
    });
    expect(failedConfig.ok).toBe(false);

    // Trigger runtime lifecycle sync cleanly.
    await runtime.lifecycleSync.triggerSync();

    // Cover remaining fallback snippet formats when editorHandle is absent.
    let seq = 0;
    const fs = new CapacitorFileSystemAdapter(mockFs);
    const meta = new SandboxMetaStore(mockFs);
    const store = createVaultStore({
      fs,
      meta,
      clock,
      generateNoteId: (): NoteId => {
        seq += 1;
        return `fallback-${String(seq)}`;
      },
    });
    await fs.write("Scratch.md", "hello");
    await store.getState().configureSync({ serverUrl: "https://sync.example.com", deviceId: "p8" });
    await store.getState().loadVault();
    await store.getState().openNote("fallback-1");

    const focusSpy = spyOnEditorViewFocus();

    const keyboard = createFakeKeyboardPlugin();
    const imeController = new ImeController({ keyboardPlugin: keyboard.plugin });
    render(
      <MobileApp
        store={store}
        imeController={imeController}
        keyboardPlugin={keyboard.plugin}
        needsOnboarding={false}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      keyboard.emitShow(280);
    });

    fireEvent.click(screen.getByRole("button", { name: "Insert heading" }));
    await waitFor(() => {
      expect(store.getState().activeNoteContent).toBe("# hello");
    });
    fireEvent.click(screen.getByRole("button", { name: "Toggle bold" }));
    await waitFor(() => {
      expect(store.getState().activeNoteContent).toBe("# ****hello");
    });
    fireEvent.click(screen.getByRole("button", { name: "Insert checklist item" }));
    await waitFor(() => {
      expect(store.getState().activeNoteContent).toBe("- [ ] # ****hello");
    });
    fireEvent.click(screen.getByRole("button", { name: "Insert inline code" }));
    await waitFor(() => {
      expect(store.getState().activeNoteContent).toBe("- [ ] # **``**hello");
    });

    // Built-in handleConfigureConnection fails gracefully when server is unreachable.
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new Error("connection refused"));
    const onboarding = render(<MobileApp store={store} needsOnboarding={true} />);
    const tokenToggles = onboarding.getAllByRole("button", { name: "Use Device Token" });
    const lastToggle = tokenToggles[tokenToggles.length - 1];
    if (lastToggle) {
      fireEvent.click(lastToggle);
    }
    const urls = onboarding.getAllByLabelText("Server URL");
    const tokens = onboarding.getAllByLabelText("Device Token");
    const submits = onboarding.getAllByRole("button", { name: "Test & Connect" });
    const urlInput = urls[urls.length - 1];
    const tokenInput = tokens[tokens.length - 1];
    const submitBtn = submits[submits.length - 1];
    if (urlInput && tokenInput && submitBtn) {
      fireEvent.change(urlInput, { target: { value: "https://down.example.com" } });
      fireEvent.change(tokenInput, { target: { value: "rzb_tok" } });
      fireEvent.click(submitBtn);
      await waitFor(() => {
        expect(screen.getByRole("alert")).toBeDefined();
      });
    }
    fetchSpy.mockRestore();
    focusSpy?.mockRestore();
    runtime.dispose();
    imeController.dispose();
  });

  it("rejects invalid Device Tokens during onboarding via getChanges(0, 1)", async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 28, 12, 0, 0));
    const mockFs = createMockCapacitorFilesystem({ clock });
    const server = new InMemorySyncServer({ clock });
    const getChangesSpy = vi.fn(() =>
      Promise.resolve({
        ok: false as const,
        error: { _tag: "UnauthorizedError" as const, message: "Invalid token" },
      }),
    );

    const runtime = createMobileAppRuntime({
      filesystem: mockFs,
      clock,
      createTransport: () => {
        const inner = new InMemorySyncTransport({ server });
        return {
          health: (signal) => inner.health(signal),
          putNote: (noteId, request, signal) => inner.putNote(noteId, request, signal),
          deleteNote: (noteId, baseRev, signal) => inner.deleteNote(noteId, baseRev, signal),
          getChanges: getChangesSpy,
        };
      },
    });

    const runtimeResult = await runtime.configureConnection({
      serverUrl: "https://sync.example.com",
      authMode: "token",
      token: "rzb_bad_token",
      deviceId: "pixel-8",
    });
    expect(getChangesSpy).toHaveBeenCalledWith(0, 1);
    expect(runtimeResult.ok).toBe(false);
    if (!runtimeResult.ok) {
      expect(runtimeResult.error._tag).toBe("UnauthorizedError");
    }
    expect(runtime.store.getState().deviceState).toBeNull();

    // Built-in MobileApp.handleConfigureConnection also checks /changes after /health.
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, runtime: "bun", journalMode: "wal" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "unauthorized" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        }),
      );

    render(<MobileApp store={runtime.store} needsOnboarding={true} />);
    fireEvent.click(screen.getByRole("button", { name: "Use Device Token" }));
    fireEvent.change(screen.getByLabelText("Server URL"), {
      target: { value: "https://sync.example.com" },
    });
    fireEvent.change(screen.getByLabelText("Device Token"), {
      target: { value: "rzb_bad_token" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Test & Connect" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeDefined();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(runtime.store.getState().deviceState).toBeNull();

    fetchSpy.mockRestore();
    runtime.dispose();
  });
});
