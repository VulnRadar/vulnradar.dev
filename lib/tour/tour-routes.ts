import { ROUTES } from "@/lib/config/client-constants";

/**
 * Which tour belongs to which page, and nothing else about it.
 *
 * This is the small half of the tour's data. The step copy lives in steps.ts
 * and is loaded only when a tour actually runs; everything that has to decide
 * whether a page HAS a tour (the root layout's mount, the header's menu item,
 * the profile list) reads this instead, so none of them pulls the copy into a
 * chunk it does not need. tests/components/shared/lazy-mounts.test.ts keeps
 * steps.ts out of the layout graph.
 *
 * The order is the order a page picks in: the first tour whose route matches
 * and which has something on screen to point at wins. A finished scan on the
 * dashboard therefore offers the scan-result tour, and the dashboard tour
 * only while there is no result to talk about.
 */

export const TOUR_IDS = [
  "scan-result",
  "dashboard",
  "history",
  "compare",
  "schedules",
  "webhooks",
  "api-keys",
  "profile",
  "teams",
  "admin",
] as const;

export type TourId = (typeof TOUR_IDS)[number];

export interface TourRoute {
  id: TourId;
  /**
   * Where the tour lives, in the form matchesRoute reads: a path, optionally
   * with the query params that must be present. The first entry is also where
   * "Replay" from Profile sends the person.
   */
  routes: readonly string[];
  /** Only offered to staff, by the same check the Admin nav link uses. */
  staffOnly?: boolean;
  /**
   * Starts by itself on first sign-in. Exactly one tour has this, and it is
   * gated on users.onboarding_completed, never on a page visit.
   */
  autoStart?: boolean;
}

const DEVELOPER = `${ROUTES.PROFILE}?tab=developer`;

export const TOUR_ROUTES: readonly TourRoute[] = [
  { id: "scan-result", routes: [ROUTES.DASHBOARD, ROUTES.HISTORY] },
  { id: "dashboard", routes: [ROUTES.DASHBOARD], autoStart: true },
  { id: "history", routes: [ROUTES.HISTORY] },
  { id: "compare", routes: [ROUTES.COMPARE] },
  { id: "schedules", routes: [`${DEVELOPER}&dtab=schedules`] },
  { id: "webhooks", routes: [`${DEVELOPER}&dtab=webhooks`] },
  // Matches every developer sub-tab, because the default one has no dtab in
  // its URL. It is listed after the other two, and its anchors only exist on
  // its own sub-tab, so a pick that looks at the page still lands correctly.
  { id: "api-keys", routes: [DEVELOPER] },
  { id: "profile", routes: [ROUTES.PROFILE] },
  { id: "teams", routes: [ROUTES.TEAMS] },
  { id: "admin", routes: [ROUTES.ADMIN], staffOnly: true },
];

/**
 * Does the current location satisfy a declared route?
 *
 * Path equality plus every query param the route declares. Params the route
 * does not mention are ignored, so "/profile?tab=developer" still matches when
 * the page has also written "?dtab=webhooks" of its own. The route says what
 * the tour needs, not what the URL is allowed to contain.
 */
export function matchesRoute(
  route: string,
  pathname: string,
  search: URLSearchParams,
): boolean {
  const [path, query] = route.split("?");
  if (path !== pathname) return false;
  if (!query) return true;
  const required = new URLSearchParams(query);
  for (const [key, value] of required) {
    if (search.get(key) !== value) return false;
  }
  return true;
}

export function tourVisibleTo(entry: TourRoute, isStaff: boolean): boolean {
  return !entry.staffOnly || isStaff;
}

/** The tours this location declares, in pick order. Route only, no DOM. */
export function toursForLocation(
  pathname: string,
  search: string,
  isStaff: boolean,
): TourRoute[] {
  const params = new URLSearchParams(search);
  return TOUR_ROUTES.filter(
    (entry) =>
      tourVisibleTo(entry, isStaff) &&
      entry.routes.some((route) => matchesRoute(route, pathname, params)),
  );
}

export function tourRouteById(id: string): TourRoute | undefined {
  return TOUR_ROUTES.find((entry) => entry.id === id);
}
