// The one place that knows which API paths are public, exempt, maintenance
// allowed, aliased or permanent. Middleware reads it; nothing else may keep a
// second list of the same facts, because every earlier copy of one drifted
// from the route it described.
//
// Imports nothing on purpose. Middleware compiles to the edge bundle, so this
// file has to stay a leaf: anything it imports is shipped there too, and a
// constants module that reads server-only environment variables would take
// the build down with it. The prefixes are therefore spelled out here, and
// tests/lib/config/api-config.test.ts keeps them equal to the CONFIG_* values.
//
// Paths are matched on the raw, still percent-encoded pathname, by whole
// segment. `:name` stands for exactly one non-empty segment; there are no
// wildcards and no prefix matching, so an entry for /scan can never swallow
// /scan/crawl/discover.

export const PREFIX = {
  V3: "/api/v3",
  V4: "/api/v4",
  INTERNAL: "/api/internal",
} as const;

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface V4Route {
  /** Relative to /api/v4, for example "/history/:id/report". */
  template: string;
  /**
   * What the middleware demands before the handler runs. "required" is the one
   * route that is Bearer only (auth/me); "none" is an anonymous operation.
   */
  bearer: "required" | "optional" | "none";
  /** operationId per exported method; the closed OpName union is built from these. */
  operations: Readonly<Partial<Record<HttpMethod, string>>>;
  /** Demo scan only: no Origin check, its limiter is keyed on the caller's IP. */
  csrfExempt?: true;
  /**
   * Added after v3 was frozen: there is no /api/v3 spelling of it, and a v3
   * request for the same path goes where it always went.
   */
  v4Only?: true;
}

export interface Permalink {
  /** The full path, for example "/api/auth/oauth/:provider/callback". */
  template: string;
  /**
   * Set on a v3 spelling (V3_PERMALINKS): the template it moved to. Such a
   * row retires with v3; a row without it never does.
   */
  successor?: string;
  /**
   * Static segments that must NOT match a ":param" of this template. A static
   * route beats a dynamic one, and the v3 badge is the one permalink with
   * static siblings (badge/scans, badge/site are session routes beside the
   * token).
   */
  except?: readonly string[];
  csrfExempt?: true;
  /** Reachable while the environment break-glass maintenance mode is on. */
  maintenance?: true;
  /** Exempt from the plain-HTTP redirect (container health probes). */
  plainHttpExempt?: true;
  /** Gets Cross-Origin-Resource-Policy: cross-origin (embeddable images). */
  corpCrossOrigin?: true;
}

export type Resolved =
  | { kind: "page" }
  | { kind: "permalink"; path: string; link: Permalink }
  | { kind: "v4"; path: string; route: V4Route | null }
  | { kind: "internal"; path: string; anonymous: boolean }
  | {
      kind: "alias";
      from: string;
      to: string;
      target: "v4" | "internal";
      route?: V4Route;
      documentedSessionOnly: boolean;
    }
  | { kind: "unsupported-version"; version: string }
  | { kind: "other-api"; path: string };

