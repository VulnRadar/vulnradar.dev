/**
 * Where the things that float over every page sit, in one place.
 *
 * The toast stack, the Ask AI launcher and the phone tab bar all pin to the
 * bottom of the viewport, and each used to carry its own idea of the others'
 * size: the toast viewport was `bottom-0 right-0` and landed beside (and on a
 * short page under) the launcher, which is how the owner found it. The numbers
 * live here so the shell, the chat and the toaster place themselves from the
 * same ones, and tests/lib/ui/overlay-offsets.test.ts can compute every
 * rectangle and fail on an overlap.
 */

/** Matches Tailwind's `sm` breakpoint: at or below it the layout is the phone one. */
export const PHONE_MAX_WIDTH = 639;

/** The Ask AI launcher: a 48px round icon button, `inset` px from the right edge and (on desktop) the bottom edge. */
export const CHAT_LAUNCHER = { size: 48, inset: 20 } as const;

/**
 * The root custom property the launcher publishes: its current `bottom`, as a
 * CSS length. The launcher rises above a footer and above a page's own action
 * bar, so the toast stack is placed from where it is now, not from where it
 * rests (the stack then covered it, at z-100).
 */
export const LAUNCHER_BOTTOM_VAR = "--vr-launcher-bottom";

/** The same, for a phone, where the launcher rides above the tab bar. */
export const LAUNCHER_BOTTOM_PHONE_VAR = "--vr-launcher-bottom-phone";

/** The phone tab bar's height, before the safe-area inset the bar adds under itself. */
export const TAB_BAR_HEIGHT = 64;

/**
 * Root property holding the room a toast stack must leave above the launcher:
 * 0 while the launcher is hidden (a toast is showing, and takes its place),
 * and the launcher's size plus the gap while the chat panel is open and the
 * launcher stays on screen as its close control.
 */
export const LAUNCHER_CLEAR_VAR = "--vr-launcher-clear";

/** Root attribute set while any toast is on screen: the closed launcher hides. */
export const TOAST_PRESENT_ATTR = "data-vr-toast";

/** Phones: clear space between the top of the tab bar and the launcher. */
export const PHONE_LAUNCHER_GAP = 16;

/** Clear space between a toast stack and whatever it stacks above. */
export const TOAST_GAP = 12;

/** Toast width on desktop; phones use the viewport width minus the side margin. */
export const TOAST_WIDTH = 380;

/** Phones: the stack's left and right margin. */
export const TOAST_SIDE_MARGIN = 12;

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function isPhoneWidth(viewportWidth: number): boolean {
  return viewportWidth <= PHONE_MAX_WIDTH;
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return (
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  );
}

/**
 * The resting `bottom` of the launcher: the inset on desktop, and above the
 * tab bar (safe-area inset excluded) on a phone.
 */
export function launcherRestingBottom(viewportWidth: number): number {
  return isPhoneWidth(viewportWidth)
    ? TAB_BAR_HEIGHT + PHONE_LAUNCHER_GAP
    : CHAT_LAUNCHER.inset;
}

/**
 * The launcher's box. `bottom` is its distance from the viewport's bottom
 * edge: the resting one unless a footer or an action bar has lifted it.
 */
export function chatLauncherRect(
  viewportWidth: number,
  viewportHeight: number,
  bottom: number = launcherRestingBottom(viewportWidth),
): Rect {
  const { size, inset } = CHAT_LAUNCHER;
  return {
    left: viewportWidth - inset - size,
    right: viewportWidth - inset,
    top: viewportHeight - bottom - size,
    bottom: viewportHeight - bottom,
  };
}

/** The phone tab bar's box (safe-area inset excluded), or null on desktop. */
export function tabBarRect(
  viewportWidth: number,
  viewportHeight: number,
): Rect | null {
  if (!isPhoneWidth(viewportWidth)) return null;
  return {
    left: 0,
    right: viewportWidth,
    top: viewportHeight - TAB_BAR_HEIGHT,
    bottom: viewportHeight,
  };
}

/**
 * The launcher's box while a toast is showing or not: null when a toast has
 * hidden it, so a hidden launcher reserves no space.
 */
export function shownLauncherRect(
  viewportWidth: number,
  viewportHeight: number,
  toastVisible: boolean,
  bottom?: number,
): Rect | null {
  return toastVisible
    ? null
    : chatLauncherRect(viewportWidth, viewportHeight, bottom);
}

/**
 * Distance from the viewport's bottom edge to the toast stack's bottom edge.
 * A showing toast takes the launcher's place (`launcherBottom` is where it is
 * now), unless the chat panel is open and the launcher stays on screen as its
 * close control, when the stack sits above it.
 */
export function toastBottomOffset(
  viewportWidth: number,
  launcherBottom: number = launcherRestingBottom(viewportWidth),
  panelOpen = false,
): number {
  return panelOpen
    ? launcherBottom + CHAT_LAUNCHER.size + TOAST_GAP
    : launcherBottom;
}

/** The toast stack's box for a stack `stackHeight` px tall. */
export function toastStackRect(
  viewportWidth: number,
  viewportHeight: number,
  stackHeight: number,
  launcherBottom: number = launcherRestingBottom(viewportWidth),
  panelOpen = false,
): Rect {
  const bottom =
    viewportHeight -
    toastBottomOffset(viewportWidth, launcherBottom, panelOpen);
  if (isPhoneWidth(viewportWidth)) {
    return {
      left: TOAST_SIDE_MARGIN,
      right: viewportWidth - TOAST_SIDE_MARGIN,
      top: bottom - stackHeight,
      bottom,
    };
  }
  const right = viewportWidth - CHAT_LAUNCHER.inset;
  return {
    left: right - TOAST_WIDTH,
    right,
    top: bottom - stackHeight,
    bottom,
  };
}

/**
 * The stack's bottom offsets as plain pixel numbers, for the toast viewport to
 * turn into CSS. The cookie notice's height (--vr-cookie-h) and the phone
 * safe-area inset are runtime values, so the viewport adds those in CSS.
 */
export const toastViewportMetrics = {
  bottomPhone: toastBottomOffset(PHONE_MAX_WIDTH),
  bottomDesktop: toastBottomOffset(PHONE_MAX_WIDTH + 1),
  right: CHAT_LAUNCHER.inset,
  /** The launcher's resting bottom, and the room above it the stack keeps. */
  launcherInset: CHAT_LAUNCHER.inset,
  /** Phones: the launcher's gap above the tab bar, which the CSS adds to the bar's own height. */
  launcherPhoneGap: PHONE_LAUNCHER_GAP,
  launcherClearance: CHAT_LAUNCHER.size + TOAST_GAP,
  side: TOAST_SIDE_MARGIN,
  width: TOAST_WIDTH,
} as const;
