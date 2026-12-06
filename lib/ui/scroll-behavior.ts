/**
 * The behavior to pass to a programmatic scroll: instant when the visitor has
 * asked for reduced motion, smooth otherwise. A literal smooth behavior
 * ignores that setting, so a long jump animates for someone who turned
 * animation off. tests/lib/ui/scroll-behavior.test.ts keeps the literal out
 * of the rest of the app.
 */
export function scrollBehavior(): ScrollBehavior {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return "auto";
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? "auto"
    : "smooth";
}
