import { Button as BaseButton } from "@base-ui/react/button";
import { FileText } from "lucide-react";

import { cn } from "../lib/cn.ts";

export interface BacklinkItemProps {
  readonly source: string;
  readonly section?: string | undefined;
  readonly snippet: string;
  readonly onClick?: (() => void) | undefined;
  readonly className?: string | undefined;
}

export const BacklinkItem = ({
  source,
  section,
  snippet,
  onClick,
  className,
}: BacklinkItemProps) => (
  <BaseButton
    type="button"
    onClick={onClick}
    className={cn(
      "flex w-full flex-col gap-1 rounded-md border border-border bg-surface p-2.5 text-left font-ui transition-colors cursor-pointer hover:border-border-strong hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
      className,
    )}
  >
    <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-text">
      <FileText className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
      <span className="truncate">{source}</span>
      {section ? <span className="shrink-0 font-normal text-muted">#{section}</span> : null}
    </span>
    <span className="line-clamp-2 text-xs leading-relaxed text-text-secondary">{snippet}</span>
  </BaseButton>
);
