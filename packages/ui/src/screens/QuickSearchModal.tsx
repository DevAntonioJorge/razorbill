import {
  getNoteBasename,
  normalizeNoteKey,
  type SearchResult,
  type TagCount,
} from "@razorbill/core";
import type { NoteId, RelativeNotePath } from "@razorbill/protocol";
import { FilePlus2, Search, X } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import { Button } from "../components/Button.tsx";
import { NoteRow } from "../components/NoteRow.tsx";
import { TagChip } from "../components/TagChip.tsx";
import { cn } from "../lib/cn.ts";
import type { VaultNoteRecord } from "../store/vault-store.ts";
import { extractNoteExcerpt, normalizeNoteFilename } from "./line-diff.ts";

export interface QuickSearchModalProps {
  readonly open: boolean;
  readonly platform?: "desktop" | "mobile" | undefined;
  readonly query: string;
  readonly selectedTag: string | null;
  readonly tags: readonly TagCount[];
  readonly results: readonly SearchResult[];
  readonly notes: Readonly<Record<NoteId, VaultNoteRecord>>;
  readonly activeNoteId: NoteId | null;
  readonly onQueryChange: (query: string) => void;
  readonly onTagToggle: (tag: string | null) => void;
  readonly onSelectNote: (noteId: NoteId) => void;
  readonly onCreateNote: (path: RelativeNotePath) => void;
  readonly onClose: () => void;
}

export const QuickSearchModal = ({
  open,
  platform = "desktop",
  query,
  selectedTag,
  tags,
  results,
  notes,
  activeNoteId,
  onQueryChange,
  onTagToggle,
  onSelectNote,
  onCreateNote,
  onClose,
}: QuickSearchModalProps) => {
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  if (!open) {
    return null;
  }

  const trimmedQuery = query.trim();
  const displayItems: readonly VaultNoteRecord[] =
    trimmedQuery.length === 0 && selectedTag === null
      ? Object.values(notes).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      : results
          .map((item) => notes[item.noteId])
          .filter((record): record is VaultNoteRecord => record !== undefined);

  const normalizedQueryKey = trimmedQuery.length > 0 ? normalizeNoteKey(trimmedQuery) : null;
  const hasExactTitleMatch =
    normalizedQueryKey !== null &&
    Object.values(notes).some(
      (record) =>
        normalizeNoteKey(getNoteBasename(record.path)) === normalizedQueryKey ||
        normalizeNoteKey(record.path) === normalizedQueryKey,
    );
  const canCreateMissing = trimmedQuery.length > 0 && !hasExactTitleMatch;
  const safeHighlight =
    displayItems.length === 0 ? -1 : Math.min(highlightedIndex, displayItems.length - 1);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }

    if (event.key === "ArrowDown" && displayItems.length > 0) {
      event.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % displayItems.length);
      return;
    }

    if (event.key === "ArrowUp" && displayItems.length > 0) {
      event.preventDefault();
      setHighlightedIndex((prev) => (prev - 1 + displayItems.length) % displayItems.length);
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const target = safeHighlight >= 0 ? displayItems[safeHighlight] : undefined;
      if (target) {
        onSelectNote(target.noteId);
        onClose();
      } else if (canCreateMissing) {
        onCreateNote(normalizeNoteFilename(trimmedQuery));
        onClose();
      }
    }
  };

  return (
    <div
      data-platform={platform}
      className={cn(
        "fixed inset-0 z-50 flex font-ui",
        platform === "mobile" ? "flex-col bg-surface" : "items-start justify-center p-4 pt-[12vh]",
      )}
      onKeyDown={handleKeyDown}
    >
      {platform !== "mobile" ? (
        <button
          type="button"
          aria-label="Close Quick Search backdrop"
          onClick={onClose}
          className="fixed inset-0 bg-scrim cursor-default"
        />
      ) : null}

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick Search"
        className={cn(
          "relative z-10 flex w-full flex-col overflow-hidden bg-surface text-text",
          platform === "mobile"
            ? "h-full"
            : "max-h-[70vh] max-w-[var(--container-modal)] rounded-lg border border-border shadow-modal",
        )}
      >
        <div className="flex items-center gap-2.5 border-b border-border px-3.5 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(event) => {
              setHighlightedIndex(0);
              onQueryChange(event.target.value);
            }}
            placeholder="Search Notes by title or body…"
            aria-label="Search Notes"
            className="h-8 flex-1 bg-transparent text-sm text-text placeholder:text-muted focus:outline-none"
          />
          {query.length > 0 ? (
            <Button
              tone="ghost"
              size="sm"
              aria-label="Clear search query"
              onClick={() => {
                setHighlightedIndex(0);
                onQueryChange("");
              }}
              className="h-7 px-2 text-xs"
            >
              Clear
            </Button>
          ) : null}
          <Button
            tone="ghost"
            size="sm"
            aria-label="Close Quick Search"
            onClick={onClose}
            className="h-7 w-7 p-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        {tags.length > 0 ? (
          <div
            role="group"
            aria-label="Filter by Tag"
            className="flex flex-wrap items-center gap-1.5 border-b border-border bg-surface-alt px-3.5 py-2"
          >
            {selectedTag !== null ? (
              <TagChip
                label={selectedTag}
                active={true}
                onClick={() => {
                  setHighlightedIndex(0);
                  onTagToggle(null);
                }}
              />
            ) : null}
            {tags
              .filter((item) => item.tag !== selectedTag)
              .map(({ tag, count }) => (
                <TagChip
                  key={tag}
                  label={tag}
                  count={count}
                  active={false}
                  onClick={() => {
                    setHighlightedIndex(0);
                    onTagToggle(tag);
                  }}
                />
              ))}
          </div>
        ) : null}

        <div className="flex-1 overflow-y-auto p-2">
          {canCreateMissing ? (
            <button
              type="button"
              onClick={() => {
                onCreateNote(normalizeNoteFilename(trimmedQuery));
                onClose();
              }}
              className="mb-2 flex w-full items-center gap-2.5 rounded-md border border-dashed border-border-strong bg-accent-subtle/60 px-3 py-2.5 text-left text-[13px] font-medium text-text transition-colors cursor-pointer hover:bg-accent-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              <FilePlus2 className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
              <span>
                Create Note <span className="font-mono">{normalizeNoteFilename(trimmedQuery)}</span>
              </span>
            </button>
          ) : null}

          {displayItems.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-muted">
              No Notes match your current filter.
            </div>
          ) : (
            <div className="flex flex-col gap-1" role="listbox" aria-label="Search results">
              {displayItems.map((record, index) => (
                <NoteRow
                  key={record.noteId}
                  title={getNoteBasename(record.path)}
                  path={record.path}
                  excerpt={extractNoteExcerpt(record.content, 100)}
                  active={index === safeHighlight || record.noteId === activeNoteId}
                  conflict={record.isConflictCopy}
                  onClick={() => {
                    onSelectNote(record.noteId);
                    onClose();
                  }}
                />
              ))}
            </div>
          )}
        </div>

        {platform !== "mobile" ? (
          <footer className="flex items-center justify-between border-t border-border bg-surface-alt px-3.5 py-2 text-[11px] text-muted">
            <span className="tabular-nums">
              {String(displayItems.length)} {displayItems.length === 1 ? "Note" : "Notes"}
            </span>
            <span>↑↓ Navigate · Enter Open · Esc Close</span>
          </footer>
        ) : null}
      </div>
    </div>
  );
};
