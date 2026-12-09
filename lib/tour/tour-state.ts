import { EMPTY_UI_STATE, type UiState } from "@/lib/account/ui-state";
import { API } from "@/lib/config/client-constants";
import type { TourId, TourRoute } from "./tour-routes";

/**
 * What the account remembers about its tours, read from me.uiState (so no
 * request of its own) and written through API.ACCOUNT_UI_STATE.
 */

export type TourStatus = "done" | "dismissed" | "not-started";

type UiStateLike = Pick<UiState, "tours" | "tourHints"> | null | undefined;

export function tourStatus(ui: UiStateLike, id: TourId): TourStatus {
  return (ui ?? EMPTY_UI_STATE).tours[id] ?? "not-started";
}

/**
 * Whether the one-time hint for this tour is still owed. It is not once the
 * hint was answered, and not once the tour itself was finished or dismissed
 * (a person who started it from the menu has already been told).
 */
export function hintPending(ui: UiStateLike, id: TourId): boolean {
  const state = ui ?? EMPTY_UI_STATE;
  return state.tours[id] === undefined && state.tourHints[id] !== true;
}

/**
 * Whether this tour runs by itself for this account right now: the tour that
 * is flagged autoStart, on first sign-in (the onboarding flag the API route
 * writes), and not already recorded as finished.
 */
export function startsByItself(
  entry: TourRoute,
  onboardingCompleted: boolean,
  ui: UiStateLike,
): boolean {
  return (
    entry.autoStart === true &&
    !onboardingCompleted &&
    tourStatus(ui, entry.id) === "not-started"
  );
}

export type UiStatePatch =
  { tour: TourId; state: "done" | "dismissed" } | { tourHint: TourId };

/**
 * Records one change. Resolves false rather than throwing: a failed write
 * means the tour or hint offers itself again next time, which is a far better
 * failure than a reader who cannot get out because the network blipped.
 */
export async function saveUiState(patch: UiStatePatch): Promise<boolean> {
  try {
    const res = await fetch(API.ACCOUNT_UI_STATE, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    return res.ok;
  } catch {
    return false;
  }
}
