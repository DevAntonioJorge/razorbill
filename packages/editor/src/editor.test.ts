// @vitest-environment happy-dom

import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  WIKILINK_SINGLE_LINE_RE,
  buildLivePreviewDecorations,
  createEditorCompartments,
  createEditorState,
  getEditorMode,
  insertMarkdownSnippet,
  matchTagsInLine,
  matchWikilinksInLine,
  redoEditor,
  registerEditorCompartments,
  setEditorCallbacks,
  setEditorMode,
  setEditorPlaceholder,
  setEditorReadOnly,
  undoEditor,
  type EditorConfigOptions,
} from "./index.ts";

const views: EditorView[] = [];

const mountEditor = (doc: string, options: EditorConfigOptions): EditorView => {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const compartments = createEditorCompartments();
  const state = createEditorState(doc, options, compartments);
  const view = new EditorView({ state, parent });
  registerEditorCompartments(view, compartments);
  views.push(view);
  return view;
};

afterEach(() => {
  while (views.length > 0) {
    const view = views.pop();
    if (view !== undefined) {
      view.dom.parentElement?.remove();
      view.destroy();
    }
  }
});

describe("CodeMirror 6 mode toggle and history", () => {
  it("preserves document content, selection, and undo/redo history across live/source toggles", () => {
    const view = mountEditor("# Title\n\nHello world", { mode: "live" });
    expect(getEditorMode(view)).toBe("live");
    expect(view.contentDOM.getAttribute("data-editor-mode")).toBe("live");

    view.dispatch({
      changes: { from: view.state.doc.length, insert: "!" },
      selection: EditorSelection.range(2, 7),
      userEvent: "input.type",
    });

    expect(view.state.doc.toString()).toBe("# Title\n\nHello world!");
    expect(view.state.selection.main.from).toBe(2);
    expect(view.state.selection.main.to).toBe(7);

    expect(setEditorMode(view, "source")).toBe(true);
    expect(getEditorMode(view)).toBe("source");
    expect(view.contentDOM.getAttribute("data-editor-mode")).toBe("source");
    expect(view.dom.classList.contains("cm-rb-mode-source")).toBe(true);
    expect(view.state.doc.toString()).toBe("# Title\n\nHello world!");
    expect(view.state.selection.main.from).toBe(2);
    expect(view.state.selection.main.to).toBe(7);

    expect(undoEditor(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("# Title\n\nHello world");

    expect(setEditorMode(view, "live")).toBe(true);
    expect(getEditorMode(view)).toBe("live");
    expect(view.dom.classList.contains("cm-rb-mode-live")).toBe(true);

    expect(redoEditor(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("# Title\n\nHello world!");
  });

  it("returns false from reconfigure helpers for unregistered views", () => {
    const parent = document.createElement("div");
    const view = new EditorView({ doc: "plain", parent });
    views.push(view);
    expect(setEditorMode(view, "source")).toBe(false);
    expect(setEditorReadOnly(view, true)).toBe(false);
    expect(setEditorPlaceholder(view, "Type here")).toBe(false);
    expect(setEditorCallbacks(view, {})).toBe(false);
  });

  it("updates readOnly and placeholder compartments dynamically", () => {
    const view = mountEditor("", { mode: "live", placeholder: "Write a note..." });
    expect(view.contentDOM.getAttribute("contenteditable")).toBe("true");

    expect(setEditorReadOnly(view, true)).toBe(true);
    expect(view.contentDOM.getAttribute("contenteditable")).toBe("false");

    expect(setEditorPlaceholder(view, "Updated placeholder")).toBe(true);
    expect(view.dom.querySelector(".cm-placeholder")?.textContent).toBe("Updated placeholder");
  });

  it("scopes live and source content font rules to the root .cm-editor element", () => {
    const view = mountEditor("# Title", { mode: "source" });
    const rules = view.state
      .facet(EditorView.styleModule)
      .map((mod) => mod.getRules())
      .join("\n");

    expect(rules).toMatch(/\.[^\s.]+\.cm-rb-mode-source \.cm-content\s*\{[^}]*--font-mono/);
    expect(rules).toMatch(/\.[^\s.]+\.cm-rb-mode-live \.cm-content\s*\{[^}]*--font-note/);
  });

  it("notifies the latest onModeToggleShortcut callback on Mod-e", () => {
    const firstCallback = vi.fn();
    const secondCallback = vi.fn();
    const view = mountEditor("Hello", {
      mode: "live",
      onModeToggleShortcut: firstCallback,
    });

    const pressModE = (): void => {
      view.contentDOM.dispatchEvent(
        new KeyboardEvent("keydown", { key: "e", ctrlKey: true, bubbles: true, cancelable: true }),
      );
    };

    pressModE();
    expect(getEditorMode(view)).toBe("source");
    expect(firstCallback).toHaveBeenCalledTimes(1);
    expect(firstCallback).toHaveBeenCalledWith("source");

    expect(setEditorCallbacks(view, { onModeToggleShortcut: secondCallback })).toBe(true);
    pressModE();
    expect(getEditorMode(view)).toBe("live");
    expect(firstCallback).toHaveBeenCalledTimes(1);
    expect(secondCallback).toHaveBeenCalledTimes(1);
    expect(secondCallback).toHaveBeenCalledWith("live");
  });
});

describe("insertMarkdownSnippet", () => {
  it("wraps selections and inserts prefixes for mobile shortcut tokens", () => {
    const view = mountEditor("hello\nsecond\nline", { mode: "live" });

    view.dispatch({ selection: EditorSelection.range(0, 5) });
    insertMarkdownSnippet(view, "[[ ]]");
    expect(view.state.doc.line(1).text).toBe("[[hello]]");

    view.dispatch({ selection: EditorSelection.range(2, 7) });
    insertMarkdownSnippet(view, "**");
    expect(view.state.doc.line(1).text).toBe("[[**hello**]]");

    view.dispatch({ selection: EditorSelection.range(4, 9) });
    insertMarkdownSnippet(view, "*");
    expect(view.state.doc.line(1).text).toBe("[[***hello***]]");

    view.dispatch({ selection: EditorSelection.range(5, 10) });
    insertMarkdownSnippet(view, "~~");
    expect(view.state.doc.line(1).text).toBe("[[***~~hello~~***]]");

    view.dispatch({ selection: EditorSelection.range(7, 12) });
    insertMarkdownSnippet(view, "</>");
    expect(view.state.doc.line(1).text).toBe("[[***~~`hello`~~***]]");

    const line2Start = view.state.doc.line(2).from;
    view.dispatch({ selection: EditorSelection.cursor(line2Start) });
    insertMarkdownSnippet(view, "#");
    expect(view.state.doc.line(2).text).toBe("# second");

    const line3Start = view.state.doc.line(3).from;
    view.dispatch({ selection: EditorSelection.cursor(line3Start) });
    insertMarkdownSnippet(view, "- [ ]");
    expect(view.state.doc.line(3).text).toBe("- [ ] line");

    const docEnd = view.state.doc.length;
    view.dispatch({ selection: EditorSelection.cursor(docEnd) });
    insertMarkdownSnippet(view, "\na\nb");
    view.dispatch({ selection: EditorSelection.range(docEnd + 1, docEnd + 4) });
    insertMarkdownSnippet(view, "</>");
    expect(view.state.doc.toString()).toContain("```\na\nb\n```");

    insertMarkdownSnippet(view, "raw");
    expect(view.state.doc.toString()).toContain("raw");
  });
});

describe("Wikilink matching and Live Preview decorations", () => {
  it("parses targets, sections, aliases, and strictly rejects multiline matches", () => {
    const line = "See [[Alpha]], [[Beta|Alias]], [[Folder/Gamma#Intro]], [[Docs/Delta#Sec|D]].";
    const matches = matchWikilinksInLine(line, 10);

    expect(matches).toHaveLength(4);
    expect(matches[0]).toMatchObject({ target: "Alpha", from: 14, to: 23 });
    expect(matches[1]).toMatchObject({ target: "Beta", alias: "Alias" });
    expect(matches[2]).toMatchObject({ target: "Folder/Gamma", section: "Intro" });
    expect(matches[3]).toMatchObject({ target: "Docs/Delta", section: "Sec", alias: "D" });

    WIKILINK_SINGLE_LINE_RE.lastIndex = 0;
    expect(WIKILINK_SINGLE_LINE_RE.exec("[[foo\nbar]]")).toBeNull();
    expect(WIKILINK_SINGLE_LINE_RE.exec("[[foo\r\nbar]]")).toBeNull();
    expect(matchWikilinksInLine("Skip `[[InsideCode]]`")).toHaveLength(0);
    expect(matchWikilinksInLine("[[foo [[bar]]")).toEqual([
      { raw: "[[bar]]", target: "bar", from: 6, to: 13 },
    ]);
  });

  it("does not crash on unclosed multiline wikilinks and styles existing vs missing targets", () => {
    const onWikilinkClick = vi.fn();
    const doc = [
      "Header line",
      "[[Unclosed",
      "continuation]]",
      "Links: [[Exists#Part|Shown]] and [[Missing]]",
    ].join("\n");

    const view = mountEditor(doc, {
      mode: "live",
      resolveWikilink: (target) => target === "Exists",
      onWikilinkClick,
    });

    // Cursor sits on line 1 so line 4 markers are hidden and decorations are built cleanly.
    expect(() => buildLivePreviewDecorations(view)).not.toThrow();

    const existsEl = view.dom.querySelector<HTMLElement>(".cm-rb-wikilink-exists");
    const missingEl = view.dom.querySelector<HTMLElement>(".cm-rb-wikilink-missing");
    expect(existsEl).not.toBeNull();
    expect(missingEl).not.toBeNull();
    expect(existsEl?.dataset["wikilinkTarget"]).toBe("Exists");
    expect(existsEl?.dataset["wikilinkSection"]).toBe("Part");
    expect(missingEl?.dataset["wikilinkTarget"]).toBe("Missing");

    existsEl?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(onWikilinkClick).toHaveBeenCalledWith("Exists", "Part");

    missingEl?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(onWikilinkClick).toHaveBeenCalledWith("Missing", undefined);
  });

  it("hides heading/inline syntax off the active line and reveals it when the cursor moves there", () => {
    const doc = "# Heading\n\nBody with **bold**, *italic*, ~~gone~~, and `code`.\n> Quote";
    const view = mountEditor(doc, { mode: "live" });

    // Place cursor on line 2 (blank line) so lines 1, 3, and 4 are inactive.
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(2).from) });
    expect(view.dom.querySelector(".cm-rb-h1")).not.toBeNull();
    expect(view.dom.querySelector(".cm-rb-bold")).not.toBeNull();
    expect(view.dom.querySelector(".cm-rb-italic")).not.toBeNull();
    expect(view.dom.querySelector(".cm-rb-strike")).not.toBeNull();
    expect(view.dom.querySelector(".cm-rb-inline-code")).not.toBeNull();
    expect(view.dom.querySelector(".cm-rb-blockquote")).not.toBeNull();

    const inactiveH1Text = view.dom.querySelector(".cm-rb-h1")?.textContent;
    expect(inactiveH1Text).toBe("Heading");

    // Move cursor onto line 1 so the `# ` marker is revealed.
    view.dispatch({ selection: EditorSelection.cursor(0) });
    expect(view.dom.querySelector(".cm-rb-h1")?.textContent).toBe("# Heading");
  });
});

describe("Checkboxes, tags, and code-block exclusion", () => {
  it("toggles task checkboxes between [ ] and [x] when clicked", () => {
    const onChange = vi.fn();
    const view = mountEditor("Intro\n- [ ] Ship editor\n- [x] Done task", {
      mode: "live",
      onChange,
    });

    const checkboxes = view.dom.querySelectorAll<HTMLInputElement>("input.cm-rb-checkbox");
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0]?.checked).toBe(false);
    expect(checkboxes[1]?.checked).toBe(true);

    checkboxes[0]?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(view.state.doc.line(2).text).toBe("- [x] Ship editor");
    expect(onChange).toHaveBeenCalled();

    const updatedCheckboxes = view.dom.querySelectorAll<HTMLInputElement>("input.cm-rb-checkbox");
    updatedCheckboxes[1]?.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    expect(view.state.doc.line(3).text).toBe("- [ ] Done task");
  });

  it("renders clickable #tag chips and ignores fenced code blocks and frontmatter", () => {
    const onTagClick = vi.fn();
    const doc = [
      "---",
      "title: Note",
      "---",
      "Top #Project/Alpha and `inline #skip` and [[Page#Section]]",
      "```md",
      "# NotAHeading",
      "[[NotALink]] #NotATag",
      "```",
    ].join("\n");

    const view = mountEditor(doc, { mode: "live", onTagClick });
    const tagEls = view.dom.querySelectorAll<HTMLElement>(".cm-rb-tag");
    expect(tagEls).toHaveLength(1);
    expect(tagEls[0]?.dataset["tag"]).toBe("project/alpha");

    expect(view.dom.querySelector(".cm-rb-h1")).toBeNull();
    const wikilinkEls = view.dom.querySelectorAll<HTMLElement>(".cm-rb-wikilink");
    expect(wikilinkEls).toHaveLength(1);
    expect(wikilinkEls[0]?.dataset["wikilinkTarget"]).toBe("Page");
    expect(view.dom.querySelectorAll(".cm-rb-codeblock-line").length).toBeGreaterThanOrEqual(3);
    expect(view.dom.querySelectorAll(".cm-rb-frontmatter-line").length).toBeGreaterThanOrEqual(3);

    tagEls[0]?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(onTagClick).toHaveBeenCalledWith("project/alpha");

    expect(matchTagsInLine("word#nope #Valid/Tag", 0)).toEqual([
      { raw: "#Valid/Tag", tag: "valid/tag", from: 10, to: 20 },
    ]);
  });
});

describe("IME composition safety", () => {
  it("guards decoration rebuilds while view.composing is true and rebuilds after composition ends", () => {
    const view = mountEditor("Hello world\nSecond #tag", { mode: "live" });
    const beforeHtml = view.contentDOM.innerHTML;

    Object.defineProperty(view, "composing", {
      configurable: true,
      get: () => true,
    });

    expect(() => {
      view.dispatch({
        changes: { from: 0, to: 0, insert: "# " },
      });
    }).not.toThrow();

    // While composing, decorations are mapped rather than rebuilt with heading classes.
    expect(view.dom.querySelector(".cm-rb-h1")).toBeNull();
    expect(beforeHtml.length).toBeGreaterThan(0);

    Object.defineProperty(view, "composing", {
      configurable: true,
      get: () => false,
    });

    // Move cursor to line 2 so line 1 becomes inactive and rebuild runs after composition ends.
    view.dispatch({
      selection: EditorSelection.cursor(view.state.doc.line(2).from),
    });
    expect(view.dom.querySelector(".cm-rb-h1")).not.toBeNull();
  });
});
