import { normalizeNoteKey } from "./path.ts";

export interface ParsedWikilink {
  readonly raw: string;
  readonly target: string;
  readonly normalizedKey: string;
  readonly section?: string;
  readonly alias?: string;
  readonly start: number;
  readonly end: number;
}

export interface ParsedHeading {
  readonly level: 1 | 2 | 3 | 4 | 5 | 6;
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

export interface ParsedMarkdown {
  readonly tags: readonly string[];
  readonly wikilinks: readonly ParsedWikilink[];
  readonly headings: readonly ParsedHeading[];
  readonly frontmatterEnd: number;
}

interface TextSpan {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

const FENCE_OPEN_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const HEADING_RE = /^( {0,3})(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;
const WIKILINK_RE = /\[\[([^\][\r\n|]+?)(?:\|([^\]\r\n]+?))?\]\]/g;
const INLINE_TAG_RE = /#([\p{L}][\p{L}\p{N}_/-]*)/gu;
const TAG_PRECEDING_ALLOWED_RE = /[\s([{,;:]/;

export const normalizeTag = (raw: string): string | null => {
  const unquoted = raw
    .trim()
    .replace(/^["'](.*)["']$/, "$1")
    .trim();
  const stripped = unquoted
    .replace(/^#+/, "")
    .replace(/[/-]+$/, "")
    .trim()
    .toLowerCase();
  return stripped.length > 0 ? stripped : null;
};

const addNormalizedTag = (tags: Set<string>, raw: string): void => {
  const normalized = normalizeTag(raw);
  if (normalized !== null) {
    tags.add(normalized);
  }
};

const parseInlineArrayValues = (rawArray: string): string[] => {
  const values: string[] = [];
  let current = "";
  let quote: string | null = null;

  for (let i = 0; i < rawArray.length; i += 1) {
    const ch = rawArray[i];
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ",") {
      values.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  values.push(current);
  return values;
};

const stripYamlComment = (input: string): string => {
  let quote: string | null = null;
  let bracketDepth = 0;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[") {
      bracketDepth += 1;
    } else if (ch === "]" && bracketDepth > 0) {
      bracketDepth -= 1;
    } else if (
      ch === "#" &&
      bracketDepth === 0 &&
      i > 0 &&
      (input[i - 1] === " " || input[i - 1] === "\t")
    ) {
      return input.slice(0, i).trim();
    }
  }

  return input.trim();
};

const parseFrontmatter = (content: string, tags: Set<string>): { readonly endOffset: number } => {
  const openMatch = /^---[ \t]*\r?\n/.exec(content);
  if (!openMatch) {
    return { endOffset: 0 };
  }

  let cursor = openMatch[0].length;
  let inTagsList = false;

  while (cursor < content.length) {
    const lineEnd = content.indexOf("\n", cursor);
    const hasNewline = lineEnd !== -1;
    const rawLineEnd = hasNewline ? lineEnd : content.length;
    const nextCursor = hasNewline ? lineEnd + 1 : content.length;
    const line = content.slice(cursor, rawLineEnd).replace(/\r$/, "");

    if (/^(?:---|\.\.\.)[ \t]*$/.test(line)) {
      return { endOffset: nextCursor };
    }

    if (inTagsList) {
      const listMatch = /^[ \t]*-[ \t]+(.+?)[ \t]*$/.exec(line);
      if (listMatch && listMatch[1] !== undefined) {
        const value = stripYamlComment(listMatch[1]);
        addNormalizedTag(tags, value);
        cursor = nextCursor;
        continue;
      }
      if (/^[ \t]*(?:#.*)?$/.test(line)) {
        cursor = nextCursor;
        continue;
      }
      inTagsList = false;
    }

    const keyMatch = /^tags[ \t]*:[ \t]*(.*)$/.exec(line);
    if (keyMatch) {
      const rawValue = stripYamlComment(keyMatch[1] ?? "");
      if (rawValue.length === 0) {
        inTagsList = true;
      } else if (rawValue.startsWith("[") && rawValue.endsWith("]")) {
        const inner = rawValue.slice(1, -1);
        for (const item of parseInlineArrayValues(inner)) {
          addNormalizedTag(tags, item);
        }
      } else {
        for (const item of parseInlineArrayValues(rawValue)) {
          addNormalizedTag(tags, item);
        }
      }
    }

    cursor = nextCursor;
  }

  // Unterminated frontmatter is treated as ordinary Markdown.
  tags.clear();
  return { endOffset: 0 };
};

const isFenceClose = (line: string, char: string, minLength: number): boolean => {
  const match = /^( {0,3})(`+|~+)[ \t]*$/.exec(line);
  if (!match) return false;
  const run = match[2];
  return run !== undefined && run[0] === char && run.length >= minLength;
};

const extractNonCodeSpans = (line: string, lineStart: number): TextSpan[] => {
  const spans: TextSpan[] = [];
  let segmentStart = 0;
  let index = 0;

  while (index < line.length) {
    if (line[index] !== "`") {
      index += 1;
      continue;
    }

    let runEnd = index;
    while (runEnd < line.length && line[runEnd] === "`") {
      runEnd += 1;
    }
    const tickLength = runEnd - index;

    let search = runEnd;
    let closeStart = -1;
    while (search < line.length) {
      if (line[search] !== "`") {
        search += 1;
        continue;
      }
      let closeEnd = search;
      while (closeEnd < line.length && line[closeEnd] === "`") {
        closeEnd += 1;
      }
      if (closeEnd - search === tickLength) {
        closeStart = search;
        search = closeEnd;
        break;
      }
      search = closeEnd;
    }

    if (closeStart === -1) {
      // Unmatched backtick run stays literal text.
      index = runEnd;
      continue;
    }

    if (index > segmentStart) {
      spans.push({
        start: lineStart + segmentStart,
        end: lineStart + index,
        text: line.slice(segmentStart, index),
      });
    }
    segmentStart = search;
    index = search;
  }

  if (segmentStart < line.length) {
    spans.push({
      start: lineStart + segmentStart,
      end: lineStart + line.length,
      text: line.slice(segmentStart),
    });
  }

  return spans;
};

const toHeadingLevel = (length: number): 1 | 2 | 3 | 4 | 5 | 6 | null => {
  switch (length) {
    case 1:
      return 1;
    case 2:
      return 2;
    case 3:
      return 3;
    case 4:
      return 4;
    case 5:
      return 5;
    case 6:
      return 6;
    default:
      return null;
  }
};

const isInsideRange = (
  pos: number,
  ranges: readonly { readonly start: number; readonly end: number }[],
): boolean => ranges.some((range) => pos >= range.start && pos < range.end);

export const parseMarkdown = (content: string): ParsedMarkdown => {
  const tags = new Set<string>();
  const wikilinks: ParsedWikilink[] = [];
  const headings: ParsedHeading[] = [];

  const { endOffset: frontmatterEnd } = parseFrontmatter(content, tags);

  let fenceChar: string | null = null;
  let fenceLength = 0;
  let cursor = frontmatterEnd;

  while (cursor < content.length) {
    const lineEnd = content.indexOf("\n", cursor);
    const hasNewline = lineEnd !== -1;
    const rawLineEnd = hasNewline ? lineEnd : content.length;
    const nextCursor = hasNewline ? lineEnd + 1 : content.length;
    const rawLine = content.slice(cursor, rawLineEnd);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;

    if (fenceChar !== null) {
      if (isFenceClose(line, fenceChar, fenceLength)) {
        fenceChar = null;
        fenceLength = 0;
      }
      cursor = nextCursor;
      continue;
    }

    const fenceOpen = FENCE_OPEN_RE.exec(line);
    if (fenceOpen) {
      const marker = fenceOpen[2] ?? "";
      const info = fenceOpen[3] ?? "";
      if (marker[0] !== "`" || !info.includes("`")) {
        fenceChar = marker[0] ?? null;
        fenceLength = marker.length;
        cursor = nextCursor;
        continue;
      }
    }

    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch && headingMatch[2] !== undefined && headingMatch[3] !== undefined) {
      const level = toHeadingLevel(headingMatch[2].length);
      if (level !== null) {
        headings.push({
          level,
          text: headingMatch[3].trim(),
          start: cursor,
          end: cursor + line.length,
        });
      }
    }

    const nonCodeSpans = extractNonCodeSpans(line, cursor);
    const wikilinkRangesOnLine: { start: number; end: number }[] = [];

    for (const span of nonCodeSpans) {
      WIKILINK_RE.lastIndex = 0;
      let match = WIKILINK_RE.exec(span.text);
      while (match !== null) {
        const raw = match[0];
        const targetAndSection = match[1] ?? "";
        const rawAlias = match[2];
        const hashIdx = targetAndSection.indexOf("#");
        const target = (
          hashIdx === -1 ? targetAndSection : targetAndSection.slice(0, hashIdx)
        ).trim();
        const section =
          hashIdx === -1 ? undefined : targetAndSection.slice(hashIdx + 1).trim() || undefined;
        const alias = rawAlias !== undefined ? rawAlias.trim() || undefined : undefined;

        const start = span.start + match.index;
        const end = start + raw.length;
        wikilinkRangesOnLine.push({ start, end });

        if (target.length > 0) {
          const entry: ParsedWikilink = {
            raw,
            target,
            normalizedKey: normalizeNoteKey(target),
            start,
            end,
            ...(section !== undefined ? { section } : {}),
            ...(alias !== undefined ? { alias } : {}),
          };
          wikilinks.push(entry);
        }

        match = WIKILINK_RE.exec(span.text);
      }
    }

    for (const span of nonCodeSpans) {
      INLINE_TAG_RE.lastIndex = 0;
      let match = INLINE_TAG_RE.exec(span.text);
      while (match !== null) {
        const tagText = match[1];
        const absStart = span.start + match.index;
        const prevChar = absStart > cursor ? content[absStart - 1] : undefined;
        const allowedBoundary = prevChar === undefined || TAG_PRECEDING_ALLOWED_RE.test(prevChar);

        if (
          tagText !== undefined &&
          allowedBoundary &&
          !isInsideRange(absStart, wikilinkRangesOnLine)
        ) {
          addNormalizedTag(tags, tagText);
        }

        match = INLINE_TAG_RE.exec(span.text);
      }
    }

    cursor = nextCursor;
  }

  return {
    tags: Array.from(tags).sort(),
    wikilinks,
    headings,
    frontmatterEnd,
  };
};
