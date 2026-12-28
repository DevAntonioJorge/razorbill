export type ThemeMode = "light" | "dark" | "system";
export type NoteFont = "sans" | "serif";

export const applyThemeToDocument = (
  theme: ThemeMode,
  noteFont: NoteFont,
  root?: HTMLElement | null,
): void => {
  const target = root ?? (typeof document !== "undefined" ? document.documentElement : null);
  if (!target) return;

  if (theme === "system") {
    delete target.dataset.theme;
  } else {
    target.dataset.theme = theme;
  }

  if (noteFont === "serif") {
    target.dataset.noteFont = "serif";
  } else {
    delete target.dataset.noteFont;
  }
};
