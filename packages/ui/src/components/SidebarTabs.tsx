import { Tabs } from "@base-ui/react/tabs";
import { FolderTree, Star, Tags } from "lucide-react";

import { cn } from "../lib/cn.ts";

export type SidebarTabValue = "vault" | "favorites" | "tags";

export interface SidebarTabsProps {
  readonly value: SidebarTabValue;
  readonly onChange: (value: SidebarTabValue) => void;
  readonly className?: string | undefined;
}

const isSidebarTabValue = (value: unknown): value is SidebarTabValue =>
  value === "vault" || value === "favorites" || value === "tags";

const SIDEBAR_ITEMS: readonly {
  readonly value: SidebarTabValue;
  readonly label: string;
  readonly Icon: typeof FolderTree;
}[] = [
  { value: "vault", label: "Vault", Icon: FolderTree },
  { value: "favorites", label: "Favorites", Icon: Star },
  { value: "tags", label: "Tags", Icon: Tags },
];

export const SidebarTabs = ({ value, onChange, className }: SidebarTabsProps) => (
  <Tabs.Root
    value={value}
    onValueChange={(nextValue) => {
      if (isSidebarTabValue(nextValue)) {
        onChange(nextValue);
      }
    }}
    className={cn("w-full", className)}
  >
    <Tabs.List
      aria-label="Sidebar sections"
      className="grid w-full grid-cols-3 gap-0.5 rounded-sm border border-border bg-transparent p-0.5"
    >
      {SIDEBAR_ITEMS.map(({ value: tabValue, label, Icon }) => (
        <Tabs.Tab
          key={tabValue}
          value={tabValue}
          aria-label={label}
          title={label}
          className="inline-flex h-7 items-center justify-center rounded-xs text-muted transition-colors cursor-pointer hover:bg-surface-hover hover:text-text data-[active]:bg-accent-subtle data-[active]:text-text data-[active]:shadow-inset-active focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        </Tabs.Tab>
      ))}
    </Tabs.List>
  </Tabs.Root>
);
