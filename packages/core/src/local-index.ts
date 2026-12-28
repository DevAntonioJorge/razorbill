import type { NoteId, RelativeNotePath } from "@razorbill/protocol";

import { normalizeTag, parseMarkdown } from "./markdown.ts";
import type { ParsedWikilink } from "./markdown.ts";
import {
  getNoteBasename,
  getNoteDirectory,
  normalizeNoteKey,
  stripMarkdownExtension,
} from "./path.ts";

export interface IndexNoteInput {
  readonly noteId: NoteId;
  readonly path: RelativeNotePath;
  readonly content: string;
}

export interface BacklinkEntry {
  readonly sourceNoteId: NoteId;
  readonly sourcePath: RelativeNotePath;
  readonly targetKey: string;
  readonly raw: string;
  readonly section?: string;
  readonly alias?: string;
  readonly snippet: string;
}

export interface TagCount {
  readonly tag: string;
  readonly count: number;
}

export interface SearchOptions {
  readonly tag?: string;
  readonly limit?: number;
}

export interface SearchResult {
  readonly noteId: NoteId;
  readonly path: RelativeNotePath;
  readonly score: number;
  readonly titleMatched: boolean;
  readonly bodyMatched: boolean;
}

interface IndexedNoteRecord {
  readonly noteId: NoteId;
  readonly path: RelativeNotePath;
  readonly normalizedPathKey: string;
  readonly normalizedBasenameKey: string;
  readonly tags: readonly string[];
  readonly wikilinks: readonly ParsedWikilink[];
  readonly backlinkEntries: readonly BacklinkEntry[];
  readonly titleTokens: readonly string[];
  readonly bodyTokens: readonly string[];
}

const TOKEN_RE = /[\p{L}\p{N}]+/gu;
const TITLE_EXACT_WEIGHT = 10;
const TITLE_PREFIX_WEIGHT = 6;
const BODY_EXACT_WEIGHT = 2;
const BODY_PREFIX_WEIGHT = 1;

const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const tokenize = (text: string): string[] => {
  const unique = new Set<string>();
  const lower = text.toLowerCase();
  TOKEN_RE.lastIndex = 0;
  let match = TOKEN_RE.exec(lower);
  while (match !== null) {
    unique.add(match[0]);
    match = TOKEN_RE.exec(lower);
  }
  return Array.from(unique);
};

const extractSnippet = (content: string, start: number, end: number, radius = 40): string => {
  const sliceStart = Math.max(0, start - radius);
  const sliceEnd = Math.min(content.length, end + radius);
  return content.slice(sliceStart, sliceEnd).replace(/\s+/g, " ").trim();
};

const addToSetMap = <K, V>(map: Map<K, Set<V>>, key: K, value: V): void => {
  let set = map.get(key);
  if (!set) {
    set = new Set<V>();
    map.set(key, set);
  }
  set.add(value);
};

const removeFromSetMap = <K, V>(map: Map<K, Set<V>>, key: K, value: V): void => {
  const set = map.get(key);
  if (!set) return;
  set.delete(value);
  if (set.size === 0) {
    map.delete(key);
  }
};

export class LocalIndex {
  readonly #notes = new Map<NoteId, IndexedNoteRecord>();
  readonly #pathKeyToNoteId = new Map<string, NoteId>();
  readonly #basenameKeyToNoteIds = new Map<string, Set<NoteId>>();
  readonly backlinks = new Map<string, Map<NoteId, readonly BacklinkEntry[]>>();
  readonly tagIndex = new Map<string, Set<NoteId>>();
  readonly titleInverted = new Map<string, Set<NoteId>>();
  readonly bodyInverted = new Map<string, Set<NoteId>>();

