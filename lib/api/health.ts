// The body of GET /api/health: which API versions this server speaks and which
// client releases are current, for a client deciding whether to warn its user.
//
// A client stays pinned to the API version it was built for and never switches
// on its own. What it does with this answer is warn: an upgrade is available,
// its release is below the minimum, or the API version it calls retires on a
// date. Moving to a newer API version is a new client release, not a runtime
// decision.
//
// Nothing about the server's own build is here: no app, engine, framework or
// dependency version, no commit. The engine version and the up-to-date verdict
// only help someone pick the advisories that apply to this server, and
// signed-in staff read them from GET /api/version. The release number itself
// is not hidden anywhere else (page footers print it, and so does
// GET /api/health/ready), so this answer leaving it out is about not growing the
// list, not about secrecy.

import {
  CONFIG_API_CURRENT_VERSION,
  CONFIG_API_SUPPORTED_VERSIONS,
} from "@/lib/config/config-values";
import { currentSchedule } from "@/lib/api/deprecation";
import CLIENT_VERSIONS from "./client-versions.json";

// The same per-IP budget as the other anonymous reads (public-scans), as a
// one-off gate: the answer is constant, so this only stops a loop from
// spending database writes.
export const HEALTH_RATE_LIMIT = { maxAttempts: 60, windowSeconds: 60 };

// Short, because `status` should not be stale for long, and long enough that a
// fleet of CLIs starting in CI is answered by a cache rather than the server.
export const HEALTH_MAX_AGE_SECONDS = 60;

export type ClientName = keyof typeof CLIENT_VERSIONS;

export interface HealthBody {
  status: "ok" | "degraded";
  api: {
    current: string;
    supported: string[];
    deprecated: { version: string; sunset: string }[];
  };
  clients: Record<ClientName, { minimum: string; latest: string }>;
}

/**
 * `databaseOk` is whether the route's one database round trip answered.
 * `degraded` is all a caller learns about a failure, and readiness is
 * GET /api/health/ready's job, not this one's.
 */
export function healthBody(databaseOk: boolean): HealthBody {
  const { deprecatedAt, sunset } = currentSchedule();
  return {
    status: databaseOk ? "ok" : "degraded",
    api: {
      current: CONFIG_API_CURRENT_VERSION,
      supported: [...CONFIG_API_SUPPORTED_VERSIONS],
      // Empty until the release commit fills in the v3 dates, like every
      // Deprecation and Sunset header.
      deprecated: deprecatedAt ? [{ version: "v3", sunset }] : [],
    },
    clients: CLIENT_VERSIONS,
  };
}
