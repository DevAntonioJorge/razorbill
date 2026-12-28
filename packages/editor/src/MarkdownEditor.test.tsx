// @vitest-environment happy-dom

import { EditorSelection } from "@codemirror/state";
import { cleanup, render } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { MarkdownEditor, getEditorMode, type MarkdownEditorHandle } from "./index.ts";

afterEach(() => {
  cleanup();
});

describe("MarkdownEditor React wrapper", () => {
  it("mounts, emits initial outline, syncs external value without firing onChange, and toggles mode", () => {
    const onChange = vi.fn();
    const onOutlineChange = vi.fn();
    const editorRef = createRef<MarkdownEditorHandle>();

    const { rerender, unmount } = render(
      <MarkdownEditor
        value={"# First\n\nBody text\n\n## Second"}
        mode="live"
        onChange={onChange}
        onOutlineChange={onOutlineChange}
        editorRef={editorRef}
      />,
    );

    expect(editorRef.current).not.toBeNull();
    expect(onOutlineChange).toHaveBeenCalledTimes(1);
    expect(onOutlineChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ level: 1, text: "First" }),
      expect.objectContaining({ level: 2, text: "Second" }),
    ]);

    const initialView = editorRef.current?.getView();
    expect(initialView).not.toBeNull();
    if (initialView === null || initialView === undefined) return;
    expect(getEditorMode(initialView)).toBe("live");

    // External value update must not loop back into onChange, and must update outline.
    rerender(
      <MarkdownEditor
        value={"# Updated\n\nNew content"}
        mode="source"
        readOnly={true}
        placeholder="Empty"
        onChange={onChange}
        onOutlineChange={onOutlineChange}
        editorRef={editorRef}
      />,
    );

    expect(editorRef.current?.getView()).toBe(initialView);
    expect(getEditorMode(initialView)).toBe("source");
    expect(initialView.contentDOM.getAttribute("contenteditable")).toBe("false");
    expect(initialView.state.doc.toString()).toBe("# Updated\n\nNew content");
    expect(onChange).not.toHaveBeenCalled();
    expect(onOutlineChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ level: 1, text: "Updated" }),
    ]);

    // Switching ref clears the previous ref and populates the new one, and unlocks editing.
    const nextRef = createRef<MarkdownEditorHandle>();
    rerender(
      <MarkdownEditor
        value={"# Updated\n\nNew content"}
        mode="live"
        readOnly={false}
        onChange={onChange}
        onOutlineChange={onOutlineChange}
        editorRef={nextRef}
        resolveWikilink={(target) => target === "Updated"}
      />,
    );
    expect(editorRef.current).toBeNull();
    expect(nextRef.current?.getView()).toBe(initialView);
    expect(initialView.contentDOM.getAttribute("contenteditable")).toBe("true");

    // Imperative handle helpers operate on the mounted view.
    nextRef.current?.insertSnippet("!");
    expect(initialView.state.doc.toString()).toContain("!");
    expect(nextRef.current?.undo()).toBe(true);
    expect(nextRef.current?.redo()).toBe(true);
    nextRef.current?.focus();

    unmount();
    expect(nextRef.current).toBeNull();
  });

  it("wires onModeToggleShortcut through Mod-e and exposes scrollCursorIntoView", () => {
    const initialToggle = vi.fn();
    const updatedToggle = vi.fn();
    const editorRef = createRef<MarkdownEditorHandle>();

    const { rerender, unmount } = render(
      <MarkdownEditor
        value={"Line 1\nLine 2\nLine 3"}
        mode="live"
        onModeToggleShortcut={initialToggle}
        editorRef={editorRef}
      />,
    );

    const view = editorRef.current?.getView();
    expect(view).not.toBeNull();
    if (view === null || view === undefined) return;

    view.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", { key: "e", ctrlKey: true, bubbles: true, cancelable: true }),
    );
    expect(getEditorMode(view)).toBe("source");
    expect(initialToggle).toHaveBeenCalledTimes(1);
    expect(initialToggle).toHaveBeenCalledWith("source");

    rerender(
      <MarkdownEditor
        value={"Line 1\nLine 2\nLine 3"}
        mode="source"
        onModeToggleShortcut={updatedToggle}
        editorRef={editorRef}
      />,
    );

    view.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", { key: "e", ctrlKey: true, bubbles: true, cancelable: true }),
    );
    expect(getEditorMode(view)).toBe("live");
    expect(initialToggle).toHaveBeenCalledTimes(1);
    expect(updatedToggle).toHaveBeenCalledTimes(1);
    expect(updatedToggle).toHaveBeenCalledWith("live");

    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(3).from) });
    const dispatchSpy = vi.spyOn(view, "dispatch");
    editorRef.current?.scrollCursorIntoView();

    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    const spec = dispatchSpy.mock.calls[0]?.[0];
    expect(spec).toBeDefined();
    expect(spec && "effects" in spec ? spec.effects : undefined).toEqual(
      expect.objectContaining({
        value: expect.objectContaining({
          y: "nearest",
          range: expect.objectContaining({ from: view.state.selection.main.head }),
        }),
      }),
    );

    unmount();
  });
});
