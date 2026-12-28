import { getNoteBasename, getNoteDirectory, stripMarkdownExtension } from "@razorbill/core";
import type { NoteId, RelativeNotePath } from "@razorbill/protocol";

import type { VaultNoteRecord } from "../store/vault-store.ts";

export type DiffLineStatus = "same" | "added" | "removed" | "modified" | "empty";

export interface AlignedDiffRow {
  readonly key: string;
  readonly lineNumber: number;
  readonly base: string | null;
  readonly remote: string | null;
  readonly local: string | null;
  readonly remoteStatus: DiffLineStatus;
  readonly localStatus: DiffLineStatus;
}

const splitLines = (text: string): readonly string[] => {
  if (text.length === 0) return [];
  return text.replace(/\r\n/g, "\n").split("\n");
};

const classifyAgainstBase = (baseLine: string | null, sideLine: string | null): DiffLineStatus => {
  if (baseLine === sideLine) {
    return baseLine === null ? "empty" : "same";
  }
  if (baseLine === null && sideLine !== null) return "added";
  if (baseLine !== null && sideLine === null) return "removed";
  return "modified";
};

const MAX_LCS_CELLS = 400_000;

interface PairwiseBaseAlignment {
  readonly atBase: (string | null)[];
  readonly gaps: string[][];
}

