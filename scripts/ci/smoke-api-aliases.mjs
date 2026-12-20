#!/usr/bin/env node
// Run by the Self-host smoke test job in .github/workflows/ci.yml against the
// image it booted on an empty database. It proves at the HTTP level what the
// unit tests can only prove of the parts: the v3 aliases, the permalinks that
// never move and the v4 prefix answer the way the 4.0.0 design says, through
// the real middleware, the real rewrites and the real handlers.
//
// The container runs as deployed, behind no TLS terminator, and the app
// redirects plain HTTP, so every request but the health probe says it
// arrived over TLS (X-Forwarded-Proto: https), and every write that must get
// past the Origin check sends this server's own origin. The database is empty,
// so nothing can sign in: everything asserted is what a caller without a
// valid credential sees.
//
// Run: `node scripts/ci/smoke-api-aliases.mjs [baseUrl]`
// (default http://localhost:3000).

import { pathToFileURL } from "node:url";
import { headerValues, request } from "./next16-runtime-probes.mjs";

const JSON_TYPE = { "Content-Type": "application/json" };
const BAD_KEY = "vr_live_x";
const FOREIGN = "https://evil.example";

/**
 * Operations of the served v3 document that keep working after the Sunset.
 * /health is not one: it moved to /api/health/ready and retires with v3.
 */
const PERMANENT_V3_PATHS = new Set(["/finding-types"]);
const OPERATIONS = new Set([
  "get",
  "put",
  "post",
  "delete",
  "patch",
  "head",
  "options",
  "trace",
]);

function parseJson(res) {
  try {
    return JSON.parse(res.body);
  } catch {
    return undefined;
  }
}

const isJson = (res) =>
  String(res.headers["content-type"] ?? "").startsWith("application/json");

function statusIn(res, allowed) {
  return allowed.includes(res.status)
    ? []
    : [`status ${res.status}, expected ${allowed.join(" or ")}`];
}

function jsonError(res, status, code) {
  const problems = statusIn(res, [status]);
  if (!isJson(res)) problems.push(`not JSON: ${res.headers["content-type"]}`);
  if (code && parseJson(res)?.code !== code) {
    problems.push(`code ${parseJson(res)?.code}, expected ${code}`);
  }
  return problems;
}

function challenges(res) {
  return headerValues(res, "www-authenticate").length > 0
    ? []
    : ["no WWW-Authenticate"];
}

/**
 * The v3 document marks every operation deprecated except the two that keep
 * their URL for good (lib/api/openapi-v3-snapshot.ts).
 */
export function v3DocumentProblems(res) {
  const doc = parseJson(res);
  if (!doc?.paths) return ["no paths in the v3 document"];
  const problems = [];
  let operations = 0;
  for (const [path, item] of Object.entries(doc.paths)) {
    for (const [method, op] of Object.entries(item)) {
      if (!OPERATIONS.has(method)) continue;
      operations++;
      const permanent = PERMANENT_V3_PATHS.has(path);
      if (permanent && op.deprecated === true) {
        problems.push(`${method.toUpperCase()} ${path} is marked deprecated`);
      }
      if (!permanent && op.deprecated !== true) {
        problems.push(`${method.toUpperCase()} ${path} is not deprecated`);
      }
    }
  }
  if (operations === 0) problems.push("the v3 document has no operations");
  return problems;
}

/**
 * Where the OAuth callback sent the browser: the handler's own redirect to
 * /login?error=oauth_invalid (or, for the Google callback,
 * /login?notice=google_removed), told from the middleware's login redirect by
 * having no redirect= parameter. The origin is not asserted, because the
 * handler takes it from settings before the request.
 */
export function oauthRedirectProblems(
  res,
  [name, value] = ["error", "oauth_invalid"],
) {
  if (res.status < 300 || res.status > 399) {
    return [`status ${res.status}, expected a redirect`];
  }
  const location = new URL(
    String(res.headers.location ?? ""),
    "http://placeholder",
  );
  const problems = [];
  if (location.pathname !== "/login") {
    problems.push(`redirects to ${location.pathname}, expected /login`);
  }
  if (location.searchParams.get(name) !== value) {
    problems.push(`${name}=${location.searchParams.get(name)}`);
  }
  if (location.searchParams.has("redirect")) {
    problems.push("has redirect=, so the middleware answered, not the handler");
  }
  return problems;
}

