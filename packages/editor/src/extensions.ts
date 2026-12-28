import { defaultKeymap, history, historyKeymap, redo, undo } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { syntaxHighlighting } from "@codemirror/language";
import {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  Facet,
  type Extension,
} from "@codemirror/state";
import { EditorView, keymap, placeholder as placeholderExtension } from "@codemirror/view";
import { parseMarkdown, type ParsedHeading } from "@razorbill/core";

import { livePreviewPlugin, wikilinkRefreshAnnotation } from "./live-preview.ts";
import { razorbillEditorTheme, razorbillHighlightStyle } from "./theme.ts";

export type EditorMode = "live" | "source";

export interface EditorCallbacks {
  readonly onChange?: ((value: string) => void) | undefined;
  readonly onWikilinkClick?: ((target: string, section?: string) => void) | undefined;
  readonly onTagClick?: ((tag: string) => void) | undefined;
  readonly onOutlineChange?: ((headings: readonly ParsedHeading[]) => void) | undefined;
  readonly resolveWikilink?: ((target: string) => boolean) | undefined;
  readonly onModeToggleShortcut?: ((nextMode: EditorMode) => void) | undefined;
}

export interface EditorConfigOptions extends EditorCallbacks {
  readonly mode: EditorMode;
  readonly readOnly?: boolean | undefined;
  readonly placeholder?: string | undefined;
}

export interface EditorCompartments {
  readonly mode: Compartment;
  readonly readOnly: Compartment;
  readonly placeholder: Compartment;
  readonly callbacks: Compartment;
}

export const externalSyncAnnotation = Annotation.define<boolean>();

export const editorModeFacet = Facet.define<EditorMode, EditorMode>({
  combine: (values) => values[values.length - 1] ?? "live",
});

export const editorCallbacksFacet = Facet.define<EditorCallbacks, EditorCallbacks>({
  combine: (values) => values[values.length - 1] ?? {},
});

const compartmentsByView = new WeakMap<EditorView, EditorCompartments>();

export const createEditorCompartments = (): EditorCompartments => ({
  mode: new Compartment(),
  readOnly: new Compartment(),
  placeholder: new Compartment(),
  callbacks: new Compartment(),
});

export const registerEditorCompartments = (
  view: EditorView,
  compartments: EditorCompartments,
): void => {
  compartmentsByView.set(view, compartments);
};

const getCompartments = (view: EditorView): EditorCompartments | undefined =>
  compartmentsByView.get(view);

const buildModeExtension = (mode: EditorMode): Extension => [
  editorModeFacet.of(mode),
  EditorView.contentAttributes.of({ "data-editor-mode": mode }),
  EditorView.editorAttributes.of({
    class: mode === "live" ? "cm-rb-mode-live" : "cm-rb-mode-source",
  }),
  mode === "live" ? livePreviewPlugin : [],
];

const buildReadOnlyExtension = (readOnly: boolean): Extension => [
  EditorState.readOnly.of(readOnly),
  EditorView.editable.of(!readOnly),
];

const buildPlaceholderExtension = (text: string): Extension =>
  text.length > 0 ? placeholderExtension(text) : [];

const headingsEqual = (a: readonly ParsedHeading[], b: readonly ParsedHeading[]): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (
      left === undefined ||
      right === undefined ||
      left.level !== right.level ||
      left.text !== right.text ||
      left.start !== right.start ||
      left.end !== right.end
    ) {
      return false;
    }
  }
  return true;
};

const createChangeListenerExtension = (): Extension => {
  let lastHeadings: readonly ParsedHeading[] | null = null;
  return EditorView.updateListener.of((update) => {
    if (!update.docChanged) return;
    const callbacks = update.state.facet(editorCallbacksFacet);
    const isExternalSync = update.transactions.some((tr) => tr.annotation(externalSyncAnnotation));

    if (!isExternalSync && callbacks.onChange !== undefined) {
      callbacks.onChange(update.state.doc.toString());
    }

    if (callbacks.onOutlineChange !== undefined) {
      const nextHeadings = parseMarkdown(update.state.doc.toString()).headings;
      if (lastHeadings === null || !headingsEqual(lastHeadings, nextHeadings)) {
        lastHeadings = nextHeadings;
        callbacks.onOutlineChange(nextHeadings);
      }
    }
  });
};