const computeLcsMatches = (
  baseLines: readonly string[],
  sideLines: readonly string[],
): readonly (readonly [number, number])[] => {
  let start = 0;
  while (
    start < baseLines.length &&
    start < sideLines.length &&
    baseLines[start] === sideLines[start]
  ) {
    start += 1;
  }

  let baseEnd = baseLines.length;
  let sideEnd = sideLines.length;
  while (baseEnd > start && sideEnd > start && baseLines[baseEnd - 1] === sideLines[sideEnd - 1]) {
    baseEnd -= 1;
    sideEnd -= 1;
  }

  const matches: [number, number][] = [];
  for (let i = 0; i < start; i += 1) {
    matches.push([i, i]);
  }

  const n = baseEnd - start;
  const m = sideEnd - start;

  if (n > 0 && m > 0 && n * m <= MAX_LCS_CELLS) {
    const stride = m + 1;
    const dp = new Int32Array((n + 1) * stride);

    for (let i = n - 1; i >= 0; i -= 1) {
      const baseLine = baseLines[start + i];
      const rowOffset = i * stride;
      const nextRowOffset = (i + 1) * stride;
      for (let j = m - 1; j >= 0; j -= 1) {
        if (baseLine === sideLines[start + j]) {
          dp[rowOffset + j] = (dp[nextRowOffset + j + 1] ?? 0) + 1;
        } else {
          const down = dp[nextRowOffset + j] ?? 0;
          const right = dp[rowOffset + j + 1] ?? 0;
          dp[rowOffset + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (baseLines[start + i] === sideLines[start + j]) {
        matches.push([start + i, start + j]);
        i += 1;
        j += 1;
      } else if ((dp[(i + 1) * stride + j] ?? 0) >= (dp[i * stride + j + 1] ?? 0)) {
        i += 1;
      } else {
        j += 1;
      }
    }
  }

  const suffixLen = baseLines.length - baseEnd;
  for (let k = 0; k < suffixLen; k += 1) {
    matches.push([baseEnd + k, sideEnd + k]);
  }

  return matches;
};

const alignSideToBase = (
  baseLines: readonly string[],
  sideLines: readonly string[],
): PairwiseBaseAlignment => {
  const atBase = new Array<string | null>(baseLines.length).fill(null);
  const gaps: string[][] = Array.from({ length: baseLines.length + 1 }, () => []);
  const matches = computeLcsMatches(baseLines, sideLines);

  const fillRegion = (prevB: number, prevS: number, nextB: number, nextS: number): void => {
    const baseCount = nextB - prevB - 1;
    const sideCount = nextS - prevS - 1;
    const paired = Math.min(baseCount, sideCount);

    for (let k = 0; k < paired; k += 1) {
      atBase[prevB + 1 + k] = sideLines[prevS + 1 + k] ?? null;
    }

    if (sideCount > baseCount) {
      const gap = gaps[nextB];
      if (gap) {
        for (let k = paired; k < sideCount; k += 1) {
          const line = sideLines[prevS + 1 + k];
          if (line !== undefined) {
            gap.push(line);
          }
        }
      }
    }
  };

  let prevB = -1;
  let prevS = -1;
  for (const [bi, si] of matches) {
    fillRegion(prevB, prevS, bi, si);
    atBase[bi] = sideLines[si] ?? null;
    prevB = bi;
    prevS = si;
  }
  fillRegion(prevB, prevS, baseLines.length, sideLines.length);

  return { atBase, gaps };
};

/**
 * Produces Base Snapshot–aligned rows across base, remote, and local note versions.
 * Uses a prefix/suffix-trimmed LCS alignment pass (bounded for huge files) so
 * multi-line insertions and deletions keep matching lines aligned.
 */
export const buildAlignedThreeWayDiff = (
  baseText: string,
  remoteText: string,
  localText: string,
): readonly AlignedDiffRow[] => {
  const baseLines = splitLines(baseText);
  const remoteLines = splitLines(remoteText);
  const localLines = splitLines(localText);

  if (baseLines.length === 0 && remoteLines.length === 0 && localLines.length === 0) {
    return [];
  }

  const remoteAligned = alignSideToBase(baseLines, remoteLines);
  const localAligned = alignSideToBase(baseLines, localLines);
  const rows: AlignedDiffRow[] = [];

  const pushGap = (gapIndex: number): void => {
    const rGap = remoteAligned.gaps[gapIndex] ?? [];
    const lGap = localAligned.gaps[gapIndex] ?? [];
    const gapCount = Math.max(rGap.length, lGap.length);
    for (let k = 0; k < gapCount; k += 1) {
      const remoteLine = k < rGap.length ? (rGap[k] ?? null) : null;
      const localLine = k < lGap.length ? (lGap[k] ?? null) : null;
      rows.push({
        key: `gap-${String(gapIndex)}-${String(k)}`,
        lineNumber: rows.length + 1,
        base: null,
        remote: remoteLine,
        local: localLine,
        remoteStatus: classifyAgainstBase(null, remoteLine),
        localStatus: classifyAgainstBase(null, localLine),
      });
    }
  };

  for (let bIdx = 0; bIdx < baseLines.length; bIdx += 1) {
    pushGap(bIdx);
    const baseLine = baseLines[bIdx] ?? null;
    const remoteLine = remoteAligned.atBase[bIdx] ?? null;
    const localLine = localAligned.atBase[bIdx] ?? null;
    rows.push({
      key: `base-${String(bIdx)}`,
      lineNumber: rows.length + 1,
      base: baseLine,
      remote: remoteLine,
      local: localLine,
      remoteStatus: classifyAgainstBase(baseLine, remoteLine),
      localStatus: classifyAgainstBase(baseLine, localLine),
    });
  }

  pushGap(baseLines.length);

  return rows;
};

export interface VaultFolderTreeNode {
  readonly kind: "folder";
  readonly path: string;
  readonly name: string;
  readonly children: readonly VaultTreeNode[];
}

export interface VaultNoteTreeNode {
  readonly kind: "note";
  readonly noteId: NoteId;
  readonly path: RelativeNotePath;
  readonly name: string;
  readonly isConflictCopy: boolean;
}

export type VaultTreeNode = VaultFolderTreeNode | VaultNoteTreeNode;

const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const getFolderName = (folderPath: string): string => {
  const idx = folderPath.lastIndexOf("/");
  return idx === -1 ? folderPath : folderPath.slice(idx + 1);
};

/**
 * Builds a deterministic sorted folder/note tree from flat vault records and explicit folders.
 */
export const buildVaultTree = (
  notes: Readonly<Record<NoteId, VaultNoteRecord>>,
  folders: readonly string[],
): readonly VaultTreeNode[] => {
  const folderSet = new Set<string>();
  const childFoldersByParent = new Map<string, Set<string>>();
  const notesByParent = new Map<string, VaultNoteRecord[]>();

  const registerFolder = (rawFolder: string): void => {
    const clean = rawFolder.trim().replace(/^\/+|\/+$/g, "");
    if (clean.length === 0) return;
    const segments = clean.split("/");
    let current = "";
    for (const segment of segments) {
      if (segment.length === 0) continue;
      const parent = current;
      current = current.length === 0 ? segment : `${current}/${segment}`;
      if (!folderSet.has(current)) {
        folderSet.add(current);
        let siblings = childFoldersByParent.get(parent);
        if (!siblings) {
          siblings = new Set<string>();
          childFoldersByParent.set(parent, siblings);
        }
        siblings.add(current);
      }
    }
  };

  for (const folder of folders) {
    registerFolder(folder);
  }

  for (const record of Object.values(notes)) {
    const dir = getNoteDirectory(record.path);
    if (dir.length > 0) {
      registerFolder(dir);
    }
    let list = notesByParent.get(dir);
    if (!list) {
      list = [];
      notesByParent.set(dir, list);
    }
    list.push(record);
  }

  const buildLevel = (parentPath: string): VaultTreeNode[] => {
    const subFolders = Array.from(childFoldersByParent.get(parentPath) ?? []).sort(compareStrings);
    const levelNotes = (notesByParent.get(parentPath) ?? [])
      .slice()
      .sort((a, b) => compareStrings(a.path, b.path));

    const nodes: VaultTreeNode[] = [];

    for (const folderPath of subFolders) {
      nodes.push({
        kind: "folder",
        path: folderPath,
        name: getFolderName(folderPath),
        children: buildLevel(folderPath),
      });
    }

    for (const note of levelNotes) {
      nodes.push({
        kind: "note",
        noteId: note.noteId,
        path: note.path,
        name: stripMarkdownExtension(getNoteBasename(note.path)),
        isConflictCopy: note.isConflictCopy,
      });
    }

    return nodes;
  };

  return buildLevel("");
};

export const extractNoteExcerpt = (content: string, maxLength = 120): string => {
  const withoutFrontmatter = content.replace(
    /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/,
    "",
  );
  const cleaned = withoutFrontmatter
    .replace(/^#{1,6}[ \t]+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  return `${cleaned.slice(0, maxLength - 1).trimEnd()}…`;
};

export const formatShortHash = (hash: string | null): string => {
  if (!hash) return "—";
  return hash.length > 10 ? hash.slice(0, 10) : hash;
};

export const normalizeNoteFilename = (rawInput: string, folder?: string): RelativeNotePath => {
  const trimmed = rawInput.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  const withExtension = trimmed.toLowerCase().endsWith(".md") ? trimmed : `${trimmed}.md`;
  if (withExtension.includes("/") || !folder) {
    return withExtension;
  }
  const cleanFolder = folder.trim().replace(/^\/+|\/+$/g, "");
  return cleanFolder.length > 0 ? `${cleanFolder}/${withExtension}` : withExtension;
};

export const formatWikilinkFromPath = (path: RelativeNotePath): string =>
  `[[${getNoteBasename(path)}]]`;
