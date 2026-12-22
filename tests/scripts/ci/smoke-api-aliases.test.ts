import { describe, it, expect, vi, afterEach } from "vitest";
import {
  oauthRedirectProblems,
  runSmoke,
  smokeCases,
  v3DocumentProblems,
} from "../../../scripts/ci/smoke-api-aliases.mjs";

/**
 * The Self-host job's alias smoke test (scripts/ci/smoke-api-aliases.mjs).
 *
 * CI runs it against the booted image. Here it runs against a stand-in that
 * answers every probe the way 4.0.0 does, so the whole run passes, and then
 * with one answer changed at a time, so each check is shown to fail on the
 * regression it exists for.
 */

type Spec = {
  method?: string;
  path: string;
  headers?: Record<string, string | undefined>;
  body?: string;
};
type Res = {
  status: number;
  headers: Record<string, string>;
  rawHeaders: string[];
  body: string;
};

function res(
  status: number,
  body: unknown = {},
  headers: Record<string, string> = {},
): Res {
  const all: Record<string, string> = {
    "content-type": "application/json",
    "x-request-id": "req-1",
    ...headers,
  };
  return {
    status,
    headers: all,
    rawHeaders: Object.entries(all).flat(),
    body: typeof body === "string" ? body : JSON.stringify(body),
  };
}

const V3_DOC = {
  paths: {
    "/scan": { post: { deprecated: true } },
    "/history": { get: { deprecated: true }, parameters: [] },
    "/finding-types": { get: { deprecated: true } },
    "/health": { get: { deprecated: true } },
  },
};

const CHALLENGE = { "www-authenticate": 'Bearer realm="VulnRadar"' };

/** How 4.0.0 answers each probe. */
function good(spec: Spec): Res {
  // The moved permalinks answer the same at the new address as at the v3 one.
  const path = spec.path.replace(
    /^\/api\/(webhooks|account\/unsubscribe|auth\/oauth)\//,
    "/api/v3/$1/",
  );
  const key = `${spec.method ?? "GET"} ${path}`;
  switch (key) {
    case "GET /api/v3/openapi.json":
      return res(200, V3_DOC);
    case "GET /api/v4/openapi.json":
      return res(200, { openapi: "3.1.0" });
    case "POST /api/v3/account/unsubscribe":
      return res(400, { error: "Missing token", code: "BAD_REQUEST" });
    case "POST /api/v3/webhooks/stripe":
      return res(503, { error: "Stripe is not configured" });
    case "GET /api/v3/auth/oauth/github/callback":
      return res(307, "", {
        location: "http://localhost:3000/login?error=oauth_invalid",
      });
    case "GET /api/v3/auth/oauth/google/callback":
      return res(307, "", {
        location: "http://localhost:3000/login?notice=google_removed",
      });
    case "PUT /api/v3/account/language":
      return res(200, { ok: true });
    case "GET /api/v3/auth/me":
      return res(401, { error: "Invalid API key" });
    case "POST /api/v3/scan":
      return spec.headers?.Origin
        ? res(403, { code: "CSRF_REJECTED" })
        : res(401, { error: "Invalid API key" });
    case "GET /api/v4/finding-types":
      return res(200, {}, { ratelimit: '"per-ip";r=59;t=42' });
    case "GET /api/v4/no-such-route":
      return res(404, { code: "NOT_IN_V4" });
    case "GET /api/v3/admin":
      return res(401, { code: "UNAUTHENTICATED" });
    case "GET /api/v3/scan/status/x":
      return res(401, { code: "UNAUTHENTICATED" }, CHALLENGE);
    case "GET /api/v4/auth/me":
      return res(401, { code: "INVALID_API_KEY" }, CHALLENGE);
    default:
      return res(200, {});
  }
}

const BASE = "http://localhost:3000";

async function failuresWith(
  override: (spec: Spec) => Res | undefined,
): Promise<string[]> {
  return runSmoke(
    BASE,
    async (_base: string, spec: Spec) => override(spec) ?? good(spec),
  );
}

afterEach(() => vi.restoreAllMocks());