export const createEditorExtensions = (
  options: EditorConfigOptions,
  compartments: EditorCompartments = createEditorCompartments(),
): Extension[] => {
  const callbacks: EditorCallbacks = {
    onChange: options.onChange,
    onWikilinkClick: options.onWikilinkClick,
    onTagClick: options.onTagClick,
    onOutlineChange: options.onOutlineChange,
    resolveWikilink: options.resolveWikilink,
    onModeToggleShortcut: options.onModeToggleShortcut,
  };

  const toggleModeKeymap = keymap.of([
    {
      key: "Mod-e",
      run: (view) => {
        const currentMode = view.state.facet(editorModeFacet);
        const nextMode: EditorMode = currentMode === "live" ? "source" : "live";
        setEditorMode(view, nextMode, compartments);
        view.state.facet(editorCallbacksFacet).onModeToggleShortcut?.(nextMode);
        return true;
      },
    },
  ]);

  return [
    history(),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    toggleModeKeymap,
    markdown(),
    syntaxHighlighting(razorbillHighlightStyle),
    razorbillEditorTheme,
    EditorView.lineWrapping,
    compartments.callbacks.of(editorCallbacksFacet.of(callbacks)),
    compartments.mode.of(buildModeExtension(options.mode)),
    compartments.readOnly.of(buildReadOnlyExtension(options.readOnly ?? false)),
    compartments.placeholder.of(buildPlaceholderExtension(options.placeholder ?? "")),
    createChangeListenerExtension(),
    EditorView.domEventHandlers({
      click: (event, view) => {
        const target = event.target;
        if (!(target instanceof Element)) return false;

        const callbacks = view.state.facet(editorCallbacksFacet);

        const wikilinkEl = target.closest("[data-wikilink-target]");
        if (wikilinkEl instanceof HTMLElement && callbacks.onWikilinkClick !== undefined) {
          const linkTarget = wikilinkEl.dataset["wikilinkTarget"];
          const section = wikilinkEl.dataset["wikilinkSection"];
          if (linkTarget !== undefined && linkTarget.length > 0) {
            event.preventDefault();
            callbacks.onWikilinkClick(
              linkTarget,
              section && section.length > 0 ? section : undefined,
            );
            return true;
          }
        }

        const tagEl = target.closest("[data-tag]");
        if (tagEl instanceof HTMLElement && callbacks.onTagClick !== undefined) {
          const tag = tagEl.dataset["tag"];
          if (tag !== undefined && tag.length > 0) {
            event.preventDefault();
            callbacks.onTagClick(tag);
            return true;
          }
        }

        return false;
      },
    }),
  ];
};

export const createEditorState = (
  doc: string,
  options: EditorConfigOptions,
  compartments: EditorCompartments = createEditorCompartments(),
): EditorState =>
  EditorState.create({
    doc,
    extensions: createEditorExtensions(options, compartments),
  });

export const getEditorMode = (view: EditorView): EditorMode => view.state.facet(editorModeFacet);

export const setEditorMode = (
  view: EditorView,
  mode: EditorMode,
  explicitCompartments?: EditorCompartments,
): boolean => {
  const compartments = explicitCompartments ?? getCompartments(view);
  if (compartments === undefined) return false;
  view.dispatch({
    effects: compartments.mode.reconfigure(buildModeExtension(mode)),
  });
  return true;
};

export const setEditorReadOnly = (
  view: EditorView,
  readOnly: boolean,
  explicitCompartments?: EditorCompartments,
): boolean => {
  const compartments = explicitCompartments ?? getCompartments(view);
  if (compartments === undefined) return false;
  view.dispatch({
    effects: compartments.readOnly.reconfigure(buildReadOnlyExtension(readOnly)),
  });
  return true;
};

export const setEditorPlaceholder = (
  view: EditorView,
  text: string,
  explicitCompartments?: EditorCompartments,
): boolean => {
  const compartments = explicitCompartments ?? getCompartments(view);
  if (compartments === undefined) return false;
  view.dispatch({
    effects: compartments.placeholder.reconfigure(buildPlaceholderExtension(text)),
  });
  return true;
};

export const setEditorCallbacks = (
  view: EditorView,
  callbacks: EditorCallbacks,
  explicitCompartments?: EditorCompartments,
  refreshDecorations = false,
): boolean => {
  const compartments = explicitCompartments ?? getCompartments(view);
  if (compartments === undefined) return false;
  view.dispatch({
    effects: compartments.callbacks.reconfigure(editorCallbacksFacet.of(callbacks)),
    ...(refreshDecorations ? { annotations: wikilinkRefreshAnnotation.of(true) } : {}),
  });
  return true;
};

export const undoEditor = (view: EditorView): boolean => undo(view);

export const redoEditor = (view: EditorView): boolean => redo(view);

export const insertMarkdownSnippet = (view: EditorView, snippet: string): void => {
  const { from, to } = view.state.selection.main;
  const selected = view.state.sliceDoc(from, to);

  const wrap = (prefix: string, suffix: string): void => {
    const insert = `${prefix}${selected}${suffix}`;
    const anchor =
      selected.length > 0
        ? from + prefix.length + selected.length + suffix.length
        : from + prefix.length;
    view.dispatch({
      changes: { from, to, insert },
      selection: EditorSelection.cursor(anchor),
      userEvent: "input.snippet",
    });
  };

  const insertLinePrefix = (prefix: string): void => {
    const line = view.state.doc.lineAt(from);
    view.dispatch({
      changes: { from: line.from, to: line.from, insert: prefix },
      selection: EditorSelection.cursor(from + prefix.length),
      userEvent: "input.snippet",
    });
  };

  switch (snippet) {
    case "[[ ]]":
    case "[[]]":
      wrap("[[", "]]");
      return;
    case "**":
    case "****":
      wrap("**", "**");
      return;
    case "*":
      wrap("*", "*");
      return;
    case "~~":
      wrap("~~", "~~");
      return;
    case "</>":
      if (selected.includes("\n")) {
        wrap("```\n", "\n```");
      } else {
        wrap("`", "`");
      }
      return;
    case "#":
      insertLinePrefix("# ");
      return;
    case "- [ ]":
      insertLinePrefix("- [ ] ");
      return;
    default: {
      view.dispatch({
        changes: { from, to, insert: snippet },
        selection: EditorSelection.cursor(from + snippet.length),
        userEvent: "input.snippet",
      });
    }
  }
};
