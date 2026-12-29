import { Field } from "@base-ui/react/field";
import { Input } from "@base-ui/react/input";
import { cva } from "class-variance-authority";

import { cn } from "../lib/cn.ts";

const inputVariants = cva(
  "h-9 w-full rounded-md border bg-surface px-3 text-[13px] text-text placeholder:text-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      mono: {
        true: "font-mono text-[13px]",
        false: "font-ui",
      },
      invalid: {
        true: "border-danger bg-danger-subtle/30",
        false: "border-border hover:border-border-strong",
      },
    },
    defaultVariants: {
      mono: false,
      invalid: false,
    },
  },
);

export interface InputFieldProps {
  readonly label?: string | undefined;
  readonly value?: string | undefined;
  readonly defaultValue?: string | undefined;
  readonly onChange?: ((value: string) => void) | undefined;
  readonly mono?: boolean | undefined;
  readonly hint?: string | undefined;
  readonly error?: string | undefined;
  readonly placeholder?: string | undefined;
  readonly type?: string | undefined;
  readonly autoComplete?: string | undefined;
  readonly id?: string | undefined;
  readonly name?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
  readonly inputClassName?: string | undefined;
  readonly "aria-label"?: string | undefined;
}

export const InputField = ({
  label,
  value,
  defaultValue,
  onChange,
  mono = false,
  hint,
  error,
  placeholder,
  type = "text",
  autoComplete,
  id,
  name,
  disabled = false,
  className,
  inputClassName,
  "aria-label": ariaLabel,
}: InputFieldProps) => {
  const hasError = Boolean(error);
  return (
    <Field.Root
      invalid={hasError}
      disabled={disabled}
      className={cn("flex flex-col gap-1.5", className)}
    >
      {label ? (
        <Field.Label className="font-ui text-xs font-medium text-text-secondary">
          {label}
        </Field.Label>
      ) : null}
      <Input
        id={id}
        name={name}
        type={type}
        autoComplete={autoComplete}
        value={value}
        defaultValue={defaultValue}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={hasError ? true : undefined}
        onValueChange={(nextValue) => {
          onChange?.(nextValue);
        }}
        className={cn(inputVariants({ mono, invalid: hasError }), inputClassName)}
      />
      {hint && !hasError ? (
        <Field.Description className="font-ui text-[11px] text-muted">{hint}</Field.Description>
      ) : null}
      {hasError ? (
        <Field.Error match={true} className="font-ui text-[11px] text-danger">
          {error}
        </Field.Error>
      ) : null}
    </Field.Root>
  );
};
