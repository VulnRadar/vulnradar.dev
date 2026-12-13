import { PREFIX } from "@/lib/api/route-registry";
import {
  addCalendarMonths,
  currentSchedule,
  type Brownout,
  type DeprecationSchedule,
} from "@/lib/api/deprecation";

/**
 * The promise the page makes about v3, as a number the page and its test can
 * both read. The Sunset itself is CONFIG_API_V3_SUNSET, which the release
 * commit computes as DEPRECATED_AT plus this many calendar months; the test
 * holds the two together once the release sets them.
 */
export const V3_SUPPORT_MONTHS = 6;

/** The least a successor to v4 gets, counted from the day that successor launches. */
export const SUCCESSOR_MIN_MONTHS = 6;

const EXAMPLE_DEPRECATED_AT = "2026-11-01T00:00:00.000Z";

/** What a schedule looks like once the release sets it, for the page to format before then. */
export const EXAMPLE_SCHEDULE: DeprecationSchedule = {
  deprecatedAt: EXAMPLE_DEPRECATED_AT,
  sunset: addCalendarMonths(
    EXAMPLE_DEPRECATED_AT,
    V3_SUPPORT_MONTHS,
  ).toISOString(),
  brownouts: [],
};

export interface V3Window {
  /** False until the release sets the dates, and then no header carries them. */
  announced: boolean;
  /** UTC calendar day, YYYY-MM-DD. */
  deprecatedOn?: string;
  sunsetOn?: string;
  brownouts: readonly Brownout[];
}

function day(value: string): string | undefined {
  const time = Date.parse(value);
  return Number.isNaN(time)
    ? undefined
    : new Date(time).toISOString().slice(0, 10);
}

export function v3Window(
  schedule: DeprecationSchedule = currentSchedule(),
): V3Window {
  const deprecatedOn = day(schedule.deprecatedAt);
  return {
    announced: deprecatedOn !== undefined,
    deprecatedOn,
    sunsetOn: day(schedule.sunset),
    brownouts: deprecatedOn === undefined ? [] : schedule.brownouts,
  };
}

const V3 = PREFIX.V3;

/**
 * What each permanent URL is for. Keyed by the registry's template, and a test
 * fails for a permalink with no row here or a row for one that is gone, so the
 * list on the page is the registry's list.
 */
export const PERMALINK_NOTES: Readonly<Record<string, string>> = {
  [`${V3}/health`]: "Liveness and readiness for load balancers and containers.",
  [`${V3}/webhooks/stripe`]: "The endpoint registered with Stripe.",
  [`${V3}/account/unsubscribe`]:
    "The unsubscribe link in mail that has already been delivered.",
  [`${V3}/auth/discord/callback`]:
    "The redirect address registered with Discord.",
  [`${V3}/auth/oauth/:provider/callback`]:
    "The redirect address registered with each sign-in provider.",
  [`${V3}/auth/staff-oidc/callback`]:
    "The redirect address registered with a staff single sign-on provider.",
  [`${V3}/whoami-ip`]: "The address the server sees you coming from.",
  [`${V3}/avatar/:userId`]: "Avatar image addresses saved in profiles.",
  [`${V3}/badge/:token`]: "Badge images embedded in READMEs and pages.",
  [`${V3}/openapi.json`]:
    "The description of API v3, kept as a snapshot. The v4 document is a separate address.",
  "/api/version": "The API versions this server answers.",
  "/api/security-txt": "Served at the well-known security.txt address.",
  "/api/health":
    "The API versions in service, the retirement date of v3 and the current client releases.",
};