describe("the alias smoke test", () => {
  it("passes a server that answers the way 4.0.0 does", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await failuresWith(() => undefined)).toEqual([]);
  });

  it("sends the health probe over plain HTTP and everything else as TLS", () => {
    const cases = smokeCases(BASE);
    const health = cases.filter((c) =>
      ["/api/health/ready", "/api/v3/health"].includes(c.spec.path),
    );
    expect(health).toHaveLength(2);
    for (const c of health) {
      expect(c.spec.headers).toEqual({ "X-Forwarded-Proto": undefined });
    }
    for (const c of cases.filter((x) => !health.includes(x))) {
      expect(Object.hasOwn(c.spec.headers ?? {}, "X-Forwarded-Proto")).toBe(
        false,
      );
    }
  });

  it("sends this server's own origin on the anonymous write and a foreign one on the CSRF probe", () => {
    const cases = smokeCases(BASE);
    const origin = (c: (typeof cases)[number]) =>
      (c.spec.headers as Record<string, string | undefined> | undefined)
        ?.Origin;
    const origins = cases
      .filter((c) => origin(c))
      .map((c) => `${c.spec.method} ${c.spec.path} ${origin(c)}`);
    expect(origins).toEqual([
      "PUT /api/v3/account/language https://localhost:3000",
      "POST /api/v3/scan https://evil.example",
    ]);
  });

  it.each<[string, (spec: Spec) => Res | undefined, string]>([
    [
      "a health probe redirected to https",
      (s) =>
        s.path === "/api/v3/health"
          ? res(301, "", { location: "https://localhost:3000/api/v3/health" })
          : undefined,
      "GET /api/v3/health: status 301",
    ],
    [
      "a v3 operation that is not deprecated",
      (s) =>
        s.path === "/api/v3/openapi.json"
          ? res(200, { paths: { "/scan": { post: {} } } })
          : undefined,
      "POST /scan is not deprecated",
    ],
    [
      "an unsubscribe refused by the CSRF check",
      (s) =>
        s.path === "/api/v3/account/unsubscribe"
          ? res(403, { code: "CSRF_REJECTED" })
          : undefined,
      "POST /api/v3/account/unsubscribe: status 403",
    ],
    [
      "a Stripe webhook that is not found",
      (s) => (s.path === "/api/v3/webhooks/stripe" ? res(404, {}) : undefined),
      "POST /api/v3/webhooks/stripe: status 404, expected 400 or 503",
    ],
    [
      "an OAuth callback the middleware sent to the login page",
      (s) =>
        s.path === "/api/v3/auth/oauth/github/callback"
          ? res(307, "", {
              location:
                "http://localhost:3000/login?redirect=%2Fapi%2Fv3%2Fauth",
            })
          : undefined,
      "has redirect=",
    ],
    [
      "the Google callback the middleware sent to the login page",
      (s) =>
        s.path === "/api/v3/auth/oauth/google/callback"
          ? res(307, "", {
              location:
                "http://localhost:3000/login?redirect=%2Fapi%2Fv3%2Fauth",
            })
          : undefined,
      "has redirect=",
    ],
    [
      "the Google callback answering with an error instead of the notice",
      (s) =>
        s.path === "/api/v3/auth/oauth/google/callback"
          ? res(307, "", {
              location: "http://localhost:3000/login?error=oauth_invalid",
            })
          : undefined,
      "notice=null",
    ],
    [
      "an anonymous internal alias that needs a session",
      (s) =>
        s.path === "/api/v3/config/client"
          ? res(401, { code: "UNAUTHENTICATED" })
          : undefined,
      "GET /api/v3/config/client: status 401, expected 200",
    ],
    [
      "a lower-case bearer sent to the login page",
      (s) =>
        s.path === "/api/v3/auth/me"
          ? res(307, "", { location: "/login", "content-type": "text/html" })
          : undefined,
      "GET /api/v3/auth/me: status 307, expected 401",
    ],
    [
      "a foreign Origin that a Bearer let through",
      (s) =>
        s.path === "/api/v3/scan" && s.headers?.Origin
          ? res(401, { error: "Invalid API key" })
          : undefined,
      "code undefined, expected CSRF_REJECTED",
    ],
    [
      "a status poll that answers without a challenge",
      (s) =>
        s.path === "/api/v3/scan/status/x"
          ? res(401, { code: "UNAUTHENTICATED" })
          : undefined,
      "no WWW-Authenticate",
    ],
    [
      "a v4 key error under another code",
      (s) =>
        s.path === "/api/v4/auth/me"
          ? res(401, { code: "UNAUTHENTICATED" }, CHALLENGE)
          : undefined,
      "code UNAUTHENTICATED, expected INVALID_API_KEY",
    ],
    [
      "an answer the app did not give",
      (s) => {
        if (s.path !== "/api/v3/whoami-ip") return undefined;
        const r = res(200, {});
        r.rawHeaders = ["content-type", "application/json"];
        return r;
      },
      "GET /api/v3/whoami-ip: no x-request-id",
    ],
  ])("fails %s", async (_, override, message) => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failures = await failuresWith(override);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain(message);
  });
});

describe("the checks on their own", () => {
  it("wants every operation, finding-types and health included, deprecated", () => {
    const doc = {
      paths: {
        "/finding-types": { get: {} },
        "/health": { get: {} },
      },
    };
    expect(v3DocumentProblems(res(200, doc))).toEqual([
      "GET /finding-types is not deprecated",
      "GET /health is not deprecated",
    ]);
    expect(v3DocumentProblems(res(200, { paths: {} }))).toEqual([
      "the v3 document has no operations",
    ]);
    expect(v3DocumentProblems(res(200, "not json"))).toEqual([
      "no paths in the v3 document",
    ]);
  });

  it("reads the OAuth redirect's path and query, not its origin", () => {
    const at = (location: string) =>
      oauthRedirectProblems(res(307, "", { location }));
    expect(at("https://elsewhere.example/login?error=oauth_invalid")).toEqual(
      [],
    );
    expect(at("/login?error=oauth_denied")).toEqual(["error=oauth_denied"]);
    expect(
      oauthRedirectProblems(
        res(307, "", { location: "/login?notice=google_removed" }),
        ["notice", "google_removed"],
      ),
    ).toEqual([]);
    expect(oauthRedirectProblems(res(404, {}))).toEqual([
      "status 404, expected a redirect",
    ]);
  });
});
