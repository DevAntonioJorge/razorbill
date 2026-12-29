import { Button as BaseButton } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import type { ReactNode } from "react";

import { cn } from "../lib/cn.ts";

export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-ui font-medium transition-colors select-none cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      tone: {
        primary: "bg-accent text-on-accent hover:bg-accent-hover",
        secondary:
          "bg-surface text-text border border-border hover:bg-surface-hover hover:border-border-strong",
        ghost: "bg-transparent text-text-secondary hover:bg-surface-hover hover:text-text",
        danger: "bg-danger-subtle text-danger border border-danger/30 hover:bg-danger/15",
      },
      size: {
        sm: "h-7 px-2.5 text-xs",
        md: "h-8 px-3 text-[13px]",
        lg: "h-10 px-4 text-sm",
        icon: "h-7 w-7 p-0",
        "icon-sm": "h-6 w-6 p-0",
      },
    },
    defaultVariants: {
      tone: "secondary",
      size: "md",
    },
  },
);

export type ButtonTone = NonNullable<VariantProps<typeof buttonVariants>["tone"]>;
export type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>["size"]>;

export interface ButtonProps
  extends Omit<BaseButton.Props, "className" | "children">, VariantProps<typeof buttonVariants> {
  readonly label?: string | undefined;
  readonly className?: string | undefined;
  readonly children?: ReactNode;
}

export const Button = ({
  tone,
  size,
  label,
  className,
  children,
  type = "button",
  ...rest
}: ButtonProps) => (
  <BaseButton type={type} className={cn(buttonVariants({ tone, size }), className)} {...rest}>
    {children ?? label}
  </BaseButton>
);
