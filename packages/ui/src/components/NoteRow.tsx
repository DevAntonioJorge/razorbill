import { Button as BaseButton } from "@base-ui/react/button";
import { cva } from "class-variance-authority";

import { cn } from "../lib/cn.ts";

const noteRowVariants = cva(
  "flex w-full flex-col gap-1 rounded-md border p-3 text-left font-ui transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
  {
    variants: {
      active: {
        true: "border-border-strong bg-accent-subtle shadow-inset-active",
        false: "border-transparent hover:bg-surface-hover",
      },
      conflict: {
        true: "border-l-[3px] border-l-warning bg-warning-subtle",
        false: "",
      },
    },
    compoundVariants: [
      {
        active: true,
        conflict: true,
        className: "border-border-strong border-l-[3px] border-l-warning bg-warning-subtle",
      },
    ],
    defaultVariants: {
      active: false,
      conflict: false,
    },
  },
);

export interface NoteRowProps {
  readonly title: string;
  readonly updated?: string | undefined;
  readonly excerpt?: string | undefined;
  readonly path?: string | undefined;
  readonly active?: boolean | undefined;
  readonly conflict?: boolean | undefined;
  readonly onClick?: (() => void) | undefined;
  readonly className?: string | undefined;
}

export const NoteRow = ({
  title,
  updated,
  excerpt,
  path,
  active = false,
  conflict = false,
  onClick,
  className,
}: NoteRowProps) => (
  <BaseButton
    type="button"
    data-active={active ? "" : undefined}
    data-conflict={conflict ? "" : undefined}
    aria-current={active ? "true" : undefined}
    onClick={onClick}
    className={cn(noteRowVariants({ active, conflict }), className)}
  >
    <span className="flex w-full min-w-0 items-baseline justify-between gap-2">
      <span className="truncate text-[13px] font-semibold text-text">{title}</span>
      {updated ? (
        <span className="shrink-0 text-[11px] text-muted tabular-nums">{updated}</span>
      ) : null}
    </span>
    {excerpt ? <span className="line-clamp-2 text-xs text-text-secondary">{excerpt}</span> : null}
    {path ? <span className="truncate font-mono text-[11px] text-muted">{path}</span> : null}
  </BaseButton>
);