/** The paths a third party may depend on. */
export const V4_ROUTES: readonly V4Route[] = [
  {
    template: "/auth/me",
    bearer: "required",
    operations: { GET: "auth.me" },
  },
  {
    template: "/demo-scan",
    bearer: "none",
    csrfExempt: true,
    operations: { POST: "demoScan.create" },
  },
  {
    template: "/finding-types",
    bearer: "none",
    operations: { GET: "findingTypes.list" },
  },
  {
    template: "/openapi.json",
    bearer: "none",
    operations: { GET: "openapi.get" },
  },
  {
    template: "/billing/plan-limits",
    bearer: "none",
    operations: { GET: "planLimits.list" },
  },
  {
    template: "/history",
    bearer: "optional",
    operations: { GET: "history.list", DELETE: "history.clear" },
  },
  {
    template: "/history/:id",
    bearer: "optional",
    operations: {
      GET: "history.get",
      PATCH: "history.update",
      DELETE: "history.delete",
    },
  },
  {
    template: "/history/:id/report",
    bearer: "optional",
    operations: { GET: "history.report" },
  },
  {
    template: "/history/:id/summary",
    bearer: "optional",
    operations: { POST: "history.summarize" },
  },
  {
    template: "/history/:id/share",
    bearer: "optional",
    v4Only: true,
    operations: { POST: "history.share", DELETE: "history.unshare" },
  },
  {
    template: "/history/:id/tags",
    bearer: "optional",
    v4Only: true,
    operations: { POST: "history.addTag" },
  },
  {
    template: "/history/:id/tags/:tag",
    bearer: "optional",
    v4Only: true,
    operations: { DELETE: "history.removeTag" },
  },
  {
    template: "/scan",
    bearer: "optional",
    operations: { POST: "scan.create" },
  },
  {
    template: "/scan/authenticated",
    bearer: "optional",
    operations: { POST: "scan.createAuthenticated" },
  },
  {
    template: "/scan/bulk",
    bearer: "optional",
    operations: { POST: "scan.createBulk" },
  },
  {
    template: "/scan/crawl",
    bearer: "optional",
    operations: { POST: "scan.createCrawl" },
  },
  {
    template: "/scan/crawl/discover",
    bearer: "optional",
    operations: { POST: "scan.discoverCrawl" },
  },
  {
    template: "/scan/discover",
    bearer: "optional",
    operations: { POST: "scan.discover" },
  },
  {
    template: "/scan/discover/progress/:requestId",
    bearer: "optional",
    operations: { GET: "scan.discoverProgress" },
  },
  {
    template: "/scan/reputation",
    bearer: "optional",
    operations: { GET: "scan.reputation" },
  },
  {
    template: "/scan/status/:id",
    bearer: "optional",
    operations: { GET: "scan.status", DELETE: "scan.cancel" },
  },
  {
    template: "/scan/verify",
    bearer: "optional",
    operations: { POST: "scan.verify" },
  },
  {
    template: "/scan/verify-batch",
    bearer: "optional",
    operations: { POST: "scan.verifyBatch" },
  },
  {
    template: "/badges",
    bearer: "optional",
    v4Only: true,
    operations: { GET: "badges.list", POST: "badges.create" },
  },
  {
    template: "/badges/:token",
    bearer: "optional",
    v4Only: true,
    operations: { PATCH: "badges.update", DELETE: "badges.revoke" },
  },
  {
    template: "/schedules",
    bearer: "optional",
    v4Only: true,
    operations: { GET: "schedules.list", POST: "schedules.create" },
  },
  {
    template: "/schedules/:scheduleId",
    bearer: "optional",
    v4Only: true,
    operations: { PATCH: "schedules.update", DELETE: "schedules.delete" },
  },
  {
    template: "/history/:id/compare",
    bearer: "optional",
    v4Only: true,
    operations: { GET: "history.compare" },
  },
  {
    template: "/history/:id/screenshot",
    bearer: "optional",
    v4Only: true,
    operations: { GET: "history.screenshot" },
  },
  {
    template: "/history/:id/findings/:findingId",
    bearer: "optional",
    v4Only: true,
    operations: { PATCH: "history.updateFinding" },
  },
  {
    template: "/webhooks",
    bearer: "optional",
    v4Only: true,
    operations: { GET: "webhooks.list", POST: "webhooks.create" },
  },
  {
    template: "/webhooks/:webhookId",
    bearer: "optional",
    v4Only: true,
    operations: { PATCH: "webhooks.update", DELETE: "webhooks.delete" },
  },
  {
    template: "/webhooks/:webhookId/deliveries",
    bearer: "optional",
    v4Only: true,
    operations: { GET: "webhooks.deliveries" },
  },
  {
    template: "/domains",
    bearer: "optional",
    v4Only: true,
    operations: { GET: "domains.list", POST: "domains.create" },
  },
  {
    template: "/domains/:domainId/verify",
    bearer: "optional",
    v4Only: true,
    operations: { POST: "domains.verify" },
  },
];

/**
 * The URLs that never move: each is registered or stored outside this
 * codebase (OAuth consoles, Stripe, mail already sent, load balancers, nginx on
 * the IPv4-only host, image URLs in the database and on other people's pages,
 * clients already installed). None of them carries an API version, so no
 * version's retirement can take one away. Each is a file at its own URL.
 */
export const PERMALINKS: readonly Permalink[] = [
  { template: "/api/health/ready", maintenance: true, plainHttpExempt: true },
  { template: "/api/webhooks/stripe", csrfExempt: true },
  { template: "/api/account/unsubscribe", csrfExempt: true },
  {
    template: "/api/auth/discord/callback",
    csrfExempt: true,
    maintenance: true,
  },
  { template: "/api/auth/oauth/:provider/callback", maintenance: true },
  { template: "/api/auth/staff-oidc/callback", maintenance: true },
  { template: "/api/whoami-ip" },
  { template: "/api/avatar/:userId" },
  { template: "/api/badge/:token", corpCrossOrigin: true },
  { template: "/api/version", csrfExempt: true, maintenance: true },
  { template: "/api/security-txt", csrfExempt: true, maintenance: true },
  // New in 4.0.0 and fixed from the start: installed clients call it before
  // they know which API version to use.
  { template: "/api/health" },
];

