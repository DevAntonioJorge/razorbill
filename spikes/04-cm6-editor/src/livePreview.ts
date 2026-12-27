// PROTOTYPE / THROWAWAY — CodeMirror 6 Live Preview inline plugin
// Demonstrates real CM6 Decoration.replace / Decoration.mark / WidgetType
// mechanics so cursor movement, selection, and IME behavior can be felt directly.

import { syntaxTree } from "@codemirror/language";
import { RangeSetBuilder } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";

const WIKILINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g;
const TAG_RE = /(?:^|[\s,(])(#[a-zA-Z][\w/-]*)/g;

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean, readonly pos: number) {
    super();
  }

  eq(other: CheckboxWidget): boolean {
    return other.checked === this.checked && other.pos === this.pos;
  }

  toDOM(view: EditorView): HTMLElement {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = this.checked;
    input.className = "cm-live-checkbox";
    input.setAttribute("aria-label", this.checked ? "Marcar como pendente" : "Marcar como concluído");
    input.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const next = this.checked ? "[ ]" : "[x]";
      view.dispatch({
        changes: { from: this.pos, to: this.pos + 3, insert: next },
      });
    });
    return input;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class WikilinkWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly label: string,
    readonly exists: boolean,
    readonly onNavigate: (target: string) => void,
  ) {
    super();
  }

  eq(other: WikilinkWidget): boolean {
    return (
      other.target === this.target &&
      other.label === this.label &&
      other.exists === this.exists
    );
  }

  toDOM(): HTMLElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = this.exists ? "cm-wikilink" : "cm-wikilink is-missing";
    btn.textContent = this.label;
    btn.title = this.exists ? `Abrir [[${this.target}]]` : `Nota não encontrada: ${this.target}`;
    btn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onNavigate(this.target);
    });
    return btn;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function cursorOverlaps(view: EditorView, from: number, to: number): boolean {
  for (const range of view.state.selection.ranges) {
    if (range.from <= to && range.to >= from) return true;
  }
  return false;
}

function cursorOnLine(view: EditorView, lineFrom: number, lineTo: number): boolean {
  for (const range of view.state.selection.ranges) {
    if (range.from <= lineTo && range.to >= lineFrom) return true;
  }
  return false;
}

interface PendingDeco {
  from: number;
  to: number;
  deco: Decoration;
}

