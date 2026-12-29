import { Button as BaseButton } from "@base-ui/react/button";
import { cva } from "class-variance-authority";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  MoreHorizontal,
} from "lucide-react";
import type { MouseEvent } from "react";

import { cn } from "../lib/cn.ts";

export type VaultTreeItemKind = "folder" | "note" | "conflict";

const itemRowVariants = cva(
  "group flex w-full items-center gap-1 rounded-md pr-1 font-ui text-[13px] transition-colors",
  {
    variants: {
      active: {
        true: "bg-accent-subtle text-accent-ink font-medium shadow-inset-active",
        false: "text-text-secondary hover:bg-surface-hover hover:text-text",
      },
      kind: {
        folder: "font-medium",
        note: "",
        conflict: "text-warning",
      },
    },
    defaultVariants: {
      active: false,
      kind: "note",
    },
  },
);

export interface VaultTreeItemProps {
  readonly kind: VaultTreeItemKind;
  readonly label: string;
  readonly active?: boolean | undefined;
  readonly indent?: number | undefined;
  readonly expanded?: boolean | undefined;
  readonly onSelect?: (() => void) | undefined;
  readonly onToggleExpand?: (() => void) | undefined;
  readonly onMenuClick?: ((event: MouseEvent<HTMLButtonElement>) => void) | undefined;
  readonly className?: string | undefined;
}

export const VaultTreeItem = ({
  kind,
  label,
  active = false,
  indent = 0,
  expanded = false,
  onSelect,
  onToggleExpand,
  onMenuClick,
  className,
}: VaultTreeItemProps) => {
  const safeIndent = Math.max(0, Math.min(8, Math.floor(indent)));
  const paddingStyle = {
    paddingInlineStart: `calc(var(--spacing-2) + ${String(safeIndent)} * var(--spacing-4))`,
  };

  const handlePrimaryClick = () => {
    if (kind === "folder" && onToggleExpand && !onSelect) {
      onToggleExpand();
      return;
    }
    onSelect?.();
  };

  return (
    <div
      data-kind={kind}
      data-active={active ? "" : undefined}
      style={paddingStyle}
      className={cn(itemRowVariants({ active, kind }), className)}
    >
      {kind === "folder" ? (
        <BaseButton
          type="button"
          aria-label={expanded ? `Collapse ${label}` : `Expand ${label}`}
          aria-expanded={expanded}
          onClick={(event) => {
            event.stopPropagation();
            onToggleExpand?.();
          }}
          className="inline-flex h-6 w-5 shrink-0 items-center justify-center rounded-xs text-muted hover:bg-surface-hover hover:text-text cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </BaseButton>
      ) : (
        <span className="inline-block w-5 shrink-0" aria-hidden="true" />
      )}

      <BaseButton
        type="button"
        aria-current={active ? "page" : undefined}
        onClick={handlePrimaryClick}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-xs py-1.5 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        {kind === "folder" ? (
          expanded ? (
            <FolderOpen className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
          ) : (
            <Folder className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
          )
        ) : kind === "conflict" ? (
          <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        ) : (
          <FileText className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
        )}
        <span className="truncate">{label}</span>
      </BaseButton>

      {onMenuClick ? (
        <BaseButton
          type="button"
          aria-label={`More actions for ${label}`}
          onClick={(event) => {
            event.stopPropagation();
            onMenuClick(event);
          }}
          className={cn(
            "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-xs text-muted transition-opacity hover:bg-surface hover:text-text focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring cursor-pointer",
            active ? "opacity-100 text-text-secondary" : "opacity-70 group-hover:opacity-100",
          )}
        >
          <MoreHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        </BaseButton>
      ) : null}
    </div>
  );
};
