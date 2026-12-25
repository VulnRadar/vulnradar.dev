import { NextResponse } from "next/server";
import {
  APP_VERSION,
  ENGINE_VERSION,
  RELEASES_URL,
} from "@/lib/config/constants";
import {
  CONFIG_API_CURRENT_VERSION,
  CONFIG_API_SUPPORTED_VERSIONS,
  CONFIG_API_V3_DEPRECATED_AT,
  CONFIG_API_V3_SUNSET,
} from "@/lib/config/config-values";
import { compareVersions } from "@/lib/updater/version-compare";
import { fetchLatestRelease } from "@/lib/updater/github-release";
import { parseSemver } from "@/lib/updater/semver";
import { requireStaff } from "@/lib/auth/authorization";

/**
 * lib/updater/github-release.ts was extracted specifically so this route and
 * the admin updater routes would stop each doing their own GitHub fetch with
 * their own assumptions about the JSON shape. This route kept its copy anyway
 * and the two had already drifted on timeout (5s vs 10s), on caching, and on
 * how the release URL is derived. It now shares the module, passing the
 * caching and timeout it needs. This endpoint is public and nothing in the web
 * app calls it: its callers are the browser extension and self-hosters checking
 * their install, any number of whom can arrive at once, so it caches for an
 * hour rather than spending a GitHub rate-limit slot per request.
 *
 * The engine version and the up-to-date or behind verdict go to signed-in
 * staff only, as does the exact `current` this route answers with. Anyone
 * else could use the verdict to see which published advisories this server
 * has not picked up, and the update check staff need lives in the admin
 * Updater, which reads its own route. This route is not what keeps the release
 * number private: it is printed in every page footer and by GET /api/health/ready.
 * Clients that want to know which API versions to call use GET /api/health
 * instead.
 */
const VERSION_CHECK_CACHE_SECONDS = 3600;
const VERSION_CHECK_TIMEOUT_MS = 5000;

/**
 * Which API versions this server speaks, for a client deciding what to call.
 * A missing block means a server older than 4.0.0. Built from constants alone
 * so that it is present on all three answers below: a client needs it just as
 * much when GitHub is unreachable. `deprecated` stays empty until the release
 * fills in the v3 retirement dates, rather than reporting empty strings as
 * dates.
 */
const API_VERSIONS = {
  current: CONFIG_API_CURRENT_VERSION,
  supported: CONFIG_API_SUPPORTED_VERSIONS,
  deprecated: CONFIG_API_V3_DEPRECATED_AT
    ? {
        v3: {
          deprecatedAt: CONFIG_API_V3_DEPRECATED_AT,
          sunsetAt: CONFIG_API_V3_SUNSET,
        },
      }
    : {},
};

/**
 * The answer for anyone who is not signed-in staff. Every key the shipped
 * clients read is here: the Python SDK (4.0.0 included) raises without a
 * string `current` and the extension prints it, so it carries the release line
 * (4) rather than the release. Neither can go while those versions are in use.
 */
const PUBLIC_ANSWER = {
  current: String(parseSemver(APP_VERSION).core[0]),
  engine: null,
  api: API_VERSIONS,
  latest: null,
  status: "unknown",
  message: "Sign in as staff to compare this server with the latest release.",
  release_url: RELEASES_URL,
};

async function isStaff(): Promise<boolean> {
  try {
    return (await requireStaff()) !== null;
  } catch {
    // The route stays up through maintenance and a database outage, where the
    // session lookup throws; that caller gets the public answer.
    return false;
  }
}

export async function GET() {
  if (!(await isStaff())) return NextResponse.json(PUBLIC_ANSWER);
  const res = await staffAnswer();
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}

async function staffAnswer() {
  try {
    const release = await fetchLatestRelease({
      revalidateSeconds: VERSION_CHECK_CACHE_SECONDS,
      timeoutMs: VERSION_CHECK_TIMEOUT_MS,
    });

    if (!release) {
      return NextResponse.json({
        current: APP_VERSION,
        engine: ENGINE_VERSION,
        api: API_VERSIONS,
        latest: null,
        status: "unknown",
        message: "Could not check for updates right now.",
        release_url: RELEASES_URL,
      });
    }

    const { status, message } = compareVersions(APP_VERSION, release.version);

    return NextResponse.json({
      current: APP_VERSION,
      engine: ENGINE_VERSION,
      api: API_VERSIONS,
      latest: release.version,
      status,
      message,
      release_url: release.htmlUrl,
    });
  } catch {
    return NextResponse.json({
      current: APP_VERSION,
      engine: ENGINE_VERSION,
      api: API_VERSIONS,
      latest: null,
      status: "unknown",
      message: "Could not check for updates. Are you offline?",
      release_url: RELEASES_URL,
    });
  }
}
