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

export interface TourStep {
  /** The element to cut out of the scrim. Every step has one. */
  anchor: TourAnchor;
  title: string;
  body: string;
  /** Preferred side for the callout. Falls back to whichever side fits. */
  placement?: TourPlacement;
}

export interface TourDef extends TourRoute {
  /** What the tour is called in Profile and in the hint. */
  title: string;
  steps: readonly TourStep[];
}

/**
 * The scopes an API key can carry, read from the table the key form itself
 * renders rather than typed out.
 */
const API_KEY_SCOPE_LIST = ALL_API_KEY_SCOPES.join(", ");

const COPY: Record<TourId, { title: string; steps: readonly TourStep[] }> = {
  dashboard: {
    title: "Dashboard",
    steps: [
      {
        anchor: "scanUrlInput",
        title: "Type a host you are allowed to scan",
        body: "A bare domain is enough: example.com. The requests come from our servers against the live response, not from your browser, so pick something you own or have written permission to test.",
        placement: "bottom",
      },
      {
        anchor: "scanModes",
        title: "Pick how it reaches the target",
        body: `Quick runs up to ${TOTAL_CHECKS_LABEL} checks against the one URL you give it. Deep crawls the site first and hands you the page list to pick from. Bulk takes one URL per line.`,
        placement: "bottom",
      },
      {
        anchor: "scanPrivacy",
        title: "Options holds the private-scan switch",
        body: "Keep this scan private is in here, with screenshots, ports and the check families. Left off, the findings also land on the public page for that hostname. Switched on, the scan stays inside your account. It starts from your account default, which lives under Profile, Privacy.",
        placement: "bottom",
      },
      {
        anchor: "scanVerdict",
        title: "The verdict is the worst thing found",
        body: "Not an average and not a count. One critical outranks twenty lows, because that is the one that decides whether this deploys.",
        placement: "bottom",
      },
      {
        anchor: "findingRow",
        title: "Open a finding to see the proof",
        body: "Each one carries the bytes the check fired on and the config to change, so you can argue with it or fix it from the same screen.",
        placement: "right",
      },
      {
        anchor: "watchCard",
        title: "Watching a site is a scan that repeats itself",
        body: "Add a site here and it is scanned again on a schedule, so a new finding shows up without anyone remembering to run it.",
        placement: "left",
      },
    ],
  },
  "scan-result": {
    title: "A scan result",
    steps: [
      {
        anchor: "scanVerdict",
        title: "The verdict is the worst thing found",
        body: "Not an average and not a count. One critical outranks twenty lows. The glyph beside it repeats the verdict so the levels still separate without colour.",
        placement: "bottom",
      },
      {
        anchor: "findingRow",
        title: "A row opens the finding",
        body: "What fired, the bytes it fired on, why it matters and the config to change. Paste a check ID from a CI log into the search box above and you land on the same one.",
        placement: "right",
      },
      {
        anchor: "findingTriage",
        title: "Call a false positive a false positive",
        body: "Marking one takes it out of this scan's count and feeds the engine's own accuracy tracking, so the check gets tightened rather than ignored. Not applicable is the option beside it: real, but not yours to fix.",
        placement: "top",
      },
      {
        anchor: "findingRecheck",
        title: "Fixed it? Check just that finding",
        body: "Re-checking runs only this one check against the live page, so you learn whether the fix worked without scanning the whole site again.",
        placement: "top",
      },
      {
        anchor: "findingFix",
        title: "A snippet, not an explanation",
        body: "Config for the server you are actually running. Where a finding has more than one worked example, the buttons above the block switch between them.",
        placement: "top",
      },
      {
        anchor: "scanActions",
        title: "Share, export, run it again",
        body: "Everything you can do with the whole scan rather than one finding: hand it to someone on a revocable link, take it out in the export formats your plan allows, or run this exact configuration again.",
        placement: "bottom",
      },
    ],
  },
  history: {
    title: "History",
    steps: [
      {
        anchor: "historyTabs",
        title: "Several views over the same scans",
        body: "My History is one row per run. Assets is one row per host you have ever touched. Attack Surface narrows that to domains you have verified. Public Scans is what other people chose to publish.",
        placement: "bottom",
      },
      {
        anchor: "historySearch",
        title: "Filter by URL",
        body: "A substring match against the scanned URL. The pickers beside it stack with this rather than replacing it, so a filter set here survives sorting and narrowing by anything else.",
        placement: "bottom",
      },
      {
        anchor: "historyRow",
        title: "A row opens the whole report",
        body: "Not a summary of it. The findings, the evidence and the fix snippets are all still there, which is why a scan from three months ago is worth keeping.",
        placement: "bottom",
      },
      {
        anchor: "historyTags",
        title: "Tags live on the row",
        body: "Add one here and it shows up in the tag filter straight away. A tag sticks to the scan and survives a rescan, so the next run of the same URL lands in the same filter.",
        placement: "bottom",
      },
    ],
  },
  compare: {
    title: "Compare",
    steps: [
      {
        anchor: "compareHosts",
        title: "Grouped by host, because a diff needs two runs of one thing",
        body: "Only hosts you have scanned more than once have anything to diff. If this list is short, that is just how new the account is.",
        placement: "bottom",
      },
      {
        anchor: "compareHostRow",
        title: "Pick a host",
        body: "A host with exactly two scans has nothing to choose, so it goes straight to the result. Any other asks you for two of its runs next.",
        placement: "bottom",
      },
      {
        anchor: "comparePicker",
        title: "Tick two runs, then Compare",
        body: "The older of the two becomes the base automatically, so the diff always reads forwards in time.",
        placement: "top",
      },
      {
        anchor: "compareDiff",
        title: "New, fixed, unchanged",
        body: "It compares finding IDs, not rendered text, so fixed means fixed rather than worded differently this time. Unchanged is the list nobody looks at and the one that quietly grows.",
        placement: "top",
      },
    ],
  },
  schedules: {
    title: "Scheduled scans",
    steps: [
      {
        anchor: "schedulesForm",
        title: "A URL, a frequency, and it runs without you",
        body: "Results land in the same history you read by hand, and any active webhook is told. Faster frequencies are tied to the plan, and the form says which one a choice needs.",
        placement: "bottom",
      },
      {
        anchor: "schedulesList",
        title: "Pause instead of delete",
        body: "A paused schedule keeps its URL and its settings and just stops running, which is what you want while a host is being rebuilt.",
        placement: "top",
      },
    ],
  },
  webhooks: {
    title: "Alerts and webhooks",
    steps: [
      {
        anchor: "webhooksForm",
        title: "Any endpoint that accepts JSON",
        body: "Discord and Slack take the payload as it is. This is how a new finding reaches a channel instead of waiting for someone to open the app. Every delivery is signed so the receiver can check it came from us.",
        placement: "bottom",
      },
      {
        anchor: "webhooksList",
        title: "The signing secret is shown once",
        body: "It is not stored anywhere you can read it back. If you lose it, delete the webhook and make a new one.",
        placement: "top",
      },
    ],
  },
  "api-keys": {
    title: "API keys and developer tools",
    steps: [
      {
        anchor: "apiKeysCreate",
        title: "One key, one POST",
        body: `Keys are scoped, and the scopes are granted separately: ${API_KEY_SCOPE_LIST}. The response is the same JSON this dashboard renders, which is enough to fail a build when a new high shows up. The key is shown once, then stored hashed.`,
        placement: "bottom",
      },
      {
        anchor: "apiKeysList",
        title: "Rotate in place",
        body: "Rotating gives the key a new value and keeps its name, scopes and today's usage count, so the only thing to change in CI is the secret.",
        placement: "top",
      },
    ],
  },
  profile: {
    title: "Profile and settings",
    steps: [
      {
        anchor: "profileTabs",
        title: "Everything about the account is in this rail",
        body: "Security holds two-step sign-in and backup codes, Privacy decides whether scans are public by default, and the developer tools sit under Build with it.",
        placement: "right",
      },
      {
        anchor: "profilePanel",
        title: "Tours replay from General",
        body: "Every tour you can see is listed under General, with its state and a Replay button that starts it on its own page.",
        placement: "left",
      },
    ],
  },
  teams: {
    title: "Teams",
    steps: [
      {
        anchor: "teamsList",
        title: "A team is a shared scan list with roles",
        body: "Create one and invite by email. The role you give someone decides whether they can run a scan or only read one. How many teams you can own depends on the plan, and the list says so.",
        placement: "top",
      },
      {
        anchor: "teamsMembers",
        title: "Roles are changed here, one person at a time",
        body: "You can only hand out a role you hold yourself. Pending invitations sit in the same list until they are accepted or cancelled.",
        placement: "top",
      },
    ],
  },
  admin: {
    title: "Admin",
    steps: [
      {
        anchor: "adminNav",
        title: "Only the sections your role can act on",
        body: "The list is already filtered by permission, so a section that is missing is one you cannot change, not one that is broken. A dot beside a section means something there needs attention.",
        placement: "right",
      },
      {
        anchor: "adminContent",
        title: "Changes here touch other people's data",
        body: "Anything that clears, resets or overwrites asks first. Impersonation and the other staff actions are written to the audit log with your name on them.",
        placement: "left",
      },
    ],
  },
};

export const TOURS: readonly TourDef[] = TOUR_ROUTES.map((route) => ({
  ...route,
  ...COPY[route.id],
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
 * step would be skipped is not offered, so the Tour this page control and the
 * hint look at what is on screen rather than only at the URL.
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
