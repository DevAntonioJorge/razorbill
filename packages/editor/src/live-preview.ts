import { Annotation, RangeSet, type Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { normalizeTag } from "@razorbill/core";

import { editorCallbacksFacet } from "./extensions.ts";

export interface MatchedWikilink {
  readonly raw: string;
  readonly target: string;
  readonly section?: string;
  readonly alias?: string;
  readonly from: number;
  readonly to: number;
}

export interface MatchedTag {
  readonly raw: string;
  readonly tag: string;
  readonly from: number;
  readonly to: number;
}

// Strictly single-line matcher: excludes \r and \n so Decoration.replace never spans lines.
export const WIKILINK_SINGLE_LINE_RE =
  /\[\[([^[\]\r\n|#]+)(?:#([^\]\r\n|]+))?(?:\|([^\]\r\n]+))?\]\]/g;

const INLINE_TAG_RE = /#([\p{L}][\p{L}\p{N}_/-]*)/gu;
const TAG_PRECEDING_ALLOWED_RE = /[\s([{,;:]/;
const FENCE_OPEN_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const HEADING_RE = /^( {0,3})(#{1,6})([ \t]+)(.*)$/;
const BLOCKQUOTE_RE = /^( {0,3}>[ \t]?)/;
const TASK_CHECKBOX_RE = /^([ \t]*[-*+][ \t]+)(\[([ xX])\])/;
const BOLD_RE = /\*\*([^*\n]+?)\*\*/g;
const STRIKE_RE = /~~([^~\n]+?)~~/g;
const ITALIC_RE = /(?<!\*)\*([^*\n]+?)\*(?!\*)/g;

export const wikilinkRefreshAnnotation = Annotation.define<boolean>();

interface Span {
  readonly from: number;
  readonly to: number;
}

const isOverlapping = (from: number, to: number, spans: readonly Span[]): boolean =>
  spans.some((span) => from < span.to && to > span.from);

const findCodeSpansInLine = (lineText: string, lineFrom: number): Span[] => {
  const spans: Span[] = [];
  let index = 0;

  while (index < lineText.length) {
    if (lineText[index] !== "`") {
      index += 1;
      continue;
    }

    let runEnd = index;
    while (runEnd < lineText.length && lineText[runEnd] === "`") {
      runEnd += 1;
    }
    const tickLength = runEnd - index;

    let search = runEnd;
    let closeEnd = -1;
    while (search < lineText.length) {
      if (lineText[search] !== "`") {
        search += 1;
        continue;
      }
      let candidateEnd = search;
      while (candidateEnd < lineText.length && lineText[candidateEnd] === "`") {
        candidateEnd += 1;
      }
      if (candidateEnd - search === tickLength) {
        closeEnd = candidateEnd;
        break;
      }
      search = candidateEnd;
    }

    if (closeEnd === -1) {
      index = runEnd;
      continue;
    }

    spans.push({ from: lineFrom + index, to: lineFrom + closeEnd });
    index = closeEnd;
  }

  return spans;
};

export const matchWikilinksInLine = (lineText: string, lineFrom = 0): MatchedWikilink[] => {
  const matches: MatchedWikilink[] = [];
  const codeSpans = findCodeSpansInLine(lineText, lineFrom);
  WIKILINK_SINGLE_LINE_RE.lastIndex = 0;

  let match = WIKILINK_SINGLE_LINE_RE.exec(lineText);
  while (match !== null) {
    const raw = match[0];
    const from = lineFrom + match.index;
    const to = from + raw.length;
    const target = (match[1] ?? "").trim();
    const section = match[2] !== undefined ? match[2].trim() || undefined : undefined;
    const alias = match[3] !== undefined ? match[3].trim() || undefined : undefined;

    if (target.length > 0 && !isOverlapping(from, to, codeSpans)) {
      matches.push({
        raw,
        target,
        from,
        to,
        ...(section !== undefined ? { section } : {}),
        ...(alias !== undefined ? { alias } : {}),
      });
    }

    match = WIKILINK_SINGLE_LINE_RE.exec(lineText);
  }

  return matches;
};

export const matchTagsInLine = (
  lineText: string,
  lineFrom = 0,
  excludedSpans: readonly Span[] = [],
): MatchedTag[] => {
  const matches: MatchedTag[] = [];
  INLINE_TAG_RE.lastIndex = 0;

  let match = INLINE_TAG_RE.exec(lineText);
  while (match !== null) {
    const raw = match[0];
    const body = match[1];
    const from = lineFrom + match.index;
    const to = from + raw.length;
    const prevChar = match.index > 0 ? lineText[match.index - 1] : undefined;
    const allowedBoundary = prevChar === undefined || TAG_PRECEDING_ALLOWED_RE.test(prevChar);

    if (body !== undefined && allowedBoundary && !isOverlapping(from, to, excludedSpans)) {
      const normalized = normalizeTag(body);
      if (normalized !== null) {
        matches.push({ raw, tag: normalized, from, to });
      }
    }

    match = INLINE_TAG_RE.exec(lineText);
  }

  return matches;
};

class CheckboxWidget extends WidgetType {
  readonly checked: boolean;

  constructor(checked: boolean) {
    super();
    this.checked = checked;
  }

  override eq(other: CheckboxWidget): boolean {
    return other.checked === this.checked;
  }

  override toDOM(view: EditorView): HTMLElement {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = this.checked;
    input.className = "cm-rb-checkbox";
    input.setAttribute("aria-label", this.checked ? "Completed task" : "Incomplete task");

    const toggle = (event: Event): void => {
      event.preventDefault();
      event.stopPropagation();
      const pos = view.posAtDOM(input);
      const current = view.state.sliceDoc(pos, pos + 3);
      if (current === "[ ]" || current === "[x]" || current === "[X]") {
        const next = current === "[ ]" ? "[x]" : "[ ]";
        view.dispatch({
          changes: { from: pos, to: pos + 3, insert: next },
          userEvent: "input.checkbox",
        });
      }
    };

    const preventFocusJump = (event: Event): void => {
      event.preventDefault();
      event.stopPropagation();
    };

    input.addEventListener("mousedown", preventFocusJump);
    input.addEventListener("click", toggle);
    return input;
  }

  override ignoreEvent(event: Event): boolean {
    return event.type === "mousedown" || event.type === "click";
  }
}

const hiddenDecoration = Decoration.replace({});
const boldDecoration = Decoration.mark({ class: "cm-rb-bold" });
const italicDecoration = Decoration.mark({ class: "cm-rb-italic" });
const strikeDecoration = Decoration.mark({ class: "cm-rb-strike" });
const inlineCodeDecoration = Decoration.mark({ class: "cm-rb-inline-code" });
const blockquoteLineDecoration = Decoration.line({ class: "cm-rb-blockquote" });
const codeblockLineDecoration = Decoration.line({ class: "cm-rb-codeblock-line" });
const codeblockFenceDecoration = Decoration.line({ class: "cm-rb-codeblock-fence" });
const frontmatterLineDecoration = Decoration.line({ class: "cm-rb-frontmatter-line" });

const headingLineDecorations: Record<number, Decoration> = {
  1: Decoration.line({ class: "cm-rb-h1" }),
  2: Decoration.line({ class: "cm-rb-h2" }),
  3: Decoration.line({ class: "cm-rb-h3" }),
  4: Decoration.line({ class: "cm-rb-h4" }),
  5: Decoration.line({ class: "cm-rb-h5" }),
  6: Decoration.line({ class: "cm-rb-h6" }),
};

const isFenceClose = (line: string, char: string, minLength: number): boolean => {
  const match = /^( {0,3})(`+|~+)[ \t]*$/.exec(line);
  if (!match) return false;
  const run = match[2];
  return run !== undefined && run[0] === char && run.length >= minLength;
};

const computeFrontmatterEndLine = (view: EditorView): number => {
  const { doc } = view.state;
  if (doc.lines < 2) return 0;
  if (!/^---[ \t]*$/.test(doc.line(1).text)) return 0;

  for (let lineNum = 2; lineNum <= doc.lines; lineNum += 1) {
    if (/^(?:---|\.\.\.)[ \t]*$/.test(doc.line(lineNum).text)) {
      return lineNum;
    }
  }
  return 0;
};

const computeActiveLines = (view: EditorView): Set<number> => {
  const active = new Set<number>();
  const { doc } = view.state;
  for (const range of view.state.selection.ranges) {
    const startLine = doc.lineAt(range.from).number;
    const endLine = doc.lineAt(range.to).number;
    for (let lineNum = startLine; lineNum <= endLine; lineNum += 1) {
      active.add(lineNum);
    }
  }
  return active;
};

const tryAddReplace = (
  ranges: Range<Decoration>[],
  replaced: Span[],
  from: number,
  to: number,
  decoration: Decoration = hiddenDecoration,
): boolean => {
  if (to <= from || isOverlapping(from, to, replaced)) return false;
  replaced.push({ from, to });
  ranges.push(decoration.range(from, to));
  return true;
};

const addInlinePattern = (
  pattern: RegExp,
  lineText: string,
  lineFrom: number,
  markerLength: number,
  styleDecoration: Decoration,
  isActive: boolean,
  excludedSpans: readonly Span[],
  replaced: Span[],
  ranges: Range<Decoration>[],
): void => {
  pattern.lastIndex = 0;
  let match = pattern.exec(lineText);
  while (match !== null) {
    const raw = match[0];
    const from = lineFrom + match.index;
    const to = from + raw.length;
    const innerFrom = from + markerLength;
    const innerTo = to - markerLength;

    if (innerTo > innerFrom && !isOverlapping(from, to, excludedSpans)) {
      ranges.push(styleDecoration.range(innerFrom, innerTo));
      if (!isActive) {
        tryAddReplace(ranges, replaced, from, innerFrom);
        tryAddReplace(ranges, replaced, innerTo, to);
      }
    }

    match = pattern.exec(lineText);
  }
};

export const buildLivePreviewDecorations = (view: EditorView): DecorationSet => {
  const ranges: Range<Decoration>[] = [];
  const { doc } = view.state;
  const activeLines = computeActiveLines(view);
  const callbacks = view.state.facet(editorCallbacksFacet);
  const frontmatterEndLine = computeFrontmatterEndLine(view);

  let fenceChar: string | null = null;
  let fenceLength = 0;

  for (let lineNum = 1; lineNum <= doc.lines; lineNum += 1) {
    const line = doc.line(lineNum);
    const text = line.text;
    const isActive = activeLines.has(lineNum);

    if (lineNum <= frontmatterEndLine) {
      ranges.push(frontmatterLineDecoration.range(line.from));
      continue;
    }

    if (fenceChar !== null) {
      ranges.push(codeblockLineDecoration.range(line.from));
      if (isFenceClose(text, fenceChar, fenceLength)) {
        ranges.push(codeblockFenceDecoration.range(line.from));
        fenceChar = null;
        fenceLength = 0;
      }
      continue;
    }

    const fenceOpen = FENCE_OPEN_RE.exec(text);
    if (fenceOpen) {
      const marker = fenceOpen[2] ?? "";
      const info = fenceOpen[3] ?? "";
      if (marker[0] !== "`" || !info.includes("`")) {
        ranges.push(codeblockLineDecoration.range(line.from));
        ranges.push(codeblockFenceDecoration.range(line.from));
        fenceChar = marker[0] ?? null;
        fenceLength = marker.length;
        continue;
      }
    }

    const replaced: Span[] = [];

    const headingMatch = HEADING_RE.exec(text);
    if (headingMatch && headingMatch[2] !== undefined && headingMatch[3] !== undefined) {
      const level = headingMatch[2].length;
      const lineDeco = headingLineDecorations[level];
      if (lineDeco !== undefined) {
        ranges.push(lineDeco.range(line.from));
      }
      if (!isActive) {
        const markerStart = line.from + (headingMatch[1]?.length ?? 0);
        const markerEnd = markerStart + headingMatch[2].length + headingMatch[3].length;
        tryAddReplace(ranges, replaced, markerStart, markerEnd);
      }
    }

    const blockquoteMatch = BLOCKQUOTE_RE.exec(text);
    if (blockquoteMatch && blockquoteMatch[1] !== undefined) {
      ranges.push(blockquoteLineDecoration.range(line.from));
      if (!isActive) {
        tryAddReplace(ranges, replaced, line.from, line.from + blockquoteMatch[1].length);
      }
    }

    const taskMatch = TASK_CHECKBOX_RE.exec(text);
    if (taskMatch && taskMatch[1] !== undefined && taskMatch[2] !== undefined) {
      const checkboxFrom = line.from + taskMatch[1].length;
      const checkboxTo = checkboxFrom + taskMatch[2].length;
      const checked = taskMatch[3] !== " ";
      tryAddReplace(
        ranges,
        replaced,
        checkboxFrom,
        checkboxTo,
        Decoration.replace({ widget: new CheckboxWidget(checked) }),
      );
    }

    const codeSpans = findCodeSpansInLine(text, line.from);
    for (const span of codeSpans) {
      let tickLen = 0;
      while (span.from + tickLen < span.to && text[span.from - line.from + tickLen] === "`") {
        tickLen += 1;
      }
      const innerFrom = span.from + tickLen;
      const innerTo = span.to - tickLen;
      if (innerTo >= innerFrom) {
        ranges.push(inlineCodeDecoration.range(innerFrom, innerTo));
        if (!isActive && tickLen > 0) {
          tryAddReplace(ranges, replaced, span.from, innerFrom);
          tryAddReplace(ranges, replaced, innerTo, span.to);
        }
      }
    }

    const wikilinks = matchWikilinksInLine(text, line.from);
    const wikilinkSpans: Span[] = [];
    for (const link of wikilinks) {
      wikilinkSpans.push({ from: link.from, to: link.to });
      const exists =
        callbacks.resolveWikilink === undefined ? true : callbacks.resolveWikilink(link.target);
      const statusClass = exists ? "cm-rb-wikilink-exists" : "cm-rb-wikilink-missing";
      const attrs: Record<string, string> = {
        "data-wikilink-target": link.target,
      };
      if (link.section !== undefined) {
        attrs["data-wikilink-section"] = link.section;
      }
      ranges.push(
        Decoration.mark({
          class: `cm-rb-wikilink ${statusClass}`,
          attributes: attrs,
        }).range(link.from, link.to),
      );

      if (!isActive) {
        const pipeIndex = link.raw.indexOf("|");
        if (pipeIndex !== -1) {
          tryAddReplace(ranges, replaced, link.from, link.from + pipeIndex + 1);
        } else {
          tryAddReplace(ranges, replaced, link.from, link.from + 2);
        }
        tryAddReplace(ranges, replaced, link.to - 2, link.to);
      }
    }

    const excludedForTags: Span[] = [...codeSpans, ...wikilinkSpans];
    const tags = matchTagsInLine(text, line.from, excludedForTags);
    for (const tagMatch of tags) {
      ranges.push(
        Decoration.mark({
          class: "cm-rb-tag",
          attributes: { "data-tag": tagMatch.tag },
        }).range(tagMatch.from, tagMatch.to),
      );
    }

    const excludedForInline: Span[] = [...codeSpans, ...wikilinkSpans];
    addInlinePattern(
      BOLD_RE,
      text,
      line.from,
      2,
      boldDecoration,
      isActive,
      excludedForInline,
      replaced,
      ranges,
    );
    addInlinePattern(
      STRIKE_RE,
      text,
      line.from,
      2,
      strikeDecoration,
      isActive,
      excludedForInline,
      replaced,
      ranges,
    );
    addInlinePattern(
      ITALIC_RE,
      text,
      line.from,
      1,
      italicDecoration,
      isActive,
      excludedForInline,
      replaced,
      ranges,
    );
  }

  return RangeSet.of(ranges, true);
};

class LivePreviewPluginValue {
  decorations: DecorationSet;
  private wasComposing: boolean;

  constructor(view: EditorView) {
    this.wasComposing = view.composing;
    this.decorations = view.composing ? Decoration.none : buildLivePreviewDecorations(view);
  }

  update(update: ViewUpdate): void {
    // Guard rebuilds during active IME composition (e.g. Android WebView) to prevent cursor jumps.
    if (update.view.composing) {
      this.wasComposing = true;
      if (update.docChanged) {
        this.decorations = this.decorations.map(update.changes);
      }
      return;
    }

    const compositionEnded = this.wasComposing;
    this.wasComposing = false;
    const refreshRequested = update.transactions.some((tr) =>
      tr.annotation(wikilinkRefreshAnnotation),
    );

    if (compositionEnded || refreshRequested || update.docChanged || update.selectionSet) {
      this.decorations = buildLivePreviewDecorations(update.view);
    }
  }
}

export const livePreviewPlugin = ViewPlugin.fromClass(LivePreviewPluginValue, {
  decorations: (value) => value.decorations,
});
