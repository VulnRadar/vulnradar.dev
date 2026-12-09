import type { MeResponse } from "@/components/providers/auth-provider";
import {
  TOUR_ROUTES,
  matchesRoute,
  tourVisibleTo,
  type TourRoute,
} from "@/lib/tour/tour-routes";
import { hintPending, startsByItself } from "@/lib/tour/tour-state";

/**
 * Is the terms gate standing in front of the app right now?
 *
 * components/auth/tos-gate.tsx owns this decision and this mirrors the two
 * comparisons it makes. It is duplicated rather than shared because the gate
 * expresses its answer as a rendered blur over `children`, and the tour is not
 * one of its children: it is a sibling in the root layout, mounted there so it
 * can survive a navigation. Without this check a brand-new account gets the
 * terms modal and the tour overlay stacked on each other at first sign-in,
 * with the tour on top telling them to type a URL into a form the gate has
 * deliberately made unreachable.
 */
export function termsGateOpen(
  me: Pick<MeResponse, "tosAcceptedAt" | "termsUpdatedAt">,
): boolean {
  if (!me.tosAcceptedAt) return true;
  if (!me.termsUpdatedAt) return false;
  return new Date(me.tosAcceptedAt) < new Date(me.termsUpdatedAt);
}

/**
 * Whether the tour's code is worth loading for this account right now.
 *
 * Signed in and clear of every modal that blocks the app on its own, then
 * either the account has never seen the tour or this tab has one half
 * finished. The signed-in half also covers the stale case: a session left
 * behind by a sign-out must not pull the tour's chunk down for whoever uses
 * the browser next.
 *
 * Two modals count as blocking. The terms gate, above, and the backup-code
 * reminder (components/shared/backup-codes-modal.tsx), which opens on any app
 * route for an account whose stored codes cannot be verified and inerts the
 * page behind it. The tour's spotlight sits above both (z-90 and z-100 against
 * the modal's z-50), so a tour that started anyway would draw its instructions
 * on top of a dialog and point at controls the dialog had made unreachable.
 * Waiting is the whole fix: rotating the codes flips the flag and the tour
 * starts on the next /auth/me.
 */
export function tourWanted(
  me:
    (GateAccount & Pick<MeResponse, "onboardingCompleted">) | null | undefined,
  resumable: boolean,
): boolean {
  if (!tourMayShow(me)) return false;
  return me?.onboardingCompleted === false || resumable;
}

type GateAccount = Pick<
  MeResponse,
  "userId" | "tosAcceptedAt" | "termsUpdatedAt" | "backupCodesInvalid"
>;

/** Signed in and clear of every modal that blocks the app on its own. */
export function tourMayShow(me: GateAccount | null | undefined): boolean {
  if (!me?.userId) return false;
  if (termsGateOpen(me)) return false;
  return !me.backupCodesInvalid;
}

type TourAccount = GateAccount &
  Pick<MeResponse, "onboardingCompleted" | "uiState">;

/**
 * The tour that starts by itself, if one does: only the flagged one, only
 * while onboarding is not completed, only on its own page, and never one the
 * account already finished or dismissed. Starting any other tour is always the
 * person's own act.
 */
export function autoStartTour(
  me: TourAccount | null | undefined,
  pathname: string,
  search: string,
  isStaff: boolean,
): TourRoute | null {
  if (!me || !tourMayShow(me)) return null;
  const params = new URLSearchParams(search);
  return (
    TOUR_ROUTES.find(
      (entry) =>
        tourVisibleTo(entry, isStaff) &&
        startsByItself(entry, me.onboardingCompleted, me.uiState) &&
        entry.routes.some((route) => matchesRoute(route, pathname, params)),
    ) ?? null
  );
}

/**
 * Whether this page may owe the person a hint: a tour is declared for the
 * path, its hint has not been answered and it has not been done, and it is not
 * the one about to start on its own. Path only, because this runs in the
 * layout where the query string is not read; the hint itself checks the page.
 */
export function hintMayShow(
  me: TourAccount | null | undefined,
  pathname: string,
  isStaff: boolean,
): boolean {
  if (!me || !tourMayShow(me)) return false;
  return TOUR_ROUTES.some(
    (entry) =>
      tourVisibleTo(entry, isStaff) &&
      entry.routes.some((route) => route.split("?")[0] === pathname) &&
      hintPending(me.uiState, entry.id) &&
      !startsByItself(entry, me.onboardingCompleted, me.uiState),
  );
}
