import { Button as BaseButton } from "@base-ui/react/button";
import { cva } from "class-variance-authority";

import { cn } from "../lib/cn.ts";

const tagChipVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-ui text-xs font-medium transition-colors cursor-pointer select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
  {
    variants: {
      active: {
        true: "border-accent bg-accent text-on-accent",
        false:
          "border-border bg-accent-subtle text-text-secondary hover:border-border-strong hover:text-text",
      },
    },
    defaultVariants: {
      active: false,
    },
  },
);

export interface TagChipProps {
  readonly label: string;
  readonly active?: boolean | undefined;
  readonly count?: number | undefined;
  readonly onClick?: (() => void) | undefined;
  readonly className?: string | undefined;
}

export const TagChip = ({ label, active = false, count, onClick, className }: TagChipProps) => {
  const displayLabel = label.startsWith("#") ? label.slice(1) : label;
  return (
    <BaseButton
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(tagChipVariants({ active }), className)}
    >
      <span aria-hidden="true" className={active ? "opacity-75" : "text-muted"}>
        #
      </span>
      <span>{displayLabel}</span>
      {count !== undefined ? (
        <span className={cn("tabular-nums text-[11px]", active ? "opacity-80" : "text-muted")}>
          {count}
        </span>
      ) : null}
    </BaseButton>
  );
};