/** Every probe: what it sends, and why its answer is wrong ([] when right). */
export function smokeCases(base) {
  const self = `https://${new URL(base).host}`;
  // The permalinks that moved out of /api/v3 in 4.0 answer the same at both
  // addresses until v3 retires, so every probe of one runs at each.
  const both = (path) => [path, path.replace(/^\/api\/v3\//, "/api/")];
  const atBoth = (probe) =>
    both(probe.spec.path).map((path) => ({
      ...probe,
      spec: { ...probe.spec, path },
    }));
  return [
    ...["/api/health/ready", "/api/v3/health"].map((path) => ({
      spec: {
        path,
        // A health probe connects directly, over plain HTTP.
        headers: { "X-Forwarded-Proto": undefined },
      },
      check: (res) => statusIn(res, [200]),
    })),
    {
      spec: { path: "/api/v3/openapi.json" },
      check: (res) => [...statusIn(res, [200]), ...v3DocumentProblems(res)],
    },
    {
      spec: { path: "/api/v4/openapi.json" },
      check: (res) => [
        ...statusIn(res, [200]),
        ...(parseJson(res)?.openapi ? [] : ["no openapi version"]),
      ],
    },
    ...atBoth({
      // RFC 8058 One-Click: the mailbox provider's server posts with no Origin
      // and no cookie, so the CSRF check must not stand in the way.
      spec: {
        method: "POST",
        path: "/api/v3/account/unsubscribe",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "List-Unsubscribe=One-Click",
      },
      check: (res) =>
        res.status === 403 || (res.status >= 300 && res.status < 400)
          ? [`status ${res.status}, expected the handler's answer`]
          : [],
    }),
    ...atBoth({
      // No Stripe configuration in the container: the handler answers 503
      // before it reads the signature, or 400 once it does.
      spec: {
        method: "POST",
        path: "/api/v3/webhooks/stripe",
        headers: JSON_TYPE,
        body: "{}",
      },
      check: (res) => [
        ...statusIn(res, [400, 503]),
        ...(isJson(res) ? [] : ["not JSON"]),
      ],
    }),
    ...atBoth({
      spec: { path: "/api/v3/auth/oauth/github/callback" },
      check: oauthRedirectProblems,
    }),
    ...atBoth({
      // Registered in Google consoles: it answers from the handler with the
      // set-a-password notice, not with an error.
      spec: { path: "/api/v3/auth/oauth/google/callback" },
      check: (res) => oauthRedirectProblems(res, ["notice", "google_removed"]),
    }),
    ...atBoth({
      spec: { path: "/api/v3/whoami-ip" },
      check: (r) => statusIn(r, [200]),
    }),
    ...[
      "/api/v3/billing/plan-limits",
      "/api/v3/config/client",
      "/api/v3/ai/info",
      "/api/v3/finding-types",
    ].map((path) => ({ spec: { path }, check: (r) => statusIn(r, [200]) })),
    {
      // Anonymous by design (INTERNAL_ANONYMOUS), so never the login redirect.
      spec: {
        method: "PUT",
        path: "/api/v3/account/language",
        headers: { ...JSON_TYPE, Origin: self },
        body: JSON.stringify({ locale: "en" }),
      },
      check: (res) =>
        res.status >= 300 && res.status < 400
          ? [`status ${res.status}, a redirect`]
          : [],
    },
    {
      // The scheme in lower case still names a key call: the handler's 401,
      // never a 307 to the login page.
      spec: {
        path: "/api/v3/auth/me",
        headers: { authorization: `bearer ${BAD_KEY}` },
      },
      check: (res) => jsonError(res, 401),
    },
    {
      spec: {
        method: "POST",
        path: "/api/v3/scan",
        headers: { ...JSON_TYPE, Authorization: `Bearer ${BAD_KEY}` },
        body: JSON.stringify({ url: "https://example.com" }),
      },
      check: (res) => jsonError(res, 401),
    },
    {
      spec: {
        method: "POST",
        path: "/api/v3/scan",
        headers: {
          ...JSON_TYPE,
          Authorization: `Bearer ${BAD_KEY}`,
          Origin: FOREIGN,
        },
        body: JSON.stringify({ url: "https://example.com" }),
      },
      check: (res) => jsonError(res, 403, "CSRF_REJECTED"),
    },
    {
      spec: { path: "/api/v3/admin" },
      check: (res) => jsonError(res, 401, "UNAUTHENTICATED"),
    },
    {
      spec: { path: "/api/v3/scan/status/x" },
      check: (res) => [
        ...jsonError(res, 401, "UNAUTHENTICATED"),
        ...challenges(res),
      ],
    },
    {
      spec: {
        path: "/api/v4/auth/me",
        headers: { Authorization: `Bearer ${BAD_KEY}` },
      },
      check: (res) => [
        ...jsonError(res, 401, "INVALID_API_KEY"),
        ...challenges(res),
      ],
    },
  ];
}

/** Runs every case; returns the failure lines, empty when all passed. */
export async function runSmoke(base, send = request) {
  const failures = [];
  for (const { spec, check } of smokeCases(base)) {
    const res = await send(base, spec);
    const problems = check(res);
    // Middleware sets it on every answer (S10), so its absence means
    // something other than the app answered.
    if (headerValues(res, "x-request-id").length === 0) {
      problems.push("no x-request-id");
    }
    const what = `${spec.method ?? "GET"} ${spec.path}`;
    if (problems.length === 0) {
      console.log(`ok    ${what}: ${res.status}`);
    } else {
      const line = `${what}: ${problems.join("; ")} (${res.body.slice(0, 200)})`;
      console.error(`FAIL  ${line}`);
      failures.push(line);
    }
  }
  return failures;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const base = process.argv[2] ?? "http://localhost:3000";
  runSmoke(base).then(
    (failures) => {
      if (failures.length > 0) {
        console.error(
          `${failures.length} alias check(s) failed against ${base}`,
        );
        process.exit(1);
      }
      console.log(`every alias check passed against ${base}`);
    },
    (err) => {
      console.error(err);
      process.exit(1);
    },
  );
}
