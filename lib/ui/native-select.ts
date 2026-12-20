/**
 * The house look of a native <select>. Dropdowns are native on purpose: the
 * platform picker (the iOS wheel, the Android sheet) is what each device does
 * best, and a custom listbox is not. Text-entry focus is a border, never a
 * ring (CLAUDE.md "Focus").
 */
export const NATIVE_SELECT_CLASS =
  "h-9 rounded-md border border-input bg-background px-3 text-base sm:text-sm text-foreground focus-visible:outline-hidden focus-visible:border-foreground/35 disabled:cursor-not-allowed disabled:opacity-60";
