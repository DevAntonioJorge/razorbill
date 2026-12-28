import "@fontsource-variable/geist";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/source-serif-4";

export const LOCAL_FONT_FAMILIES = {
  ui: '"Geist Variable", "Geist", ui-sans-serif, system-ui, -apple-system, sans-serif',
  note: '"Plus Jakarta Sans Variable", "Plus Jakarta Sans", "Geist Variable", ui-sans-serif, system-ui, sans-serif',
  noteSerif: '"Source Serif 4 Variable", "Source Serif 4", ui-serif, Georgia, serif',
  mono: '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
} as const;
