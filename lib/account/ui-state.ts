/**
 * users.ui_state: which tours a person finished or dismissed, which tour
 * hints they have seen, and whether they closed the getting-started list.
 * Kept on the account so it follows them to another device.
 *
 * The shape is closed and small on purpose. It is written from the browser,
 * one change at a time, so anything outside it is refused before it reaches
 * the database rather than stored and ignored. No database import: the
 * route, /auth/me and the components that read it all use this one module.
 */

export type TourState = "done" | "dismissed";

export interface UiState {
  tours: Record<string, TourState>;
  tourHints: Record<string, true>;
  checklistDismissed: boolean;
}

export const TOUR_ID_PATTERN = /^[a-z][a-z0-9-]{1,40}$/;
export const TOUR_STATES: readonly TourState[] = ["done", "dismissed"];
/** Per map, so neither the tours nor the hints can grow without limit. */
export const MAX_UI_STATE_TOURS = 40;
export const MAX_UI_STATE_BYTES = 4096;

export const EMPTY_UI_STATE: Readonly<UiState> = Object.freeze({
  tours: {},
  tourHints: {},
  checklistDismissed: false,
});

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isTourId(value: unknown): value is string {
  return typeof value === "string" && TOUR_ID_PATTERN.test(value);
}

function isTourState(value: unknown): value is TourState {
  return (TOUR_STATES as readonly unknown[]).includes(value);
}

function serializedBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

/**
 * The state, or null when the value is not one. A missing key takes its
 * default, because the column starts as `{}`; an unknown key, a bad tour id,
 * a value outside the enum or a state over the limits is not a UI state.
 */
export function parseUiState(value: unknown): UiState | null {
  if (!isPlainObject(value)) return null;
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(EMPTY_UI_STATE, key)) return null;
  }
  const tours = value.tours ?? {};
  const tourHints = value.tourHints ?? {};
  const checklistDismissed = value.checklistDismissed ?? false;
  if (!isPlainObject(tours) || !isPlainObject(tourHints)) return null;
  if (typeof checklistDismissed !== "boolean") return null;

  const tourEntries = Object.entries(tours);
  const hintEntries = Object.entries(tourHints);
  if (
    tourEntries.length > MAX_UI_STATE_TOURS ||
    hintEntries.length > MAX_UI_STATE_TOURS
  ) {
    return null;
  }
  if (!tourEntries.every(([id, state]) => isTourId(id) && isTourState(state)))
    return null;
  if (!hintEntries.every(([id, seen]) => isTourId(id) && seen === true))
    return null;

  const state: UiState = {
    tours: Object.fromEntries(tourEntries) as Record<string, TourState>,
    tourHints: Object.fromEntries(hintEntries) as Record<string, true>,
    checklistDismissed,
  };
  return serializedBytes(state) <= MAX_UI_STATE_BYTES ? state : null;
}

/** What to show for a stored value: the state, or the empty one if it is not valid. */
export function readUiState(stored: unknown): UiState {
  return (
    parseUiState(stored) ?? {
      tours: {},
      tourHints: {},
      checklistDismissed: false,
    }
  );
}

/** One change, the only thing PATCH accepts. */
export type UiStateChange =
  | { kind: "tour"; tour: string; state: TourState }
  | { kind: "tourHint"; tour: string }
  | { kind: "checklistDismissed"; value: boolean };

/**
 * A PATCH body as exactly one change: `{ tour, state }`, `{ tourHint }` or
 * `{ checklistDismissed }`. Any other key, a second change in the same body,
 * a bad tour id or a state outside the enum is refused with the reason.
 */
export function parseUiStateChange(
  body: Record<string, unknown>,
): { ok: true; change: UiStateChange } | { ok: false; error: string } {
  const keys = Object.keys(body).sort().join(",");
  if (keys === "state,tour") {
    if (!isTourId(body.tour)) return { ok: false, error: "Unknown tour." };
    if (!isTourState(body.state)) {
      return { ok: false, error: "state must be done or dismissed." };
    }
    return {
      ok: true,
      change: { kind: "tour", tour: body.tour, state: body.state },
    };
  }
  if (keys === "tourHint") {
    if (!isTourId(body.tourHint)) return { ok: false, error: "Unknown tour." };
    return { ok: true, change: { kind: "tourHint", tour: body.tourHint } };
  }
  if (keys === "checklistDismissed") {
    if (typeof body.checklistDismissed !== "boolean") {
      return { ok: false, error: "checklistDismissed must be a boolean." };
    }
    return {
      ok: true,
      change: { kind: "checklistDismissed", value: body.checklistDismissed },
    };
  }
  return {
    ok: false,
    error:
      "Send one change: { tour, state }, { tourHint } or { checklistDismissed }.",
  };
}
