import { HighlightStyle } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

export const razorbillEditorTheme = EditorView.theme({
  "&": {
    height: "100%",
    color: "var(--color-text)",
    backgroundColor: "transparent",
    fontFamily: "var(--font-note)",
    fontSize: "var(--text-note)",
    lineHeight: "var(--leading-note)",
  },
  "&.cm-focused": {
    outline: "none",
  },
  ".cm-scroller": {
    height: "100%",
    fontFamily: "inherit",
    lineHeight: "inherit",
    overflow: "auto",
  },
  ".cm-content": {
    caretColor: "var(--color-text)",
    minHeight: "100%",
    width: "100%",
    maxWidth: "var(--container-note)",
    margin: "0 auto",
    padding: "var(--spacing-6) var(--spacing-6) var(--spacing-12)",
  },
  "&.cm-rb-mode-live .cm-content": {
    fontFamily: "var(--font-note)",
    fontSize: "var(--text-note)",
    lineHeight: "var(--leading-note)",
  },
  "&.cm-rb-mode-source .cm-content": {
    fontFamily: "var(--font-mono)",
    fontSize: "var(--text-mono)",
    lineHeight: "var(--leading-note)",
  },
  ".cm-line": {
    padding: "0 var(--spacing-4)",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--color-text)",
  },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
    backgroundColor: "var(--color-accent-subtle)",
  },
  ".cm-placeholder": {
    color: "var(--color-muted)",
  },
  ".cm-rb-h1": {
    fontSize: "var(--text-h1)",
    fontWeight: "var(--weight-bold)",
    lineHeight: "var(--leading-tight)",
    letterSpacing: "var(--tracking-tight)",
    paddingTop: "var(--spacing-4)",
    paddingBottom: "var(--spacing-2)",
  },
  ".cm-rb-h2": {
    fontSize: "var(--text-h2)",
    fontWeight: "var(--weight-semibold)",
    lineHeight: "var(--leading-tight)",
    letterSpacing: "var(--tracking-tight)",
    paddingTop: "var(--spacing-3)",
    paddingBottom: "var(--spacing-1)",
  },
  ".cm-rb-h3": {
    fontSize: "var(--text-h3)",
    fontWeight: "var(--weight-semibold)",
    lineHeight: "var(--leading-tight)",
    paddingTop: "var(--spacing-2)",
    paddingBottom: "var(--spacing-1)",
  },
  ".cm-rb-h4, .cm-rb-h5, .cm-rb-h6": {
    fontSize: "var(--text-note)",
    fontWeight: "var(--weight-semibold)",
    lineHeight: "var(--leading-ui)",
    paddingTop: "var(--spacing-2)",
  },
  ".cm-rb-h5, .cm-rb-h6": {
    color: "var(--color-text-secondary)",
  },
  ".cm-rb-bold": {
    fontWeight: "var(--weight-bold)",
  },
  ".cm-rb-italic": {
    fontStyle: "italic",
  },
  ".cm-rb-strike": {
    textDecoration: "line-through",
    color: "var(--color-muted)",
  },
  ".cm-rb-inline-code": {
    backgroundColor: "var(--color-code-bg)",
    fontFamily: "var(--font-mono)",
    fontSize: "0.88em",
    borderRadius: "var(--radius-xs)",
    padding: "1px var(--spacing-1)",
  },
  ".cm-rb-codeblock-line": {
    backgroundColor: "var(--color-code-bg)",
    fontFamily: "var(--font-mono)",
    fontSize: "var(--text-mono)",
  },
  ".cm-rb-codeblock-fence": {
    color: "var(--color-muted)",
  },
  ".cm-rb-frontmatter-line": {
    fontFamily: "var(--font-mono)",
    fontSize: "var(--text-sm)",
    color: "var(--color-muted)",
    backgroundColor: "var(--color-surface-alt)",
  },
  ".cm-rb-blockquote": {
    borderLeft: "3px solid var(--color-border-strong)",
    paddingLeft: "var(--spacing-3)",
    color: "var(--color-text-secondary)",
  },
  ".cm-rb-wikilink": {
    cursor: "pointer",
    textDecoration: "none",
  },
  ".cm-rb-wikilink-exists": {
    color: "var(--color-accent)",
    borderBottom: "1px solid currentColor",
  },
  ".cm-rb-wikilink-missing": {
    color: "var(--color-danger)",
    borderBottom: "1px dashed currentColor",
  },
  ".cm-rb-tag": {
    display: "inline-block",
    cursor: "pointer",
    backgroundColor: "var(--color-accent-subtle)",
    color: "var(--color-accent-ink)",
    fontFamily: "var(--font-ui)",
    fontSize: "var(--text-sm)",
    fontWeight: "var(--weight-medium)",
    lineHeight: "var(--leading-ui)",
    padding: "0 var(--spacing-2)",
    borderRadius: "var(--radius-full)",
  },
  ".cm-rb-checkbox": {
    cursor: "pointer",
    verticalAlign: "middle",
    margin: "0 var(--spacing-1) 0 0",
    accentColor: "var(--color-accent)",
  },
  ".cm-rb-syntax-marker": {
    color: "var(--color-muted)",
  },
});

export const razorbillHighlightStyle = HighlightStyle.define([
  { tag: tags.heading, color: "var(--color-text)", fontWeight: "var(--weight-semibold)" },
  { tag: tags.strong, fontWeight: "var(--weight-bold)" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through", color: "var(--color-muted)" },
  { tag: tags.monospace, fontFamily: "var(--font-mono)", color: "var(--color-text-secondary)" },
  { tag: tags.quote, color: "var(--color-text-secondary)" },
  { tag: tags.processingInstruction, color: "var(--color-muted)" },
  { tag: tags.meta, color: "var(--color-muted)" },
  { tag: tags.link, color: "var(--color-accent)" },
  { tag: tags.url, color: "var(--color-muted)" },
  { tag: tags.comment, color: "var(--color-muted)" },
]);
