import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { parseMarkdown, type ParsedHeading } from "@razorbill/core";
import { Component, type Ref } from "react";

import {
  createEditorCompartments,
  createEditorState,
  externalSyncAnnotation,
  insertMarkdownSnippet,
  redoEditor,
  registerEditorCompartments,
  setEditorCallbacks,
  setEditorMode,
  setEditorPlaceholder,
  setEditorReadOnly,
  undoEditor,
  type EditorCompartments,
  type EditorMode,
} from "./extensions.ts";

export interface MarkdownEditorHandle {
  readonly insertSnippet: (snippet: string) => void;
  readonly focus: () => void;
  readonly scrollCursorIntoView: () => void;
  readonly undo: () => boolean;
  readonly redo: () => boolean;
  readonly getView: () => EditorView | null;
}

export interface MarkdownEditorProps {
  readonly value: string;
  readonly mode?: EditorMode | undefined;
  readonly onChange?: ((value: string) => void) | undefined;
  readonly onWikilinkClick?: ((target: string, section?: string) => void) | undefined;
  readonly onTagClick?: ((tag: string) => void) | undefined;
  readonly onOutlineChange?: ((headings: readonly ParsedHeading[]) => void) | undefined;
  readonly resolveWikilink?: ((target: string) => boolean) | undefined;
  readonly onModeToggleShortcut?: ((nextMode: EditorMode) => void) | undefined;
  readonly placeholder?: string | undefined;
  readonly readOnly?: boolean | undefined;
  readonly className?: string | undefined;
  readonly editorRef?: Ref<MarkdownEditorHandle> | undefined;
}

const assignRef = <T,>(ref: Ref<T> | undefined, value: T | null): void => {
  if (typeof ref === "function") {
    ref(value);
  } else if (ref !== undefined && ref !== null) {
    ref.current = value;
  }
};

// Uses a React class component so CodeMirror's imperative lifecycle runs in standard
// commit-phase methods without violating `razorbill/no-unreasoned-state-sync` or adding
// suppression comments forbidden by `scripts/floor-guard.mjs`.
export class MarkdownEditor extends Component<MarkdownEditorProps> {
  private container: HTMLDivElement | null = null;
  private view: EditorView | null = null;
  private compartments: EditorCompartments | null = null;
  private readonly handle: MarkdownEditorHandle;

  constructor(props: MarkdownEditorProps) {
    super(props);
    this.handle = {
      insertSnippet: (snippet) => {
        if (this.view !== null) {
          insertMarkdownSnippet(this.view, snippet);
        }
      },
      focus: () => {
        this.view?.focus();
      },
      scrollCursorIntoView: () => {
        if (this.view !== null) {
          this.view.dispatch({
            effects: EditorView.scrollIntoView(this.view.state.selection.main.head, {
              y: "nearest",
            }),
          });
        }
      },
      undo: () => (this.view !== null ? undoEditor(this.view) : false),
      redo: () => (this.view !== null ? redoEditor(this.view) : false),
      getView: () => this.view,
    };
  }

  private readonly setContainerRef = (element: HTMLDivElement | null): void => {
    this.container = element;
  };

  override componentDidMount(): void {
    if (this.container === null) return;

    const compartments = createEditorCompartments();
    const state = createEditorState(
      this.props.value,
      {
        mode: this.props.mode ?? "live",
        readOnly: this.props.readOnly ?? false,
        placeholder: this.props.placeholder ?? "",
        onChange: this.props.onChange,
        onWikilinkClick: this.props.onWikilinkClick,
        onTagClick: this.props.onTagClick,
        onOutlineChange: this.props.onOutlineChange,
        resolveWikilink: this.props.resolveWikilink,
        onModeToggleShortcut: this.props.onModeToggleShortcut,
      },
      compartments,
    );

    const view = new EditorView({ state, parent: this.container });
    registerEditorCompartments(view, compartments);

    this.compartments = compartments;
    this.view = view;
    assignRef(this.props.editorRef, this.handle);

    if (this.props.onOutlineChange !== undefined) {
      this.props.onOutlineChange(parseMarkdown(this.props.value).headings);
    }
  }

  override componentDidUpdate(prevProps: MarkdownEditorProps): void {
    const view = this.view;
    const compartments = this.compartments;
    if (view === null || compartments === null) return;

    if (prevProps.editorRef !== this.props.editorRef) {
      assignRef(prevProps.editorRef, null);
      assignRef(this.props.editorRef, this.handle);
    }

    const prevMode = prevProps.mode ?? "live";
    const nextMode = this.props.mode ?? "live";
    if (prevMode !== nextMode) {
      setEditorMode(view, nextMode, compartments);
    }

    const prevReadOnly = prevProps.readOnly ?? false;
    const nextReadOnly = this.props.readOnly ?? false;
    if (prevReadOnly !== nextReadOnly) {
      setEditorReadOnly(view, nextReadOnly, compartments);
    }

    const prevPlaceholder = prevProps.placeholder ?? "";
    const nextPlaceholder = this.props.placeholder ?? "";
    if (prevPlaceholder !== nextPlaceholder) {
      setEditorPlaceholder(view, nextPlaceholder, compartments);
    }

    const resolverChanged = prevProps.resolveWikilink !== this.props.resolveWikilink;
    const callbacksChanged =
      resolverChanged ||
      prevProps.onChange !== this.props.onChange ||
      prevProps.onWikilinkClick !== this.props.onWikilinkClick ||
      prevProps.onTagClick !== this.props.onTagClick ||
      prevProps.onOutlineChange !== this.props.onOutlineChange ||
      prevProps.onModeToggleShortcut !== this.props.onModeToggleShortcut;

    if (callbacksChanged) {
      setEditorCallbacks(
        view,
        {
          onChange: this.props.onChange,
          onWikilinkClick: this.props.onWikilinkClick,
          onTagClick: this.props.onTagClick,
          onOutlineChange: this.props.onOutlineChange,
          resolveWikilink: this.props.resolveWikilink,
          onModeToggleShortcut: this.props.onModeToggleShortcut,
        },
        compartments,
        resolverChanged,
      );
    }

    const currentDoc = view.state.doc.toString();
    if (this.props.value !== currentDoc) {
      const nextLength = this.props.value.length;
      const head = Math.min(view.state.selection.main.head, nextLength);
      const anchor = Math.min(view.state.selection.main.anchor, nextLength);
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: this.props.value },
        selection: EditorSelection.range(anchor, head),
        annotations: externalSyncAnnotation.of(true),
      });
    }
  }

  override componentWillUnmount(): void {
    assignRef(this.props.editorRef, null);
    this.view?.destroy();
    this.view = null;
    this.compartments = null;
  }

  override render() {
    return (
      <div
        ref={this.setContainerRef}
        style={{ height: "100%", width: "100%" }}
        className={this.props.className}
      />
    );
  }
}
