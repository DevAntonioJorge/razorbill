export interface MergeConflict {
  readonly baseStart: number;
  readonly baseEnd: number;
  readonly baseText: string;
  readonly localText: string;
  readonly remoteText: string;
}

export type ThreeWayMergeResult =
  | { readonly ok: true; readonly merged: string }
  | { readonly ok: false; readonly conflicts: readonly MergeConflict[] };

interface EditHunk {
  readonly start: number;
  readonly end: number;
  readonly lines: readonly string[];
}

type DiffOp =
  | { readonly kind: "equal"; readonly baseIndex: number; readonly targetIndex: number }
  | { readonly kind: "delete"; readonly baseIndex: number }
  | { readonly kind: "insert"; readonly targetIndex: number };

const MAX_MYERS_DISTANCE = 1024;

/**
 * Splits text into line tokens preserving exact line endings (`\r\n`, `\n`, or none).
 * Invariant: `splitLinesPreservingEndings(text).join("") === text`.
 */
const splitLinesPreservingEndings = (text: string): string[] => {
  if (text.length === 0) {
    return [];
  }

  const lines: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10 /* \n */) {
      lines.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < text.length) {
    lines.push(text.slice(start));
  }
  return lines;
};

const computeEditHunks = (base: readonly string[], target: readonly string[]): EditHunk[] => {
  let prefix = 0;
  const minLength = Math.min(base.length, target.length);
  while (prefix < minLength && base[prefix] === target[prefix]) {
    prefix += 1;
  }

  let baseEnd = base.length;
  let targetEnd = target.length;
  while (baseEnd > prefix && targetEnd > prefix && base[baseEnd - 1] === target[targetEnd - 1]) {
    baseEnd -= 1;
    targetEnd -= 1;
  }

  const n = baseEnd - prefix;
  const m = targetEnd - prefix;

  if (n === 0 && m === 0) {
    return [];
  }
  if (n === 0) {
    return [{ start: prefix, end: prefix, lines: target.slice(prefix, targetEnd) }];
  }
  if (m === 0) {
    return [{ start: prefix, end: baseEnd, lines: [] }];
  }

  const maxD = Math.min(n + m, MAX_MYERS_DISTANCE);
  const offset = maxD;
  const v = new Int32Array(2 * maxD + 1);
  const trace: Int32Array[] = [];

  let foundD = -1;
  for (let d = 0; d <= maxD; d += 1) {
    // Save snapshot of active diagonals [-d, d] before advancing.
    const snapshot = v.slice(offset - d, offset + d + 1);
    trace.push(snapshot);

    for (let k = -d; k <= d; k += 2) {
      const kIdx = offset + k;
      let x: number;
      if (k === -d || (k !== d && (v[kIdx - 1] ?? 0) < (v[kIdx + 1] ?? 0))) {
        x = v[kIdx + 1] ?? 0;
      } else {
        x = (v[kIdx - 1] ?? 0) + 1;
      }
      let y = x - k;

      while (x < n && y < m && base[prefix + x] === target[prefix + y]) {
        x += 1;
        y += 1;
      }

      v[kIdx] = x;

      if (x >= n && y >= m) {
        foundD = d;
        break;
      }
    }

    if (foundD !== -1) {
      break;
    }
  }

  if (foundD === -1) {
    // Extremely large divergent edit: keep whole changed span as one safe hunk.
    return [{ start: prefix, end: baseEnd, lines: target.slice(prefix, targetEnd) }];
  }

  const ops: DiffOp[] = [];
  let x = n;
  let y = m;

  for (let d = foundD; d > 0; d -= 1) {
    const snapshot = trace[d];
    if (!snapshot) {
      break;
    }
    const k = x - y;
    const readV = (diag: number): number => snapshot[diag + d] ?? 0;

    let prevK: number;
    if (k === -d || (k !== d && readV(k - 1) < readV(k + 1))) {
      prevK = k + 1;
    } else {
      prevK = k - 1;
    }

    const prevX = readV(prevK);
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      x -= 1;
      y -= 1;
      ops.push({ kind: "equal", baseIndex: prefix + x, targetIndex: prefix + y });
    }

    if (x === prevX) {
      y -= 1;
      ops.push({ kind: "insert", targetIndex: prefix + y });
    } else {
      x -= 1;
      ops.push({ kind: "delete", baseIndex: prefix + x });
    }
  }

  while (x > 0 && y > 0) {
    x -= 1;
    y -= 1;
    ops.push({ kind: "equal", baseIndex: prefix + x, targetIndex: prefix + y });
  }

  ops.reverse();

  const hunks: EditHunk[] = [];
  let currentStart: number | null = null;
  let currentEnd = 0;
  let currentLines: string[] = [];

  const flush = (): void => {
    if (currentStart !== null) {
      hunks.push({ start: currentStart, end: currentEnd, lines: currentLines });
      currentStart = null;
      currentLines = [];
    }
  };

  let cursorBase = prefix;
  for (const op of ops) {
    if (op.kind === "equal") {
      flush();
      cursorBase = op.baseIndex + 1;
    } else if (op.kind === "delete") {
      if (currentStart === null) {
        currentStart = op.baseIndex;
        currentEnd = op.baseIndex + 1;
      } else {
        currentEnd = op.baseIndex + 1;
      }
      cursorBase = op.baseIndex + 1;
    } else {
      if (currentStart === null) {
        currentStart = cursorBase;
        currentEnd = cursorBase;
      }
      const line = target[op.targetIndex];
      if (line !== undefined) {
        currentLines.push(line);
      }
    }
  }
  flush();

  return hunks;
};

