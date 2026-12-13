import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  PROBES,
  deprecationProblems,
  verifyLiveHost,
  versionProblems,
} from "../../../scripts/release/verify-live-host.mjs";
import { DOCUMENTED_SESSION_ONLY, PERMALINKS } from "@/lib/api/route-registry";
import { addCalendarMonths } from "@/lib/api/deprecation";

/**
 * The post-deploy host check (scripts/release/verify-live-host.mjs), against
 * a stand-in host that answers the way 4.0.0 does once the release dates are
 * set, then with one answer wrong at a time.
 */

const ORIGIN = "https://vulnradar.dev";
const DEPRECATED_AT = "2027-01-04T00:00:00.000Z";
const SUNSET = addCalendarMonths(DEPRECATED_AT, 6).toISOString();

const DEPRECATION = {
  deprecation: `@${Date.parse(DEPRECATED_AT) / 1000}`,
  sunset: new Date(SUNSET).toUTCString(),
};

type Answer = {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
};

function good(path: string): Answer {
  switch (path) {
    case "/api/version":
      return {
        status: 200,
        body: {
          current: "4",
          api: {
            current: "v4",
            supported: ["v3", "v4"],
            deprecated: {
              v3: { deprecatedAt: DEPRECATED_AT, sunsetAt: SUNSET },
            },
          },
        },
      };
    case "/api/v3/openapi.json":
      return { status: 200, body: { paths: { "/scan": {} } } };
    case "/api/v4/openapi.json":
      return { status: 200, body: { openapi: "3.1.0" } };
    case "/api/v3/public-scans":
      return {
        status: 200,
        body: [],
        headers: {
          ...DEPRECATION,
          link: '</docs/api/migrate-v4>; rel="deprecation"; type="text/html"',
        },
      };
    case "/api/v3/history":
      return {
        status: 401,
        body: { code: "INVALID_API_KEY" },
        headers: {
          ...DEPRECATION,
          link: '</docs/api/migrate-v4>; rel="deprecation"; type="text/html", </api/v4/history>; rel="successor-version"',
        },
      };
    default:
      return { status: 200, body: {} };
  }
}

function host(
  override: (path: string) => Answer | undefined = () => undefined,
): typeof fetch {
  return async (input) => {
    const path = new URL(String(input)).pathname;
    const a = override(path) ?? good(path);
    return new Response(JSON.stringify(a.body ?? {}), {
      status: a.status,
      headers: {
        "x-request-id": "r",
        "content-type": "application/json",
        ...a.headers,
      },
    });
  };
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("the live host check", () => {
  it("passes a host that answers the way the release does", async () => {
    const { failures } = await verifyLiveHost(ORIGIN, host());
    expect(failures).toEqual([]);
  });

  it("probes permalinks, internal aliases and both alias kinds that are deprecated", () => {
    const permalinks = PROBES.filter((p) =>
      PERMALINKS.some((l) => l.template === p.path),
    );
    expect(permalinks.length).toBeGreaterThanOrEqual(4);
    for (const p of permalinks) expect(p.deprecated, p.path).toBe(false);
    expect(DOCUMENTED_SESSION_ONLY.map((t) => `/api/v3${t}`)).toContain(
      PROBES.find((p) => p.deprecated === true)!.path,
    );
    expect(PROBES.some((p) => p.path.startsWith("/api/internal/"))).toBe(true);
    expect(PROBES.find((p) => typeof p.deprecated === "string")).toMatchObject({
      path: "/api/v3/history",
      deprecated: "/api/v4/history",
    });
  });

  it.each<[string, (path: string) => Answer | undefined, string]>([
    [
      "a version route that still calls v3 current",
      (p) =>
        p === "/api/version"
          ? {
              status: 200,
              body: {
                api: {
                  current: "v3",
                  supported: ["v3"],
                  deprecated: {
                    v3: { deprecatedAt: DEPRECATED_AT, sunsetAt: SUNSET },
                  },
                },
              },
            }
          : undefined,
      "api.current is v3; api.supported lacks v4",
    ],
    [
      "a v3 alias without the headers",
      (p) => (p === "/api/v3/history" ? { status: 401 } : undefined),
      "GET /api/v3/history (bad key): Deprecation null",
    ],
    [
      "a Sunset header that disagrees with /api/version",
      (p) =>
        p === "/api/v3/public-scans"
          ? {
              status: 200,
              headers: {
                deprecation: DEPRECATION.deprecation,
                sunset: "Sat, 01 May 2027 00:00:00 GMT",
                link: '</docs/api/migrate-v4>; rel="deprecation"',
              },
            }
          : undefined,
      "Sunset Sat, 01 May 2027 00:00:00 GMT, expected",
    ],
    [
      "a successor Link that points somewhere else",
      (p) =>
        p === "/api/v3/history"
          ? {
              status: 401,
              headers: {
                ...DEPRECATION,
                link: '</docs/api/migrate-v4>; rel="deprecation"',
              },
            }
          : undefined,
      "no successor-version Link to /api/v4/history",
    ],
    [
      "a permalink that says it is deprecated",
      (p) =>
        p === "/api/v3/health"
          ? { status: 200, headers: DEPRECATION }
          : undefined,
      "on a URL that is not deprecated",
    ],
    [
      "finding-types deprecated with the rest",
      (p) =>
        p === "/api/v3/finding-types"
          ? { status: 200, headers: DEPRECATION }
          : undefined,
      "GET /api/v3/finding-types: Deprecation",
    ],
    [
      "an internal alias that does not answer",
      (p) =>
        p === "/api/internal/config/client" ? { status: 404 } : undefined,
      "GET /api/internal/config/client: status 404, expected 200",
    ],
    [
      "a v4 document that is not one",
      (p) =>
        p === "/api/v4/openapi.json" ? { status: 200, body: {} } : undefined,
      "no openapi version in the v4 document",
    ],
  ])("fails %s", async (_, override, message) => {
    const { failures } = await verifyLiveHost(ORIGIN, host(override));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain(message);
  });

  it("fails a host without the release dates, on the version route and on every deprecated alias", async () => {
    const { failures } = await verifyLiveHost(
      ORIGIN,
      host((p) =>
        p === "/api/version"
          ? {
              status: 200,
              body: {
                api: { current: "v4", supported: ["v3", "v4"], deprecated: {} },
              },
            }
          : undefined,
      ),
    );
    expect(failures.map((f) => f.split(":")[0])).toEqual([
      "GET /api/version",
      "GET /api/v3/public-scans",
      "GET /api/v3/history (bad key)",
    ]);
    expect(failures[0]).toContain("api.deprecated.v3 has no usable dates");
  });

  it("fails an answer something in front of the app gave", async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const res = await host()(input);
      if (new URL(String(input)).pathname !== "/api/v3/whoami-ip") return res;
      return new Response(await res.text(), { status: 200 });
    };
    const { failures } = await verifyLiveHost(ORIGIN, fetchImpl);
    expect(failures).toEqual(["GET /api/v3/whoami-ip: no x-request-id"]);
  });
});

describe("its header rules", () => {
  it("accepts no deprecation on a URL that is not deprecated", () => {
    expect(deprecationProblems(new Headers(), false, undefined)).toEqual([]);
  });

  it("checks the Sunset is after the deprecation", () => {
    expect(
      versionProblems({
        api: {
          current: "v4",
          supported: ["v3", "v4"],
          deprecated: { v3: { deprecatedAt: SUNSET, sunsetAt: DEPRECATED_AT } },
        },
      }).problems,
    ).toEqual(["the Sunset is not after the deprecation date"]);
  });
});
