const FOCUSABLE =
  'a[href], button, textarea, input, select, [tabindex]:not([tabindex="-1"])';

function tabStops(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) =>
      !el.hasAttribute("disabled") &&
      el.tabIndex >= 0 &&
      !el.closest('[hidden], [aria-hidden="true"]'),
  );
}

/**
 * Keeps Tab inside `container` while the full-screen sheet is open.
 *
 * Called from a document-level keydown, not from a handler on the sheet: a tap
 * on a patch of the sheet that takes no focus leaves the focus on <body>, and a
 * handler on the sheet never hears the next Tab, which then walks off into the
 * page the sheet is covering. Returns true when it moved the focus.
 */
export function trapTabKey(
  event: Pick<KeyboardEvent, "key" | "shiftKey" | "preventDefault">,
  container: HTMLElement,
): boolean {
  if (event.key !== "Tab") return false;
  const stops = tabStops(container);
  if (stops.length === 0) {
    event.preventDefault();
    container.focus();
    return true;
  }
  const first = stops[0];
  const last = stops[stops.length - 1];
  const active = document.activeElement;
  const inside = !!active && container.contains(active);

  if (event.shiftKey && (!inside || active === first || active === container)) {
    event.preventDefault();
    last.focus();
    return true;
  }
  if (!event.shiftKey && (!inside || active === last)) {
    event.preventDefault();
    first.focus();
    return true;
  }
  return false;
}
