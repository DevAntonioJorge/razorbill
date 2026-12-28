export const cn = (...classes: readonly (string | false | null | undefined)[]): string =>
  classes
    .filter((value): value is string => typeof value === "string" && value.length > 0)
    .join(" ");