function permalinkAt(template: string): Permalink {
  const link = PERMALINKS.find((row) => row.template === template);
  if (!link) throw new Error(`No permalink at ${template}`);
  return link;
}

/** A v3 spelling of a permalink, with the same flags as the address it moved to. */
function movedFrom(
  template: string,
  successor: string,
  except?: readonly string[],
): Permalink {
  return {
    ...permalinkAt(successor),
    template,
    successor,
    ...(except ? { except } : {}),
  };
}

/**
 * Where the permalinks lived until 4.0. Outside systems still hold these
 * (an old Stripe endpoint, a provider console, mail in inboxes, a README), so
 * each is still served directly by its own file, never redirected: Stripe and
 * the OAuth providers expect the answer itself. They carry the flags of the
 * address they moved to, so CSRF, maintenance and CORP rules are the same at
 * both, and unlike PERMALINKS they retire with v3: Deprecation and Sunset for
 * the window, a 410 once an instance enforces the sunset.
 *
 * /api/v3/openapi.json is not a moved permalink but the v3 document itself;
 * its successor is the v4 one.
 */
export const V3_PERMALINKS: readonly Permalink[] = [
  movedFrom("/api/v3/health", "/api/health/ready"),
  movedFrom("/api/v3/webhooks/stripe", "/api/webhooks/stripe"),
  movedFrom("/api/v3/account/unsubscribe", "/api/account/unsubscribe"),
  movedFrom("/api/v3/auth/discord/callback", "/api/auth/discord/callback"),
  movedFrom(
    "/api/v3/auth/oauth/:provider/callback",
    "/api/auth/oauth/:provider/callback",
  ),
  movedFrom(
    "/api/v3/auth/staff-oidc/callback",
    "/api/auth/staff-oidc/callback",
  ),
  movedFrom("/api/v3/whoami-ip", "/api/whoami-ip"),
  movedFrom("/api/v3/avatar/:userId", "/api/avatar/:userId"),
  // badge/scans and badge/site are session routes beside the token under v3.
  movedFrom("/api/v3/badge/:token", "/api/badge/:token", ["scans", "site"]),
  { template: "/api/v3/openapi.json", successor: "/api/v4/openapi.json" },
];

/**
 * The address a request to a v3 permalink should move to, with the received
 * path parameters kept (/api/v3/avatar/42 gives /api/avatar/42). Null for a
 * permalink that never moves.
 */
export function successorOf(link: Permalink, path: string): string | null {
  if (!link.successor) return null;
  const params = new Map<string, string>();
  const have = segmentsOf(path);
  segmentsOf(link.template).forEach((segment, i) => {
    if (isParam(segment)) params.set(segment, have[i]);
  });
  const segments = segmentsOf(link.successor);
  return `/${segments.map((segment) => params.get(segment) ?? segment).join("/")}`;
}

/**
 * Internal routes the middleware lets through without a credential. "Anonymous"
 * means only that the middleware does not demand one before the handler runs:
 * it is a routing hint, and every handler that needs a user still calls
 * getSession() itself. Exact templates, so a path that merely shares a prefix
 * with an entry is never anonymous. Adding an entry needs a CODEOWNERS review.
 */
