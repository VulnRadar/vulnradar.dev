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
  "/api/health/ready":
    "Readiness for load balancers and containers: 200 or 503.",
  "/api/webhooks/stripe": "The endpoint registered with Stripe.",
  "/api/account/unsubscribe": "The unsubscribe link in the mail we send.",
  "/api/auth/discord/callback":
    "The Discord connect redirect address, registered with Discord.",
  "/api/auth/oauth/:provider/callback":
    "The sign-in redirect address registered with each sign-in provider.",
  "/api/auth/staff-oidc/callback":
    "The redirect address registered with a staff single sign-on provider.",
  "/api/whoami-ip": "The address the server sees you coming from.",
  "/api/avatar/:userId": "Avatar image addresses saved in profiles.",
  "/api/badge/:token": "Badge images embedded in READMEs and pages.",
  "/api/version": "The API versions this server answers.",
  "/api/security-txt": "Served at the well-known security.txt address.",
  "/api/health":
    "The API versions in service, the retirement date of v3 and the current client releases.",
};

/**
 * What a self-hoster or integrator changes for each v3 address that moved in
 * 4.0. Keyed by the V3_PERMALINKS template, held to that list by a test.
 */
export const MOVED_NOTES: Readonly<Record<string, string>> = {
  [`${V3}/health`]:
    "Your own health check, if you wrote one. The image and compose file already use the new one.",
  [`${V3}/webhooks/stripe`]:
    "The endpoint URL in the Stripe dashboard. The signing secret stays the same.",
  [`${V3}/account/unsubscribe`]:
    "Nothing. Mail sent from 4.0.0 on carries the new link, and older mail keeps working until v3 retires.",
  [`${V3}/auth/discord/callback`]:
    "The redirect URI in the Discord developer portal.",
  [`${V3}/auth/oauth/:provider/callback`]:
    "The redirect URI in the GitHub OAuth app and the Discord developer portal.",
  [`${V3}/auth/staff-oidc/callback`]:
    "The redirect URI registered with your staff identity provider.",
  [`${V3}/whoami-ip`]:
    "NEXT_PUBLIC_IPV4_ECHO_URL, and the proxy on the IPv4-only host if it names the path.",
  [`${V3}/avatar/:userId`]:
    "Nothing. Stored avatar addresses are rewritten when 4.0.0 first boots.",
  [`${V3}/badge/:token`]:
    "The badge snippet in your README or page: copy it again from the badge builder.",
  [`${V3}/openapi.json`]:
    "A tool that imported the v3 document by URL: import the v4 document instead.",
};