export function createLivePreviewExtension(opts: {
  hasNote: (target: string) => boolean;
  onNavigate: (target: string) => void;
}) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = this.build(view);
      }

      update(update: ViewUpdate) {
        if (update.docChanged || update.selectionSet || update.viewportChanged) {
          this.decorations = this.build(update.view);
        }
      }

      build(view: EditorView): DecorationSet {
        const decos: PendingDeco[] = [];
        const codeRanges: Array<[number, number]> = [];
        const doc = view.state.doc;

        for (const { from, to } of view.visibleRanges) {
          syntaxTree(view.state).iterate({
            from,
            to,
            enter(node) {
              const name = node.name;

              if (name === "FencedCode" || name === "CodeBlock") {
                codeRanges.push([node.from, node.to]);
                decos.push({
                  from: node.from,
                  to: node.to,
                  deco: Decoration.mark({ class: "cm-live-codeblock" }),
                });
                return false;
              }

              if (name === "InlineCode") {
                codeRanges.push([node.from, node.to]);
                const active = cursorOverlaps(view, node.from, node.to);
                decos.push({
                  from: node.from,
                  to: node.to,
                  deco: Decoration.mark({ class: "cm-live-inline-code" }),
                });
                if (!active && node.to - node.from >= 2) {
                  decos.push({ from: node.from, to: node.from + 1, deco: Decoration.replace({}) });
                  decos.push({ from: node.to - 1, to: node.to, deco: Decoration.replace({}) });
                }
                return false;
              }

              if (name.startsWith("ATXHeading")) {
                const level = Number(name.slice(-1)) || 1;
                const line = doc.lineAt(node.from);
                decos.push({
                  from: line.from,
                  to: line.from,
                  deco: Decoration.line({ class: `cm-live-h${level}` }),
                });
                const mark = node.node.getChild("HeaderMark");
                if (mark && !cursorOnLine(view, line.from, line.to)) {
                  const hideEnd = Math.min(line.to, mark.to + (doc.sliceString(mark.to, mark.to + 1) === " " ? 1 : 0));
                  decos.push({ from: mark.from, to: hideEnd, deco: Decoration.replace({}) });
                }
                return;
              }

              if (name === "Blockquote") {
                const startLine = doc.lineAt(node.from).number;
                const endLine = doc.lineAt(node.to).number;
                for (let ln = startLine; ln <= endLine; ln++) {
                  const line = doc.line(ln);
                  decos.push({
                    from: line.from,
                    to: line.from,
                    deco: Decoration.line({ class: "cm-live-quote" }),
                  });
                }
                return;
              }

              if (name === "QuoteMark") {
                const line = doc.lineAt(node.from);
                if (!cursorOnLine(view, line.from, line.to)) {
                  const hideEnd = Math.min(line.to, node.to + (doc.sliceString(node.to, node.to + 1) === " " ? 1 : 0));
                  decos.push({ from: node.from, to: hideEnd, deco: Decoration.replace({}) });
                }
                return;
              }

              if (name === "StrongEmphasis") {
                decos.push({
                  from: node.from,
                  to: node.to,
                  deco: Decoration.mark({ class: "cm-live-strong" }),
                });
                if (!cursorOverlaps(view, node.from, node.to)) {
                  for (const m of node.node.getChildren("EmphasisMark")) {
                    decos.push({ from: m.from, to: m.to, deco: Decoration.replace({}) });
                  }
                }
                return;
              }

              if (name === "Emphasis") {
                decos.push({
                  from: node.from,
                  to: node.to,
                  deco: Decoration.mark({ class: "cm-live-em" }),
                });
                if (!cursorOverlaps(view, node.from, node.to)) {
                  for (const m of node.node.getChildren("EmphasisMark")) {
                    decos.push({ from: m.from, to: m.to, deco: Decoration.replace({}) });
                  }
                }
                return;
              }

              if (name === "Strikethrough") {
                decos.push({
                  from: node.from,
                  to: node.to,
                  deco: Decoration.mark({ class: "cm-live-strike" }),
                });
                if (!cursorOverlaps(view, node.from, node.to)) {
                  for (const m of node.node.getChildren("StrikethroughMark")) {
                    decos.push({ from: m.from, to: m.to, deco: Decoration.replace({}) });
                  }
                }
                return;
              }

              if (name === "TaskMarker") {
                const raw = doc.sliceString(node.from, node.to);
                const checked = /^\[[xX]\]$/.test(raw);
                decos.push({
                  from: node.from,
                  to: node.to,
                  deco: Decoration.replace({
                    widget: new CheckboxWidget(checked, node.from),
                  }),
                });
                return;
              }
            },
          });

          // Scan visible text for [[Wikilinks]] and #tags outside code spans/blocks
          const isInCode = (pos: number) =>
            codeRanges.some(([cf, ct]) => pos >= cf && pos <= ct);

          const text = doc.sliceString(from, to);

          WIKILINK_RE.lastIndex = 0;
          let m: RegExpExecArray | null;
          while ((m = WIKILINK_RE.exec(text)) !== null) {
            const absFrom = from + m.index;
            const absTo = absFrom + m[0].length;
            if (isInCode(absFrom)) continue;
            if (cursorOverlaps(view, absFrom, absTo)) {
              decos.push({
                from: absFrom,
                to: absTo,
                deco: Decoration.mark({ class: "cm-wikilink-raw" }),
              });
            } else {
              const target = m[1].trim();
              const label = (m[2] ?? target).trim();
              decos.push({
                from: absFrom,
                to: absTo,
                deco: Decoration.replace({
                  widget: new WikilinkWidget(target, label, opts.hasNote(target), opts.onNavigate),
                }),
              });
            }
          }

          TAG_RE.lastIndex = 0;
          while ((m = TAG_RE.exec(text)) !== null) {
            const tag = m[1];
            const leadOffset = m[0].length - tag.length;
            const absFrom = from + m.index + leadOffset;
            const absTo = absFrom + tag.length;
            if (isInCode(absFrom)) continue;
            decos.push({
              from: absFrom,
              to: absTo,
              deco: Decoration.mark({ class: "cm-live-tag" }),
            });
          }
        }

        // RangeSetBuilder requires sorted, non-overlapping point/replace ranges
        decos.sort((a, b) => a.from - b.from || a.deco.startSide - b.deco.startSide || a.to - b.to);

        const builder = new RangeSetBuilder<Decoration>();
        let lastReplaceEnd = -1;
        for (const item of decos) {
          const isLine = item.deco.spec?.class && item.from === item.to;
          const isReplace = item.deco.spec?.widget !== undefined || (item.deco.spec?.inclusive === undefined && item.deco.spec?.class === undefined && !isLine);
          if (isReplace) {
            if (item.from < lastReplaceEnd) continue;
            lastReplaceEnd = item.to;
          }
          builder.add(item.from, item.to, item.deco);
        }
        return builder.finish();
      }
    },
    { decorations: (v) => v.decorations },
  );
}
