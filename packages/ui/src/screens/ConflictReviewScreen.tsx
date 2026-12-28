import { getNoteBasename } from "@razorbill/core";
import type { NoteId, RelativeNotePath } from "@razorbill/protocol";
import { ArrowLeft, CheckCircle2, GitCompareArrows, RefreshCw } from "lucide-react";
import { useState } from "react";

import { Button } from "../components/Button.tsx";
import { NoteRow } from "../components/NoteRow.tsx";
import { cn } from "../lib/cn.ts";
import {
  getOriginalPathFromConflictCopy,
  type ConflictCopyResolution,
  type VaultNoteRecord,
} from "../store/vault-store.ts";
import { buildAlignedThreeWayDiff, type AlignedDiffRow, type DiffLineStatus } from "./line-diff.ts";

export interface SyncStatusToastProps {
  readonly visible: boolean;
  readonly message: string | null;
  readonly className?: string | undefined;
}

export const SyncStatusToast = ({ visible, message, className }: SyncStatusToastProps) => {
  if (!visible || !message) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "fixed right-4 bottom-4 z-40 inline-flex items-center gap-2 rounded-full border border-border-strong bg-surface px-3.5 py-2 font-ui text-xs font-medium text-text shadow-md",
        className,
      )}
    >
      <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-muted" aria-hidden="true" />
      <span className="tabular-nums">{message}</span>
    </div>
  );
};

export interface ConflictReviewScreenProps {
  readonly platform?: "desktop" | "mobile" | undefined;
  readonly conflicts: readonly RelativeNotePath[];
  readonly notes: Readonly<Record<NoteId, VaultNoteRecord>>;
  readonly onResolve: (
    conflictPath: RelativeNotePath,
    resolution: ConflictCopyResolution,
    targetPath?: RelativeNotePath,
  ) => Promise<void> | void;
  readonly onBack?: (() => void) | undefined;
  readonly className?: string | undefined;
}

const statusLineClass = (status: DiffLineStatus): string => {
  switch (status) {
    case "added":
      return "bg-diff-add-bg text-diff-add-text";
    case "removed":
      return "bg-diff-del-bg text-diff-del-text line-through";
    case "modified":
      return "bg-warning-subtle text-warning";
    case "empty":
      return "bg-surface-alt/50 text-muted";
    case "same":
      return "text-text-secondary";
    default:
      return "text-text-secondary";
  }
};

const DiffColumn = ({
  title,
  subtitle,
  rows,
  side,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly rows: readonly AlignedDiffRow[];
  readonly side: "base" | "remote" | "local";
}) => (
  <section
    aria-label={title}
    className="flex min-w-0 flex-col overflow-hidden rounded-md border border-border bg-surface"
  >
    <header className="flex items-baseline justify-between gap-2 border-b border-border bg-surface-alt px-3 py-2">
      <h3 className="text-xs font-semibold text-text">{title}</h3>
      <span className="truncate font-mono text-[11px] text-muted">{subtitle}</span>
    </header>
    <div className="overflow-x-auto font-mono text-xs leading-relaxed">
      {rows.length === 0 ? (
        <div className="px-3 py-4 text-muted">(empty)</div>
      ) : (
        rows.map((row) => {
          const text = side === "base" ? row.base : side === "remote" ? row.remote : row.local;
          const status =
            side === "base"
              ? row.base === null
                ? "empty"
                : "same"
              : side === "remote"
                ? row.remoteStatus
                : row.localStatus;
          return (
            <div
              key={`${side}-${row.key}`}
              className={cn(
                "flex min-w-max items-start gap-2.5 border-b border-border/40 px-2.5 py-0.5 last:border-b-0",
                statusLineClass(status),
              )}
            >
              <span className="w-6 shrink-0 select-none text-right text-[11px] text-muted tabular-nums">
                {String(row.lineNumber)}
              </span>
              <span className="whitespace-pre">{text ?? " "}</span>
            </div>
          );
        })
      )}
    </div>
  </section>
);

