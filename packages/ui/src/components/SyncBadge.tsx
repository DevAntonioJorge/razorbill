import { Button as BaseButton } from "@base-ui/react/button";
import { cva } from "class-variance-authority";
import { AlertCircle, CheckCircle2, CloudOff, GitCompareArrows, RefreshCw } from "lucide-react";

import { cn } from "../lib/cn.ts";

export type SyncBadgeState = "online" | "syncing" | "offline" | "error" | "conflict";

const syncBadgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-ui text-xs font-medium whitespace-nowrap select-none",
  {
    variants: {
      state: {
        online: "border-success/25 bg-success-subtle text-success",
        syncing: "border-border bg-surface-alt text-text-secondary",
        offline: "border-border bg-surface-alt text-muted",
        error: "border-danger/30 bg-danger-subtle text-danger",
        conflict: "border-warning/30 bg-warning-subtle text-warning",
      },
      interactive: {
        true: "cursor-pointer transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        false: "",
      },
    },
    defaultVariants: {
      state: "online",
      interactive: false,
    },
  },
);

const DEFAULT_LABELS: Record<SyncBadgeState, string> = {
  online: "Synced",
  syncing: "Syncing…",
  offline: "Offline",
  error: "Sync error",
  conflict: "Conflict",
};

const STATE_ICONS: Record<SyncBadgeState, typeof CheckCircle2> = {
  online: CheckCircle2,
  syncing: RefreshCw,
  offline: CloudOff,
  error: AlertCircle,
  conflict: GitCompareArrows,
};

export interface SyncBadgeProps {
  readonly state: SyncBadgeState;
  readonly label?: string | undefined;
  readonly onClick?: (() => void) | undefined;
  readonly className?: string | undefined;
}

export const SyncBadge = ({ state, label, onClick, className }: SyncBadgeProps) => {
  const displayLabel = label ?? DEFAULT_LABELS[state];
  const Icon = STATE_ICONS[state];
  const content = (
    <>
      <Icon
        className={cn("h-3.5 w-3.5 shrink-0", state === "syncing" && "animate-spin")}
        aria-hidden="true"
      />
      <span className="tabular-nums">{displayLabel}</span>
    </>
  );

  if (onClick) {
    return (
      <BaseButton
        type="button"
        data-state={state}
        aria-label={`Sync status: ${displayLabel}`}
        onClick={onClick}
        className={cn(syncBadgeVariants({ state, interactive: true }), className)}
      >
        {content}
      </BaseButton>
    );
  }

  return (
    <span
      role="status"
      aria-live="polite"
      data-state={state}
      className={cn(syncBadgeVariants({ state, interactive: false }), className)}
    >
      {content}
    </span>
  );
};