  upsert(note: IndexNoteInput): void {
    if (this.#notes.has(note.noteId)) {
      this.remove(note.noteId);
    }

    const parsed = parseMarkdown(note.content);
    const normalizedPathKey = normalizeNoteKey(note.path);
    const basename = getNoteBasename(note.path);
    const normalizedBasenameKey = normalizeNoteKey(basename);
    const titleTokens = tokenize(basename);
    const bodyTokens = tokenize(note.content.slice(parsed.frontmatterEnd));

    const backlinkEntries: BacklinkEntry[] = parsed.wikilinks.map((link) => ({
      sourceNoteId: note.noteId,
      sourcePath: note.path,
      targetKey: link.normalizedKey,
      raw: link.raw,
      snippet: extractSnippet(note.content, link.start, link.end),
      ...(link.section !== undefined ? { section: link.section } : {}),
      ...(link.alias !== undefined ? { alias: link.alias } : {}),
    }));

    const record: IndexedNoteRecord = {
      noteId: note.noteId,
      path: note.path,
      normalizedPathKey,
      normalizedBasenameKey,
      tags: parsed.tags,
      wikilinks: parsed.wikilinks,
      backlinkEntries,
      titleTokens,
      bodyTokens,
    };

    this.#notes.set(note.noteId, record);
    this.#pathKeyToNoteId.set(normalizedPathKey, note.noteId);
    addToSetMap(this.#basenameKeyToNoteIds, normalizedBasenameKey, note.noteId);

    for (const tag of parsed.tags) {
      addToSetMap(this.tagIndex, tag, note.noteId);
    }
    for (const token of titleTokens) {
      addToSetMap(this.titleInverted, token, note.noteId);
    }
    for (const token of bodyTokens) {
      addToSetMap(this.bodyInverted, token, note.noteId);
    }

    const groupedByTarget = new Map<string, BacklinkEntry[]>();
    for (const entry of backlinkEntries) {
      let group = groupedByTarget.get(entry.targetKey);
      if (!group) {
        group = [];
        groupedByTarget.set(entry.targetKey, group);
      }
      group.push(entry);
    }
    for (const [targetKey, entries] of groupedByTarget) {
      let bySource = this.backlinks.get(targetKey);
      if (!bySource) {
        bySource = new Map<NoteId, readonly BacklinkEntry[]>();
        this.backlinks.set(targetKey, bySource);
      }
      bySource.set(note.noteId, entries);
    }
  }

  remove(noteId: NoteId): void {
    const existing = this.#notes.get(noteId);
    if (!existing) return;

    this.#notes.delete(noteId);
    if (this.#pathKeyToNoteId.get(existing.normalizedPathKey) === noteId) {
      this.#pathKeyToNoteId.delete(existing.normalizedPathKey);
    }
    removeFromSetMap(this.#basenameKeyToNoteIds, existing.normalizedBasenameKey, noteId);

    for (const tag of existing.tags) {
      removeFromSetMap(this.tagIndex, tag, noteId);
    }
    for (const token of existing.titleTokens) {
      removeFromSetMap(this.titleInverted, token, noteId);
    }
    for (const token of existing.bodyTokens) {
      removeFromSetMap(this.bodyInverted, token, noteId);
    }

    const touchedTargetKeys = new Set(existing.backlinkEntries.map((entry) => entry.targetKey));
    for (const targetKey of touchedTargetKeys) {
      const bySource = this.backlinks.get(targetKey);
      if (!bySource) continue;
      bySource.delete(noteId);
      if (bySource.size === 0) {
        this.backlinks.delete(targetKey);
      }
    }
  }

  getOutgoingLinks(noteId: NoteId): readonly ParsedWikilink[] {
    return this.#notes.get(noteId)?.wikilinks ?? [];
  }

  getBacklinks(pathOrKey: string): readonly BacklinkEntry[] {
    const key = normalizeNoteKey(pathOrKey);
    const targetKeys = new Set<string>([key]);

    const resolvedId = this.resolveWikilink(pathOrKey);
    if (resolvedId !== null) {
      const targetRecord = this.#notes.get(resolvedId);
      if (targetRecord) {
        targetKeys.add(targetRecord.normalizedPathKey);
        if (this.resolveWikilink(targetRecord.normalizedBasenameKey) === resolvedId) {
          targetKeys.add(targetRecord.normalizedBasenameKey);
        }
      }
    }

    const results: BacklinkEntry[] = [];
    for (const targetKey of targetKeys) {
      const bySource = this.backlinks.get(targetKey);
      if (!bySource) continue;
      for (const entries of bySource.values()) {
        for (const entry of entries) {
          results.push(entry);
        }
      }
    }

    return results.sort((a, b) => compareStrings(a.sourcePath, b.sourcePath));
  }

  getTags(): readonly TagCount[] {
    const counts: TagCount[] = [];
    for (const [tag, noteIds] of this.tagIndex) {
      counts.push({ tag, count: noteIds.size });
    }
    return counts.sort((a, b) => b.count - a.count || compareStrings(a.tag, b.tag));
  }

  getNotesByTag(tag: string): readonly NoteId[] {
    const normalized = normalizeTag(tag);
    if (normalized === null) return [];
    const noteIds = this.tagIndex.get(normalized);
    if (!noteIds) return [];
    return Array.from(noteIds).sort(compareStrings);
  }

  resolveWikilink(target: string): NoteId | null {
    const beforeAlias = target.split("|")[0] ?? target;
    const beforeSection = beforeAlias.split("#")[0] ?? beforeAlias;
    const key = normalizeNoteKey(beforeSection);
    if (key.length === 0) return null;

    const exact = this.#pathKeyToNoteId.get(key);
    if (exact !== undefined) return exact;

    if (!key.includes("/")) {
      const candidates = this.#basenameKeyToNoteIds.get(key);
      if (!candidates || candidates.size === 0) return null;
      if (candidates.size === 1) {
        return candidates.values().next().value ?? null;
      }
      let bestId: NoteId | null = null;
      let bestPath = "";
      for (const id of candidates) {
        const record = this.#notes.get(id);
        if (!record) continue;
        if (bestId === null || compareStrings(record.path, bestPath) < 0) {
          bestId = id;
          bestPath = record.path;
        }
      }
      return bestId;
    }

    return null;
  }

  search(query: string, options: SearchOptions = {}): readonly SearchResult[] {
    const limit = options.limit;
    if (limit !== undefined && limit <= 0) return [];

    let allowedIds: Set<NoteId> | null = null;
    if (options.tag !== undefined) {
      const normalizedTag = normalizeTag(options.tag);
      if (normalizedTag === null) return [];
      const tagged = this.tagIndex.get(normalizedTag);
      if (!tagged || tagged.size === 0) return [];
      allowedIds = tagged;
    }

    const queryTokens = tokenize(query);
    if (queryTokens.length === 0) {
      if (!allowedIds) return [];
      const results = Array.from(allowedIds)
        .map((noteId) => this.#notes.get(noteId))
        .filter((record): record is IndexedNoteRecord => record !== undefined)
        .sort((a, b) => compareStrings(a.path, b.path))
        .map<SearchResult>((record) => ({
          noteId: record.noteId,
          path: record.path,
          score: 0,
          titleMatched: false,
          bodyMatched: false,
        }));
      return limit !== undefined ? results.slice(0, limit) : results;
    }

    const perNote = new Map<
      NoteId,
      { score: number; titleMatched: boolean; bodyMatched: boolean; matchedTokens: number }
    >();

    for (const qToken of queryTokens) {
      const tokenTitleScores = new Map<NoteId, number>();
      const exactTitle = this.titleInverted.get(qToken);
      if (exactTitle) {
        for (const id of exactTitle) {
          if (allowedIds && !allowedIds.has(id)) continue;
          tokenTitleScores.set(id, TITLE_EXACT_WEIGHT);
        }
      }
      if (qToken.length >= 2) {
        for (const [indexedToken, ids] of this.titleInverted) {
          if (indexedToken === qToken || !indexedToken.startsWith(qToken)) continue;
          for (const id of ids) {
            if (allowedIds && !allowedIds.has(id)) continue;
            if (!tokenTitleScores.has(id)) {
              tokenTitleScores.set(id, TITLE_PREFIX_WEIGHT);
            }
          }
        }
      }

      const tokenBodyScores = new Map<NoteId, number>();
      const exactBody = this.bodyInverted.get(qToken);
      if (exactBody) {
        for (const id of exactBody) {
          if (allowedIds && !allowedIds.has(id)) continue;
          tokenBodyScores.set(id, BODY_EXACT_WEIGHT);
        }
      }
      if (qToken.length >= 2) {
        for (const [indexedToken, ids] of this.bodyInverted) {
          if (indexedToken === qToken || !indexedToken.startsWith(qToken)) continue;
          for (const id of ids) {
            if (allowedIds && !allowedIds.has(id)) continue;
            if (!tokenBodyScores.has(id)) {
              tokenBodyScores.set(id, BODY_PREFIX_WEIGHT);
            }
          }
        }
      }

      const matchedForToken = new Set<NoteId>();
      for (const id of tokenTitleScores.keys()) matchedForToken.add(id);
      for (const id of tokenBodyScores.keys()) matchedForToken.add(id);

      for (const id of matchedForToken) {
        const titleScore = tokenTitleScores.get(id) ?? 0;
        const bodyScore = tokenBodyScores.get(id) ?? 0;
        let agg = perNote.get(id);
        if (!agg) {
          agg = { score: 0, titleMatched: false, bodyMatched: false, matchedTokens: 0 };
          perNote.set(id, agg);
        }
        agg.score += titleScore + bodyScore;
        agg.titleMatched = agg.titleMatched || titleScore > 0;
        agg.bodyMatched = agg.bodyMatched || bodyScore > 0;
        agg.matchedTokens += 1;
      }
    }

    const results: SearchResult[] = [];
    for (const [noteId, agg] of perNote) {
      if (agg.matchedTokens < queryTokens.length) continue;
      const record = this.#notes.get(noteId);
      if (!record) continue;
      results.push({
        noteId,
        path: record.path,
        score: agg.score,
        titleMatched: agg.titleMatched,
        bodyMatched: agg.bodyMatched,
      });
    }

    results.sort((a, b) => {
      if (a.titleMatched !== b.titleMatched) {
        return a.titleMatched ? -1 : 1;
      }
      if (a.score !== b.score) {
        return b.score - a.score;
      }
      return compareStrings(a.path, b.path);
    });

    return limit !== undefined ? results.slice(0, limit) : results;
  }
}

export const rewriteWikilinksForRename = (
  content: string,
  oldPath: RelativeNotePath,
  newPath: RelativeNotePath,
): string => {
  const oldFullKey = normalizeNoteKey(oldPath);
  const oldBasenameKey = normalizeNoteKey(getNoteBasename(oldPath));
  const oldDir = getNoteDirectory(oldPath);
  const newDir = getNoteDirectory(newPath);
  const newFullTarget = stripMarkdownExtension(newPath);
  const newBasenameTarget = getNoteBasename(newPath);

  if (oldFullKey === normalizeNoteKey(newPath)) {
    return content;
  }

  const { wikilinks } = parseMarkdown(content);
  if (wikilinks.length === 0) {
    return content;
  }

  const replacements: { start: number; end: number; replacement: string }[] = [];
  for (const link of wikilinks) {
    const isFullMatch = link.normalizedKey === oldFullKey;
    const isBasenameMatch = !link.target.includes("/") && link.normalizedKey === oldBasenameKey;
    if (!isFullMatch && !isBasenameMatch) continue;

    const useBasename = !link.target.includes("/") && oldDir === newDir;
    const nextTarget = useBasename ? newBasenameTarget : newFullTarget;
    const sectionPart = link.section !== undefined ? `#${link.section}` : "";
    const aliasPart = link.alias !== undefined ? `|${link.alias}` : "";
    replacements.push({
      start: link.start,
      end: link.end,
      replacement: `[[${nextTarget}${sectionPart}${aliasPart}]]`,
    });
  }

  if (replacements.length === 0) {
    return content;
  }

  let output = "";
  let cursor = 0;
  for (const item of replacements) {
    output += content.slice(cursor, item.start);
    output += item.replacement;
    cursor = item.end;
  }
  output += content.slice(cursor);
  return output;
};