export const INTERNAL_ANONYMOUS: readonly { template: string; why: string }[] =
  [
    { template: "/auth/login", why: "The sign-in form has no session yet." },
    { template: "/auth/signup", why: "The sign-up form has no session yet." },
    {
      template: "/auth/forgot-password",
      why: "A signed-out user asks for a reset link.",
    },
    {
      template: "/auth/reset-password",
      why: "The emailed reset link carries its own token.",
    },
    {
      template: "/auth/accept-tos",
      why: "Public in 3.9.1; the handler checks the session itself.",
    },
    {
      template: "/auth/verify-email",
      why: "The emailed verification link carries its own token.",
    },
    {
      template: "/auth/resend-verification",
      why: "A user who cannot sign in yet asks for another email.",
    },
    {
      template: "/auth/2fa/verify",
      why: "Runs between the password and the session, on the pending-2FA cookie.",
    },
    {
      template: "/auth/2fa/email-send",
      why: "Sends the email code during a login that has no session yet.",
    },
    {
      template: "/auth/oauth/info",
      why: "The login and signup forms poll it before any session exists.",
    },
    {
      template: "/auth/oauth/:provider",
      why: "Starts a sign-in with GitHub or Discord. Linking one to a signed-in account is a POST carrying the current password.",
    },
    {
      template: "/auth/discord",
      why: "Starts the Discord flow: a top-level navigation to sign in, a POST carrying the current password to connect.",
    },
    {
      template: "/auth/staff-oidc",
      why: "Starts staff single sign-on, a top-level navigation.",
    },
    {
      template: "/auth/staff-oidc/info",
      why: "The login form polls it to decide whether to show the SSO link.",
    },
    {
      template: "/auth/staff-invite/:token",
      why: "An invited staff member has no account yet; the token is the credential.",
    },
    {
      template: "/account/language",
      why: "A signed-out visitor can choose the site language.",
    },
    {
      template: "/ai/info",
      why: "The support widget names its provider before sign-in.",
    },
    {
      template: "/billing/plan-limits",
      why: "The pricing page quotes the live limits to anonymous visitors.",
    },
    {
      template: "/config/client",
      why: "Client configuration is needed before any session exists.",
    },
    {
      template: "/contact",
      why: "The public contact form; limited by IP and a Turnstile check.",
    },
    {
      template: "/link-check",
      why: "The Link Checker page's box; limited by IP, by site and a Turnstile check.",
    },
    {
      template: "/scam-report",
      why: "Anyone can report a link or a wrong warning; limited by IP and a Turnstile check.",
    },
    {
      template: "/host/:hostname",
      why: "The public host report page loads it for anyone.",
    },
    {
      template: "/host/:hostname/trend",
      why: "The danger-score trend on the public host report.",
    },
    {
      template: "/shared/:token",
      why: "A shared report is gated by its unguessable token.",
    },
    {
      template: "/shared/:token/screenshot",
      why: "The screenshot of a shared report, gated by the same token.",
    },
    {
      template: "/public-scans",
      why: "The public scan directory is open by design.",
    },
    {
      template: "/notifications/active",
      why: "Site notices for everyone and for guests; the handler picks the audience from the session.",
    },
  ];

/**
 * Segment-boundary prefixes under /api/internal that stay reachable while the
 * environment break-glass maintenance mode is on: the staff way back in.
 */
export const INTERNAL_MAINTENANCE: readonly string[] = ["/auth", "/admin"];

/**
 * The 18 session-only routes the 3.9.1 docs and OpenAPI advertised. They are
 * internal now, but a script holding a cookie may still call the v3 URL, so
 * their v3 aliases emit Deprecation and Sunset for the window like public ones.
 */
export const DOCUMENTED_SESSION_ONLY: readonly string[] = [
  "/browser/sessions",
  "/browser/sessions/logs",
  "/domains",
  "/domains/:id",
  "/domains/:id/verify",
  "/keys",
  "/keys/:id/reset-binding",
  "/keys/:id/revoke",
  "/keys/:id/rotate",
  "/public-scans",
  "/scan/remediation",
  "/scan/remediation/bulk",
  "/schedules",
  "/teams",
  "/webhooks",
  "/webhooks/:id",
  "/webhooks/:id/deliveries",
  "/webhooks/:id/rotate-secret",
];

/** The one tail served by two handlers, split on whether a Bearer header came. */
const BEARER_SPLIT_TAIL = "/auth/me";

function stripTrailingSlash(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith("/")
    ? pathname.slice(0, -1)
    : pathname;
}

function segmentsOf(path: string): string[] {
  return path.split("/").slice(1);
}

const isParam = (segment: string) => segment.startsWith(":");

/**
 * Whether `path` is an instance of `template`. A ":name" segment matches
 * exactly one non-empty segment; every other segment must be equal.
 */
export function matchTemplate(template: string, path: string): boolean {
  const want = segmentsOf(template);
  const have = segmentsOf(path);
  if (want.length !== have.length) return false;
  return want.every((segment, i) =>
    isParam(segment) ? have[i] !== "" : segment === have[i],
  );
}

