#!/usr/bin/env node
// After the 4.0.0 deploy: does the live host answer the way the release says?
// GET requests only, none of them signed in, so it is safe to run against
// production at any time (scripts/release/README.md, T0 step 4).
//
// - health, on the permalink, its v3 spelling and /api/health, and both
//   OpenAPI documents;
// - /api/version names v4 as current, still lists v3, and carries the v3
//   retirement dates;
// - a v3 alias of a v4 operation, and one of the documented session-only
//   routes, carry Deprecation, Sunset and Link, with the same dates;
// - the v3 spellings of the permalinks that moved in 4.0 point at the new
//   address with the same headers;
// - the permalinks, v4 itself and an undocumented internal
//   alias carry none of them;
// - the internal aliases answer like their internal targets;
// - every answer carries x-request-id, which only the app sets, so a missing
//   one means something in front of the app answered.
//
// Run: `node scripts/release/verify-live-host.mjs [origin]`
// (default https://vulnradar.dev).

import { isMain, reporter, send } from "./_http.mjs";

const BAD_KEY = { Authorization: "Bearer vr_live_x" };

/**
 * What each probe must answer. `deprecated` is false where no Deprecation or
 * Sunset may appear, true for a deprecated alias with no successor, and the
 * successor's path for an alias of a v4 operation.
 */
export const PROBES = [
  { path: "/api/health/ready", status: 200, deprecated: false },
  { path: "/api/v3/health", status: 200, deprecated: "/api/health/ready" },
  { path: "/api/health", status: 200, deprecated: false },
  {
    path: "/api/v3/openapi.json",
    status: 200,
    deprecated: "/api/v4/openapi.json",
    body: (b) => (b?.paths ? [] : ["no paths in the v3 document"]),
  },
  {
    path: "/api/v4/openapi.json",
    status: 200,
    deprecated: false,
    body: (b) => (b?.openapi ? [] : ["no openapi version in the v4 document"]),
  },
  { path: "/api/whoami-ip", status: 200, deprecated: false },
  { path: "/api/v3/whoami-ip", status: 200, deprecated: "/api/whoami-ip" },
  {
    path: "/api/v3/finding-types",
    status: 200,
    deprecated: "/api/v4/finding-types",
  },
  { path: "/api/v4/finding-types", status: 200, deprecated: false },
  { path: "/api/v3/config/client", status: 200, deprecated: false },
  { path: "/api/internal/config/client", status: 200, deprecated: false },
  { path: "/api/v3/billing/plan-limits", status: 200, deprecated: false },
  { path: "/api/internal/billing/plan-limits", status: 200, deprecated: false },
  // Documented in 3.9.1 and session-only now, so deprecated with no successor.
  { path: "/api/v3/public-scans", status: 200, deprecated: true },
  // A bad key gets past the middleware to the v4 handler, whose 401 comes back
  // through the alias with the headers on it.
  {
    path: "/api/v3/history",
    headers: BAD_KEY,
    status: 401,
    deprecated: "/api/v4/history",
  },
];

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The v3 retirement dates /api/version reports, or why they are unusable. */
export function versionProblems(body) {
  const api = body?.api;
  const problems = [];
  if (api?.current !== "v4") problems.push(`api.current is ${api?.current}`);
  for (const v of ["v3", "v4"]) {
    if (!api?.supported?.includes(v)) problems.push(`api.supported lacks ${v}`);
  }
  const dates = api?.deprecated?.v3;
  const from = Date.parse(dates?.deprecatedAt);
  const to = Date.parse(dates?.sunsetAt);
  if (Number.isNaN(from) || Number.isNaN(to)) {
    problems.push(
      `api.deprecated.v3 has no usable dates: ${JSON.stringify(dates)}`,
    );
  } else if (to <= from) {
    problems.push("the Sunset is not after the deprecation date");
  }
  return { problems, dates };
}

/** Why the Deprecation, Sunset and Link headers are wrong for `expect`. */
export function deprecationProblems(headers, expect, dates) {
  const deprecation = headers.get("deprecation");
  const sunset = headers.get("sunset");
  const link = headers.get("link") ?? "";
  if (expect === false) {
    return [
      ...(deprecation ? [`Deprecation ${deprecation}`] : []),
      ...(sunset ? [`Sunset ${sunset}`] : []),
    ].map((p) => `${p} on a URL that is not deprecated`);
  }
  const problems = [];
  const wantDeprecation = `@${Math.floor(Date.parse(dates?.deprecatedAt) / 1000)}`;
  if (deprecation !== wantDeprecation) {
    problems.push(`Deprecation ${deprecation}, expected ${wantDeprecation}`);
  }
  const sunsetTime = Date.parse(dates?.sunsetAt);
  const wantSunset = Number.isNaN(sunsetTime)
    ? null
    : new Date(sunsetTime).toUTCString();
  if (sunset !== wantSunset) {
    problems.push(`Sunset ${sunset}, expected ${wantSunset}`);
  }
  if (!link.includes('rel="deprecation"')) {
    problems.push(`no rel="deprecation" Link: ${link}`);
  }
  if (
    typeof expect === "string" &&
    !link.includes(`<${expect}>; rel="successor-version"`)
  ) {
    problems.push(`no successor-version Link to ${expect}: ${link}`);
  }
  return problems;
}

export async function verifyLiveHost(origin, fetchImpl = fetch) {
  const r = reporter();
  const get = (path, headers) =>
    send(new URL(path, origin), { headers, fetchImpl });
  const requestId = (res) =>
    res.headers.has("x-request-id") ? [] : ["no x-request-id"];

  const version = await get("/api/version");
  const { problems, dates } = versionProblems(parseJson(version.body));
  r.report(
    version.status === 200 && problems.length === 0,
    `GET /api/version: ${version.status}${problems.length ? `, ${problems.join("; ")}` : `, v4 current, v3 deprecated ${dates.deprecatedAt}, sunset ${dates.sunsetAt}`}`,
  );
  const versionHeaders = [
    ...requestId(version),
    ...deprecationProblems(version.headers, false, dates),
  ];
  r.report(
    versionHeaders.length === 0,
    `GET /api/version headers${versionHeaders.length ? `: ${versionHeaders.join("; ")}` : ""}`,
  );

  for (const probe of PROBES) {
    const res = await get(probe.path, probe.headers);
    const issues = [
      ...(res.status === probe.status
        ? []
        : [`status ${res.status}, expected ${probe.status}`]),
      ...(probe.body ? probe.body(parseJson(res.body)) : []),
      ...deprecationProblems(res.headers, probe.deprecated, dates),
      ...requestId(res),
    ];
    r.report(
      issues.length === 0,
      `GET ${probe.path}${probe.headers ? " (bad key)" : ""}: ${issues.length ? issues.join("; ") : res.status}`,
    );
  }
  return r;
}

if (isMain(import.meta.url)) {
  const origin = process.argv[2] ?? "https://vulnradar.dev";
  verifyLiveHost(origin).then(
    ({ failures }) => {
      if (failures.length > 0) {
        console.error(`${failures.length} check(s) failed against ${origin}`);
        process.exit(1);
      }
      console.log(`every check passed against ${origin}`);
    },
    (err) => {
      console.error(err);
      process.exit(1);
    },
  );
}
