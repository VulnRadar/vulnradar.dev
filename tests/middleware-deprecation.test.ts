/**
 * The v3 retirement mechanism in middleware (spec 4.5 and 4.6), with the
 * release dates filled in. The shipped constants are empty, which keeps all
 * of it dormant; tests/repo/api-middleware-matrix.test.ts proves that side.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const DEPRECATED_AT = "2027-01-04T00:00:00.000Z";
const SUNSET = "2027-07-04T00:00:00.000Z";
const BROWNOUT = {
  from: "2027-06-21T14:00:00.000Z",
  to: "2027-06-21T15:00:00.000Z",
};

vi.mock("@/lib/config/config-values", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config/config-values")>()),
  CONFIG_API_V3_DEPRECATED_AT: DEPRECATED_AT,
  CONFIG_API_V3_SUNSET: SUNSET,
  CONFIG_API_V3_BROWNOUTS: [BROWNOUT],
}));

const { middleware } = await import("@/middleware");

const APP = "https://vulnradar.dev";
const COOKIE = "vulnradar_session=abc123";

beforeEach(() => {
  vi.stubEnv("DISABLE_CSP", "");
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", APP);
  vi.stubEnv("MAINTENANCE_MODE", "");
  vi.stubEnv("API_V3_SUNSET_ENFORCE", "");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ maintenance: false })),
  );
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-02-01T00:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function call(path: string, headers: Record<string, string> = {}) {
  return middleware(
    new NextRequest(`${APP}${path}`, {
      headers: { cookie: COOKIE, ...headers },
    }),
  );
}

const links = (res: Response) =>
  (res.headers.get("link") ?? "")
    .split(/,\s*(?=<)/)
    .filter(Boolean)
    .sort();

describe("Deprecation, Sunset and Link on v3 aliases", () => {
  it("marks an alias of a v4 operation, pointing at its successor with the path kept", () => {
    const res = call("/api/v3/history/abc");
    expect(res.headers.get("x-middleware-rewrite")).toContain(
      "/api/v4/history/abc",
    );
    expect(res.headers.get("deprecation")).toBe(
      `@${Date.parse(DEPRECATED_AT) / 1000}`,
    );
    expect(res.headers.get("sunset")).toBe(new Date(SUNSET).toUTCString());
    expect(links(res)).toEqual([
      '</api/v3/openapi.json>; rel="service-desc"',
      '</api/v4/history/abc>; rel="successor-version"',
      '</docs/api/migrate-v4>; rel="deprecation"; type="text/html"',
    ]);
  });

  it("marks a documented session-only alias, with no successor to point at", () => {
    const res = call("/api/v3/keys");
    expect(res.headers.get("deprecation")).not.toBeNull();
    expect(res.headers.get("sunset")).not.toBeNull();
    expect(links(res)).toEqual([
      '</docs/api/migrate-v4>; rel="deprecation"; type="text/html"',
    ]);
  });

  it.each([
    ["an undocumented internal alias", "/api/v3/admin"],
    ["an internal path", "/api/internal/admin"],
    ["a page", "/dashboard"],
  ])("leaves %s unmarked", (_name, path) => {
    const res = call(path);
    expect(res.headers.get("deprecation")).toBeNull();
    expect(res.headers.get("sunset")).toBeNull();
    expect(res.headers.get("link")).toBeNull();
  });

  it("builds every link from the path alone, whatever Host the client claims", () => {
    const res = call("/api/v3/scan/status/abc", {
      host: "evil.example",
      "x-forwarded-host": "evil.example",
      "x-forwarded-proto": "https",
    });
    for (const link of links(res)) {
      expect(link).toMatch(/^<\//);
      expect(link).not.toMatch(/evil|localhost|vulnradar\.dev/);
    }
  });
});

describe("retirement", () => {
  const AFTER = new Date("2031-01-01T00:00:00.000Z");

  it("never answers 410 with enforcement off, years after the Sunset", () => {
    vi.setSystemTime(AFTER);
    const res = call("/api/v3/history");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-rewrite")).not.toBeNull();
  });

  it("passes before the Sunset with enforcement on", () => {
    vi.stubEnv("API_V3_SUNSET_ENFORCE", "true");
    expect(call("/api/v3/history").status).toBe(200);
  });

  it("answers an alias of a v4 operation with 410 once retired, before any other check", async () => {
    vi.stubEnv("API_V3_SUNSET_ENFORCE", "true");
    vi.setSystemTime(AFTER);
    const res = middleware(
      new NextRequest(`${APP}/api/v3/scan`, {
        method: "POST",
        headers: { origin: "https://evil.example" },
      }),
    );
    expect(res.status).toBe(410);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect(links(res)).toContain('</api/v4/scan>; rel="successor-version"');
    const body = (await res.json()) as {
      error: string;
      code: string;
      details: Record<string, unknown>;
    };
    expect(body.code).toBe("API_VERSION_SUNSET");
    expect(body.error.indexOf("update")).toBeGreaterThan(-1);
    expect(body.error.indexOf("update")).toBeLessThan(
      body.error.indexOf("/api/v4"),
    );
    expect(body.details).toEqual({
      sunset: SUNSET,
      successor: "/api/v4/scan",
      migrationGuide: "/docs/api/migrate-v4",
      brownout: false,
    });
  });

  it("answers 410 with Retry-After inside a brownout window", async () => {
    vi.stubEnv("API_V3_SUNSET_ENFORCE", "true");
    vi.setSystemTime(new Date("2027-06-21T14:30:00.000Z"));
    const res = call("/api/v3/history");
    expect(res.status).toBe(410);
    expect(res.headers.get("retry-after")).toBe("1800");
    expect(
      ((await res.json()) as { details: { brownout: boolean } }).details,
    ).toMatchObject({ brownout: true });
  });

  it("marks finding-types like every other alias, pointing at its v4 address", () => {
    const res = call("/api/v3/finding-types");
    expect(res.headers.get("deprecation")).not.toBeNull();
    expect(res.headers.get("sunset")).not.toBeNull();
    expect(links(res)).toContain(
      '</api/v4/finding-types>; rel="successor-version"',
    );
  });

  it("answers 410 for finding-types under enforcement", async () => {
    vi.stubEnv("API_V3_SUNSET_ENFORCE", "true");
    vi.setSystemTime(AFTER);
    const res = call("/api/v3/finding-types");
    expect(res.status).toBe(410);
    expect(
      ((await res.json()) as { details: { successor: string } }).details
        .successor,
    ).toBe("/api/v4/finding-types");
  });

  it.each(["/api/v3/keys", "/api/v3/admin"])("never retires %s", (path) => {
    vi.stubEnv("API_V3_SUNSET_ENFORCE", "true");
    vi.setSystemTime(AFTER);
    expect(call(path).status).not.toBe(410);
  });
});