/** Whether `a` is the more specific of two templates that both match one path. */
function moreSpecific(a: string, b: string): boolean {
  const left = segmentsOf(a);
  const right = segmentsOf(b);
  for (let i = 0; i < left.length; i++) {
    const leftStatic = !isParam(left[i]);
    if (leftStatic !== !isParam(right[i])) return leftStatic;
  }
  return false;
}

function bestMatch<T>(
  rows: readonly T[],
  templateOf: (row: T) => string,
  path: string,
): T | null {
  let best: T | null = null;
  for (const row of rows) {
    if (!matchTemplate(templateOf(row), path)) continue;
    if (best === null || moreSpecific(templateOf(row), templateOf(best))) {
      best = row;
    }
  }
  return best;
}

function matchesAny(templates: readonly string[], tail: string): boolean {
  return templates.some((template) => matchTemplate(template, tail));
}

export function matchV4(tail: string): V4Route | null {
  return bestMatch(V4_ROUTES, (route) => route.template, tail);
}

/**
 * A segment as the router will see it. Next also tries the decoded path when
 * it looks a route up, so "%73cans" can reach the badge/scans route; a segment
 * that only looks different from an excluded one must not slip past the
 * exclusion. Matching everywhere else stays on the raw spelling, which fails
 * closed: an encoded spelling of a permalink is simply not a permalink.
 */
function decodedSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function matchPermalink(path: string): Permalink | null {
  const candidates = [...PERMALINKS, ...V3_PERMALINKS].filter((link) => {
    if (!matchTemplate(link.template, path)) return false;
    if (!link.except) return true;
    const have = segmentsOf(path);
    return segmentsOf(link.template).every(
      (segment, i) =>
        !isParam(segment) ||
        (!link.except?.includes(have[i]) &&
          !link.except?.includes(decodedSegment(have[i]))),
    );
  });
  return bestMatch(candidates, (link) => link.template, path);
}

/**
 * Resolves a request path to the space that decides it. The order is the
 * contract and tests/lib/api/route-registry.test.ts pins it:
 *
 *   1. not /api: a page
 *   2. a permalink or its v3 spelling, before anything else, so
 *      /api/v3/webhooks/stripe can never fall into the webhooks/:id alias; a
 *      ":param" never matches one of the row's `except` segments, so
 *      /api/v3/badge/scans is not the badge token
 *   3. /api/v4: unsupported while "v4" is not in `supportedVersions`
 *   4. /api/internal
 *   5. /api/v3: an alias, to /api/v4 for a public operation (auth/me only
 *      with a Bearer) and to /api/internal for everything else
 *   6. any other /api/v<digits>: unsupported
 *   7. anything else under /api
 *
 * `supportedVersions` defaults to none, so a caller that forgets it keeps
 * /api/v4 dark instead of exposing it early.
 */
export function resolveApiPath(
  pathname: string,
  bearer: boolean,
  supportedVersions: readonly string[] = [],
): Resolved {
  const path = stripTrailingSlash(pathname);
  if (!path.startsWith("/api/")) {
    return path === "/api" ? { kind: "other-api", path } : { kind: "page" };
  }

  const link = matchPermalink(path);
  if (link) return { kind: "permalink", path, link };

  const rest = path.slice("/api/".length);
  const slash = rest.indexOf("/");
  const head = slash === -1 ? rest : rest.slice(0, slash);
  const tail = slash === -1 ? "" : rest.slice(slash);

  if (head === "v4") {
    return supportedVersions.includes("v4")
      ? { kind: "v4", path, route: matchV4(tail) }
      : { kind: "unsupported-version", version: head };
  }

  if (head === "internal") {
    return {
      kind: "internal",
      path,
      anonymous: INTERNAL_ANONYMOUS.some((entry) =>
        matchTemplate(entry.template, tail),
      ),
    };
  }

  if (head === "v3") {
    const route = matchV4(tail);
    if (route && !route.v4Only && (tail !== BEARER_SPLIT_TAIL || bearer)) {
      return {
        kind: "alias",
        from: path,
        to: `${PREFIX.V4}${tail}`,
        target: "v4",
        route,
        documentedSessionOnly: false,
      };
    }
    return {
      kind: "alias",
      from: path,
      to: `${PREFIX.INTERNAL}${tail}`,
      target: "internal",
      documentedSessionOnly: matchesAny(DOCUMENTED_SESSION_ONLY, tail),
    };
  }

  if (/^v\d+$/.test(head))
    return { kind: "unsupported-version", version: head };
  return { kind: "other-api", path };
}
