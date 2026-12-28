import { insertMarkdownSnippet, undoEditor, type MarkdownEditorHandle } from "@razorbill/editor";
import { Button, cn, type EditorViewMode } from "@razorbill/ui";
import type { MouseEvent } from "react";

export interface MarkdownShortcutSpec {
  readonly snippet: string;
  readonly label: string;
  readonly ariaLabel: string;
}

export const MARKDOWN_SHORTCUTS: readonly MarkdownShortcutSpec[] = [
  { snippet: "[[ ]]", label: "[[ ]]", ariaLabel: "Insert Wikilink" },
  { snippet: "#", label: "#", ariaLabel: "Insert heading" },
  { snippet: "**", label: "**", ariaLabel: "Toggle bold" },
  { snippet: "- [ ]", label: "- [ ]", ariaLabel: "Insert checklist item" },
  { snippet: "</>", label: "</>", ariaLabel: "Insert inline code" },
];

export interface MobileKeyboardBarProps {
  readonly mode: EditorViewMode;
  readonly keyboardHeight?: number | undefined;
  readonly visible?: boolean | undefined;
  readonly editorHandle?: MarkdownEditorHandle | null | undefined;
  readonly onInsertSnippet?: ((snippet: string) => void) | undefined;
  readonly onUndo?: (() => void) | undefined;
  readonly onToggleMode: () => void;
  readonly className?: string | undefined;
}

const preventFocusSteal = (event: MouseEvent<HTMLButtonElement>): void => {
  event.preventDefault();
};

export const MobileKeyboardBar = ({
  mode,
  keyboardHeight = 0,
  visible = true,
  editorHandle,
  onInsertSnippet,
  onUndo,
  onToggleMode,
  className,
}: MobileKeyboardBarProps) => {
  if (!visible) {
    return null;
  }

  const safeHeight = Math.max(0, Math.round(keyboardHeight));
  const nextModeLabel = mode === "live" ? "Source" : "Live";

  const handleSnippet = (snippet: string): void => {
    const view = editorHandle?.getView() ?? null;
    if (view !== null) {
      insertMarkdownSnippet(view, snippet);
      if (!view.hasFocus) {
        view.focus();
      }
    } else if (editorHandle !== undefined && editorHandle !== null) {
      editorHandle.insertSnippet(snippet);
      editorHandle.focus();
    }
    onInsertSnippet?.(snippet);
  };

  const handleUndo = (): void => {
    const view = editorHandle?.getView() ?? null;
    if (view !== null) {
      undoEditor(view);
      if (!view.hasFocus) {
        view.focus();
      }
    } else if (editorHandle !== undefined && editorHandle !== null) {
      editorHandle.undo();
      editorHandle.focus();
    }
    onUndo?.();
  };

  return (
    <div
      role="toolbar"
      aria-label="Markdown shortcuts"
      data-keyboard-height={String(safeHeight)}
      style={{ bottom: `${String(safeHeight)}px` }}
      className={cn(
        "fixed inset-x-0 z-40 flex items-center gap-1 overflow-x-auto border-t border-border bg-surface px-1.5 py-1 shadow-sm font-ui",
        className,
      )}
    >
      {MARKDOWN_SHORTCUTS.map((item) => (
        <Button
          key={item.snippet}
          tone="ghost"
          size="md"
          aria-label={item.ariaLabel}
          onMouseDown={preventFocusSteal}
          onClick={() => {
            handleSnippet(item.snippet);
          }}
          className="min-h-11 min-w-11 shrink-0 px-2.5 font-mono text-xs text-text hover:bg-surface-hover"
        >
          {item.label}
        </Button>
      ))}

      <Button
        tone="ghost"
        size="md"
        aria-label="Undo"
        onMouseDown={preventFocusSteal}
        onClick={handleUndo}
        className="min-h-11 min-w-11 shrink-0 px-2.5 text-sm text-text hover:bg-surface-hover"
      >
        ↩
      </Button>

      <div className="ml-auto shrink-0 pl-1">
        <Button
          tone="secondary"
          size="md"
          aria-label={`Switch to ${nextModeLabel} mode`}
          aria-pressed={mode === "source"}
          onMouseDown={preventFocusSteal}
          onClick={onToggleMode}
          className={cn(
            "min-h-11 min-w-11 px-3 text-xs font-medium",
            mode === "source" && "bg-accent-subtle text-accent-ink",
          )}
        >
          {nextModeLabel}
        </Button>
      </div>
    </div>
  );
};
