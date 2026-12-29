import { Tabs } from "@base-ui/react/tabs";
import { ArrowUpRight, CornerDownLeft, Info, ListTree } from "lucide-react";

import { cn } from "../lib/cn.ts";

export type InspectorTabValue = "outline" | "backlinks" | "links" | "info";

export interface InspectorTabsProps {
  readonly value: InspectorTabValue;
  readonly onChange: (value: InspectorTabValue) => void;
  readonly className?: string | undefined;
}

const isInspectorTabValue = (value: unknown): value is InspectorTabValue =>
  value === "outline" || value === "backlinks" || value === "links" || value === "info";

const INSPECTOR_ITEMS: readonly {
  readonly value: InspectorTabValue;
  readonly label: string;
  readonly Icon: typeof ListTree;
}[] = [
  { value: "outline", label: "Outline", Icon: ListTree },
  { value: "backlinks", label: "Backlinks", Icon: CornerDownLeft },
  { value: "links", label: "Outgoing links", Icon: ArrowUpRight },
  { value: "info", label: "Note info", Icon: Info },
];

export const InspectorTabs = ({ value, onChange, className }: InspectorTabsProps) => (
  <Tabs.Root
    value={value}
    onValueChange={(nextValue) => {
      if (isInspectorTabValue(nextValue)) {
        onChange(nextValue);
      }
    }}
    className={cn("w-full", className)}
  >
    <Tabs.List
      aria-label="Inspector sections"
      className="grid w-full grid-cols-4 gap-0.5 rounded-sm border border-border bg-transparent p-0.5"
    >
      {INSPECTOR_ITEMS.map(({ value: tabValue, label, Icon }) => (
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
