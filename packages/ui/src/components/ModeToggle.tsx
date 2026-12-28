import { Tabs } from "@base-ui/react/tabs";
import { Code2, Eye } from "lucide-react";

import { cn } from "../lib/cn.ts";

export type EditorViewMode = "live" | "source";

export interface ModeToggleProps {
  readonly mode: EditorViewMode;
  readonly onChange: (mode: EditorViewMode) => void;
  readonly className?: string | undefined;
}

export const ModeToggle = ({ mode, onChange, className }: ModeToggleProps) => (
  <Tabs.Root
    value={mode}
    onValueChange={(value) => {
      if (value === "live" || value === "source") {
        onChange(value);
      }
    }}
    className={cn("inline-flex", className)}
  >
    <Tabs.List
      aria-label="Editor mode"
      className="inline-flex items-center gap-0.5 rounded-md border border-border bg-surface-alt p-0.5 font-ui"
    >
      <Tabs.Tab
        value="live"
        className="inline-flex items-center gap-1.5 rounded-xs px-2.5 py-1 text-xs font-medium text-muted transition-colors cursor-pointer select-none hover:text-text data-[active]:bg-surface data-[active]:text-text data-[active]:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Live</span>
      </Tabs.Tab>
      <Tabs.Tab
        value="source"
        className="inline-flex items-center gap-1.5 rounded-xs px-2.5 py-1 text-xs font-medium text-muted transition-colors cursor-pointer select-none hover:text-text data-[active]:bg-surface data-[active]:text-text data-[active]:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Source</span>
      </Tabs.Tab>
    </Tabs.List>
  </Tabs.Root>
);