export const ConflictReviewScreen = ({
  platform = "desktop",
  conflicts,
  notes,
  onResolve,
  onBack,
  className,
}: ConflictReviewScreenProps) => {
  const [selectedPath, setSelectedPath] = useState<RelativeNotePath | null>(conflicts[0] ?? null);
  const [resolving, setResolving] = useState(false);

  const activeConflictPath =
    selectedPath && conflicts.includes(selectedPath) ? selectedPath : (conflicts[0] ?? null);

  const notesList = Object.values(notes);
  const localRecord = activeConflictPath
    ? notesList.find((record) => record.path === activeConflictPath)
    : undefined;
  const originalPath = activeConflictPath
    ? getOriginalPathFromConflictCopy(activeConflictPath)
    : null;
  const remoteRecord = originalPath
    ? notesList.find((record) => record.path === originalPath)
    : undefined;

  const baseText =
    localRecord?.meta.conflictBaseSnapshot ??
    remoteRecord?.meta.baseSnapshot ??
    localRecord?.meta.baseSnapshot ??
    "";
  const baseRevision = remoteRecord?.meta.lastSyncedRev ?? localRecord?.meta.lastSyncedRev ?? 0;
  const remoteText = remoteRecord?.content ?? "";
  const localText = localRecord?.content ?? "";
  const diffRows = buildAlignedThreeWayDiff(baseText, remoteText, localText);

  const handleResolve = async (resolution: ConflictCopyResolution) => {
    if (!activeConflictPath) return;
    setResolving(true);
    try {
      await onResolve(activeConflictPath, resolution, originalPath ?? undefined);
    } finally {
      setResolving(false);
    }
  };

  return (
    <div
      data-platform={platform}
      className={cn("flex h-full min-h-0 flex-1 flex-col bg-bg font-ui text-text", className)}
    >
      <header className="flex items-center justify-between gap-3 border-b border-border bg-surface px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {onBack ? (
            <Button
              tone="ghost"
              size="sm"
              aria-label="Back to editor"
              onClick={onBack}
              className="h-8 w-8 p-0"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </Button>
          ) : null}
          <GitCompareArrows className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-text">Conflict Copy Review</h2>
            <p className="text-[11px] text-muted tabular-nums">
              {String(conflicts.length)} active{" "}
              {conflicts.length === 1 ? "Conflict Copy" : "Conflict Copies"}
            </p>
          </div>
        </div>
      </header>

      {conflicts.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <CheckCircle2 className="h-8 w-8 text-success" aria-hidden="true" />
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-semibold text-text">No active Conflict Copies</h3>
            <p className="text-xs text-text-secondary">
              Your Vault is aligned with no divergent Notes requiring manual review.
            </p>
          </div>
          {onBack ? (
            <Button tone="secondary" onClick={onBack}>
              Return to editor
            </Button>
          ) : null}
        </div>
      ) : (
        <div
          className={cn(
            "flex min-h-0 flex-1 overflow-hidden",
            platform === "mobile" ? "flex-col overflow-y-auto" : "flex-col md:flex-row",
          )}
        >
          <aside
            aria-label="Conflict Copies list"
            className={cn(
              "flex shrink-0 flex-col gap-1.5 border-border bg-surface p-3",
              platform === "mobile"
                ? "border-b"
                : "border-b md:w-72 md:overflow-y-auto md:border-r md:border-b-0",
            )}
          >
            {conflicts.map((conflictPath) => {
              const record = notesList.find((item) => item.path === conflictPath);
              return (
                <NoteRow
                  key={conflictPath}
                  title={getNoteBasename(conflictPath)}
                  path={conflictPath}
                  updated={record ? `r${String(record.meta.lastSyncedRev)}` : undefined}
                  active={conflictPath === activeConflictPath}
                  conflict={true}
                  onClick={() => {
                    setSelectedPath(conflictPath);
                  }}
                />
              );
            })}
          </aside>

          <main className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
            <div className="flex flex-col gap-1">
              <div className="text-xs font-medium text-muted">Comparing against Base Snapshot</div>
              <p className="font-mono text-xs text-text">
                {originalPath ?? activeConflictPath}{" "}
                <span className="text-muted">· Base r{String(baseRevision)}</span>
              </p>
            </div>

            <div
              className={cn(
                "grid gap-3",
                platform === "mobile" ? "grid-cols-1" : "grid-cols-1 lg:grid-cols-3",
              )}
            >
              <DiffColumn
                title="Base Snapshot"
                subtitle={`r${String(baseRevision)}`}
                rows={diffRows}
                side="base"
              />
              <DiffColumn
                title="Remote (main Note)"
                subtitle={originalPath ?? "—"}
                rows={diffRows}
                side="remote"
              />
              <DiffColumn
                title="Local (Conflict Copy)"
                subtitle={activeConflictPath ?? "—"}
                rows={diffRows}
                side="local"
              />
            </div>

            <div
              className={cn(
                "flex gap-2.5 pt-2",
                platform === "mobile" ? "flex-col" : "flex-col sm:flex-row sm:flex-wrap",
              )}
            >
              <Button
                tone="secondary"
                size={platform === "mobile" ? "lg" : "md"}
                disabled={resolving}
                onClick={() => {
                  void handleResolve("keep-remote");
                }}
                className={cn("min-h-11", platform === "mobile" && "w-full")}
              >
                Keep Remote
              </Button>
              <Button
                tone="primary"
                size={platform === "mobile" ? "lg" : "md"}
                disabled={resolving}
                onClick={() => {
                  void handleResolve("keep-local");
                }}
                className={cn("min-h-11", platform === "mobile" && "w-full")}
              >
                Keep Conflict Copy
              </Button>
              <Button
                tone="secondary"
                size={platform === "mobile" ? "lg" : "md"}
                disabled={resolving}
                onClick={() => {
                  void handleResolve("keep-both");
                }}
                className={cn("min-h-11", platform === "mobile" && "w-full")}
              >
                Keep Both
              </Button>
            </div>
          </main>
        </div>
      )}
    </div>
  );
};
