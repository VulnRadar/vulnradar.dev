import { groupNumbers } from "@/lib/i18n/format";
import {
  ALL_API_KEY_SCOPES,
  TOTAL_CHECKS_LABEL,
} from "@/lib/config/client-constants";
import { resolveAnchor, type TourAnchor } from "./anchors";
import type { TourPlacement } from "./placement";
import {
  matchesRoute,
  TOUR_ROUTES,
  tourVisibleTo,
  type TourId,
  type TourRoute,
} from "./tour-routes";

/**
 * The page tours, as data.
 *
 * Each page that earns one has its own, at most MAX_TOUR_STEPS long. The old
 * single walkthrough ran about fifty steps across six pages and had to ask the
 * reader to do things (type a host, press Scan) so that the next step had
 * something to point at. These do not ask for anything: a step points at what
 * is on the page right now, and a step whose target is not on screen (an empty
 * state, a plan-gated control, the phone layout, a staff-only control) is
 * skipped rather than pointed at nothing.
 *
 * The rule for adding a step: if it would still make sense as a sentence in
 * the docs, it does not belong here. A step earns its place by saying
 * something the label on the control does not. Numbers that are facts about the
 * product (how many checks, which scopes) come from the constants the product
 * reads, because a number typed into a sentence goes stale silently.
 *
 * No JSX and no React import, on purpose: tests/lib/tour/steps.test.ts reads
 * this in a plain node environment to check every anchor against the source
 * tree. And never imported from the root layout's graph, which would put every
 * line of this copy in the entry chunk of every route (tour-routes.ts is what
 * the layout reads).
 */

export const MAX_TOUR_STEPS = 6;

/**
 * A step is where it points and where its callout sits. What it says is in
 * lib/i18n/messages/<locale>/tour.json, under `step.<tour id>.<anchor>`
 * (title and body), and what a tour is called is `title.<tour id>`. An anchor
 * appears once per tour, so it is the step's name.
 */
export interface TourStep {
  /** The element to cut out of the scrim. Every step has one. */
  anchor: TourAnchor;
  /** Preferred side for the callout. Falls back to whichever side fits. */
  placement?: TourPlacement;
}

export interface TourDef extends TourRoute {
  steps: readonly TourStep[];
}

/**
 * The facts the copy names, handed to every step's message. They come from the
 * constants the product reads (the number of checks, the scopes the key form
 * renders) because a number typed into a sentence goes stale silently, and a
 * message that does not use one ignores it.
 */
export const tourValues = (locale: string) => ({
  checks: groupNumbers(TOTAL_CHECKS_LABEL, locale),
  scopes: ALL_API_KEY_SCOPES.join(", "),
});

const STEPS: Record<TourId, readonly TourStep[]> = {
  dashboard: [
    { anchor: "scanUrlInput", placement: "bottom" },
    { anchor: "scanModes", placement: "bottom" },
    { anchor: "scanPrivacy", placement: "bottom" },
    { anchor: "scanVerdict", placement: "bottom" },
    { anchor: "findingRow", placement: "right" },
    { anchor: "watchCard", placement: "left" },
  ],
  "scan-result": [
    { anchor: "scanVerdict", placement: "bottom" },
    { anchor: "findingRow", placement: "right" },
    { anchor: "findingTriage", placement: "top" },
    { anchor: "findingRecheck", placement: "top" },
    { anchor: "findingFix", placement: "top" },
    { anchor: "scanActions", placement: "bottom" },
  ],
  history: [
    { anchor: "historyTabs", placement: "bottom" },
    { anchor: "historySearch", placement: "bottom" },
    { anchor: "historyRow", placement: "bottom" },
    { anchor: "historyTags", placement: "bottom" },
  ],
  compare: [
    { anchor: "compareHosts", placement: "bottom" },
    { anchor: "compareHostRow", placement: "bottom" },
    { anchor: "comparePicker", placement: "top" },
    { anchor: "compareDiff", placement: "top" },
  ],
  schedules: [
    { anchor: "schedulesForm", placement: "bottom" },
    { anchor: "schedulesList", placement: "top" },
  ],
  webhooks: [
    { anchor: "webhooksForm", placement: "bottom" },
    { anchor: "webhooksList", placement: "top" },
  ],
  "api-keys": [
    { anchor: "apiKeysCreate", placement: "bottom" },
    { anchor: "apiKeysList", placement: "top" },
  ],
  profile: [
    { anchor: "profileTabs", placement: "right" },
    { anchor: "profilePanel", placement: "left" },
  ],
  teams: [
    { anchor: "teamsList", placement: "top" },
    { anchor: "teamsMembers", placement: "top" },
  ],
  admin: [
    { anchor: "adminNav", placement: "right" },
    { anchor: "adminContent", placement: "left" },
  ],
};

export const TOURS: readonly TourDef[] = TOUR_ROUTES.map((route) => ({
  ...route,
  steps: STEPS[route.id],
}));

export function tourById(id: string): TourDef | undefined {
  return TOURS.find((tour) => tour.id === id);
}

/**
 * The index of the nearest step in `dir` from `from` whose target is on screen
 * right now, or -1. This is how a step with no target is skipped: it is never
 * landed on, so the callout never waits on nothing.
 */
export function nextLiveStep(tour: TourDef, from: number, dir: 1 | -1): number {
  for (let i = from + dir; i >= 0 && i < tour.steps.length; i += dir) {
    if (resolveAnchor(tour.steps[i].anchor) !== null) return i;
  }
  return -1;
}

/** Indices of the steps that have a target on screen, plus `keep` if given. */
export function liveSteps(tour: TourDef, keep?: number): number[] {
  return tour.steps
    .map((step, i) => (i === keep || resolveAnchor(step.anchor) ? i : -1))
    .filter((i) => i >= 0);
}

/** Does any step of this tour have something on screen to point at right now? */
export function tourHasTarget(tour: TourDef): boolean {
  return tour.steps.some((step) => resolveAnchor(step.anchor) !== null);
}

/**
 * The tour a page offers, or null.
 *
 * Route first, then (when `needsTarget`) the page itself: a tour whose every
 * step would be skipped is not offered, so the Tour this page control looks
 * at what is on screen rather than only at the URL.
 */
export function pickTour(
  pathname: string,
  search: string,
  isStaff: boolean,
  needsTarget: boolean,
): TourDef | null {
  const params = new URLSearchParams(search);
  return (
    TOURS.find(
      (tour) =>
        tourVisibleTo(tour, isStaff) &&
        tour.routes.some((route) => matchesRoute(route, pathname, params)) &&
        (!needsTarget || tourHasTarget(tour)),
    ) ?? null
  );
}
