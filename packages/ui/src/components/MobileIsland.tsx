import { Button as BaseButton } from "@base-ui/react/button";
import {
  CalendarPlus,
  FilePlus2,
  Folder,
  FolderPlus,
  Plus,
  RefreshCw,
  Search,
  Tags,
  X,
} from "lucide-react";
import { useState } from "react";

import { cn } from "../lib/cn.ts";

export type MobileIslandTab = "vault" | "search" | "tags" | "sync";

export interface MobileIslandProps {
  readonly active: MobileIslandTab;
  readonly onNavigate?: ((tab: MobileIslandTab) => void) | undefined;
  readonly onNewNote?: (() => void) | undefined;
  readonly onDailyNote?: (() => void) | undefined;
  readonly onNewFolder?: (() => void) | undefined;
  readonly onQuickSearch?: (() => void) | undefined;
  readonly hidden?: boolean | undefined;
  readonly hasConflict?: boolean | undefined;
  readonly speedDialOpen?: boolean | undefined;
  readonly onSpeedDialOpenChange?: ((open: boolean) => void) | undefined;
  readonly className?: string | undefined;
}

const LEFT_TABS: readonly {
  readonly value: MobileIslandTab;
  readonly label: string;
  readonly Icon: typeof Folder;
}[] = [
  { value: "vault", label: "Vault", Icon: Folder },
  { value: "search", label: "Search", Icon: Search },
];

const RIGHT_TABS: readonly {
  readonly value: MobileIslandTab;
  readonly label: string;
  readonly Icon: typeof Tags;
}[] = [
  { value: "tags", label: "Tags", Icon: Tags },
  { value: "sync", label: "Sync", Icon: RefreshCw },
];

export const MobileIsland = ({
  active,
  onNavigate,
  onNewNote,
  onDailyNote,
  onNewFolder,
  onQuickSearch,
  hidden = false,
  hasConflict = false,
  speedDialOpen,
  onSpeedDialOpenChange,
  className,
}: MobileIslandProps) => {
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = speedDialOpen ?? internalOpen;

  const setOpen = (nextOpen: boolean) => {
    if (speedDialOpen === undefined) {
      setInternalOpen(nextOpen);
    }
    onSpeedDialOpenChange?.(nextOpen);
  };

  if (hidden) {
    return null;
  }

  const speedDialActions: readonly {
    readonly id: string;
    readonly label: string;
    readonly Icon: typeof FilePlus2;
    readonly onSelect: (() => void) | undefined;
  }[] = [
    { id: "new-note", label: "New Note", Icon: FilePlus2, onSelect: onNewNote },
    { id: "daily-note", label: "Daily Note", Icon: CalendarPlus, onSelect: onDailyNote },
    { id: "new-folder", label: "New Folder", Icon: FolderPlus, onSelect: onNewFolder },
    { id: "quick-search", label: "Quick Search", Icon: Search, onSelect: onQuickSearch },
  ];

  const handleAction = (callback: (() => void) | undefined) => {
    setOpen(false);
    callback?.();
  };

  const renderNavButton = (tab: {
    readonly value: MobileIslandTab;
    readonly label: string;
    readonly Icon: typeof Folder;
  }) => {
    const isActive = active === tab.value;
    return (
      <BaseButton
        key={tab.value}
        type="button"
        aria-label={tab.label}
        aria-current={isActive ? "page" : undefined}
        onClick={() => {
          setOpen(false);
          onNavigate?.(tab.value);
        }}
        className={cn(
          "relative inline-flex h-10 w-10 items-center justify-center rounded-full transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
          isActive
            ? "bg-accent-subtle text-accent-ink"
            : "text-muted hover:bg-surface-hover hover:text-text",
        )}
      >
        <tab.Icon className="h-[18px] w-[18px]" aria-hidden="true" />
        {tab.value === "sync" && hasConflict ? (
          <span
            aria-label="Conflict copy detected"
            className="absolute top-2 right-2 h-2 w-2 rounded-full bg-warning"
          />
        ) : null}
      </BaseButton>
    );
  };

  return (
    <>
      {isOpen ? (
        <BaseButton
          type="button"
          aria-label="Close quick actions overlay"
          onClick={() => {
            setOpen(false);
          }}
          className="fixed inset-0 z-40 bg-scrim cursor-default"
        />
      ) : null}

      <div
        className={cn(
          "fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-3",
          className,
        )}
      >
        {isOpen ? (
          <div
            role="menu"
            aria-label="Quick actions"
            className="flex min-w-44 flex-col gap-1 rounded-lg border border-border bg-surface p-1.5 shadow-modal font-ui"
          >
            {speedDialActions.map(({ id, label, Icon, onSelect }) => (
              <BaseButton
                key={id}
                type="button"
                role="menuitem"
                onClick={() => {
                  handleAction(onSelect);
                }}
                className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-[13px] font-medium text-text transition-colors cursor-pointer hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <Icon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                <span>{label}</span>
              </BaseButton>
            ))}
          </div>
        ) : null}

        <nav
          aria-label="Mobile navigation"
          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1.5 shadow-md font-ui"
        >
          {LEFT_TABS.map(renderNavButton)}

          <BaseButton
            type="button"
            aria-label={isOpen ? "Close quick actions" : "Open quick actions"}
            aria-expanded={isOpen}
            aria-haspopup="menu"
            onClick={() => {
              setOpen(!isOpen);
            }}
            className="mx-1 inline-flex h-11 w-11 items-center justify-center rounded-full bg-accent text-on-accent shadow-sm transition-transform cursor-pointer hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            {isOpen ? (
              <X className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Plus className="h-5 w-5" aria-hidden="true" />
            )}
          </BaseButton>

          {RIGHT_TABS.map(renderNavButton)}
        </nav>
      </div>
    </>
  );
};