const reconstructRange = (
  baseLines: readonly string[],
  regionStart: number,
  regionEnd: number,
  hunks: readonly EditHunk[],
): string => {
  const parts: string[] = [];
  let pos = regionStart;
  for (const hunk of hunks) {
    for (let i = pos; i < hunk.start; i += 1) {
      const line = baseLines[i];
      if (line !== undefined) {
        parts.push(line);
      }
    }
    for (const line of hunk.lines) {
      parts.push(line);
    }
    pos = hunk.end;
  }
  for (let i = pos; i < regionEnd; i += 1) {
    const line = baseLines[i];
    if (line !== undefined) {
      parts.push(line);
    }
  }
  return parts.join("");
};

export const threeWayMerge = (base: string, local: string, remote: string): ThreeWayMergeResult => {
  if (local === remote) {
    return { ok: true, merged: local };
  }
  if (local === base) {
    return { ok: true, merged: remote };
  }
  if (remote === base) {
    return { ok: true, merged: local };
  }

  const baseLines = splitLinesPreservingEndings(base);
  const localLines = splitLinesPreservingEndings(local);
  const remoteLines = splitLinesPreservingEndings(remote);

  const localHunks = computeEditHunks(baseLines, localLines);
  const remoteHunks = computeEditHunks(baseLines, remoteLines);

  const outputParts: string[] = [];
  const conflicts: MergeConflict[] = [];

  let i = 0;
  let j = 0;
  let basePos = 0;

  while (i < localHunks.length || j < remoteHunks.length) {
    const nextLocal = localHunks[i];
    const nextRemote = remoteHunks[j];

    let regionStart: number;
    let regionEnd: number;
    const regionLocal: EditHunk[] = [];
    const regionRemote: EditHunk[] = [];

    if (
      nextLocal !== undefined &&
      (nextRemote === undefined || nextLocal.start <= nextRemote.start)
    ) {
      regionStart = nextLocal.start;
      regionEnd = nextLocal.end;
      regionLocal.push(nextLocal);
      i += 1;
    } else if (nextRemote !== undefined) {
      regionStart = nextRemote.start;
      regionEnd = nextRemote.end;
      regionRemote.push(nextRemote);
      j += 1;
    } else {
      break;
    }

    // Expand region greedily while any remaining hunk overlaps or is adjacent (start <= regionEnd).
    let expanded = true;
    while (expanded) {
      expanded = false;
      const candLocal = localHunks[i];
      if (candLocal !== undefined && candLocal.start <= regionEnd) {
        regionLocal.push(candLocal);
        if (candLocal.end > regionEnd) {
          regionEnd = candLocal.end;
        }
        i += 1;
        expanded = true;
      }
      const candRemote = remoteHunks[j];
      if (candRemote !== undefined && candRemote.start <= regionEnd) {
        regionRemote.push(candRemote);
        if (candRemote.end > regionEnd) {
          regionEnd = candRemote.end;
        }
        j += 1;
        expanded = true;
      }
    }

    for (let k = basePos; k < regionStart; k += 1) {
      const line = baseLines[k];
      if (line !== undefined) {
        outputParts.push(line);
      }
    }

    if (regionLocal.length === 0) {
      outputParts.push(reconstructRange(baseLines, regionStart, regionEnd, regionRemote));
    } else if (regionRemote.length === 0) {
      outputParts.push(reconstructRange(baseLines, regionStart, regionEnd, regionLocal));
    } else {
      const localText = reconstructRange(baseLines, regionStart, regionEnd, regionLocal);
      const remoteText = reconstructRange(baseLines, regionStart, regionEnd, regionRemote);
      if (localText === remoteText) {
        outputParts.push(localText);
      } else {
        conflicts.push({
          baseStart: regionStart,
          baseEnd: regionEnd,
          baseText: baseLines.slice(regionStart, regionEnd).join(""),
          localText,
          remoteText,
        });
      }
    }

    basePos = regionEnd;
  }

  if (conflicts.length > 0) {
    return { ok: false, conflicts };
  }

  for (let k = basePos; k < baseLines.length; k += 1) {
    const line = baseLines[k];
    if (line !== undefined) {
      outputParts.push(line);
    }
  }

  return { ok: true, merged: outputParts.join("") };
};
