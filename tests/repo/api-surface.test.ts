import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

import { V4_ROUTES } from "@/lib/api/route-registry";
import { OPERATIONS } from "@/lib/api/v4/operations";

import { listApiRouteFiles } from "../_helpers/api-routes";

vi.mock("@/lib/logging/log", () => ({ logError: vi.fn() }));

const { versioned } = await import("@/lib/api/v4/wrap");
const { API_VERSION_HEADER } = await import("@/lib/api/versions");

/**
 * The public surface is V4_ROUTES and nothing else (spec 12.4). The entry
 * points through which a route reads an API key; a route that takes a key any
 * other way would have to go through one of these to reach validateApiKey.
 */
const KEY_READERS =
  /\b(?:parseBearer|authenticateApiKey|validateApiKey|authenticateHistoryCaller)\(|\bmeForApiKey\b/;

const fileOf = (template: string) =>
  `app/api/v4${template.replace(/:(\w+)/g, "[$1]")}/route.ts`;

describe("the v4 surface", () => {
  it("V4_ROUTES that take a key are exactly the route files that read one", () => {
    const reading = listApiRouteFiles()
      .filter(({ abs }) => KEY_READERS.test(readFileSync(abs, "utf8")))
      .map(({ file }) => file)
      .sort();
    const declared = V4_ROUTES.filter((route) => route.bearer !== "none")
      .map((route) => fileOf(route.template))
      .sort();
    expect(reading).toEqual(declared);
  });

  it("every operationId is unique", () => {
    const ids = V4_ROUTES.flatMap((route) => Object.values(route.operations));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every template is served by one file", () => {
    const templates = V4_ROUTES.map((route) => route.template);
    expect(new Set(templates).size).toBe(templates.length);
    const files = new Set(
      listApiRouteFiles({ spaces: ["v4"] }).map(({ file }) => file),
    );
    for (const template of templates) expect(files).toContain(fileOf(template));
  });
});

describe("header classes survive the v4 projection of every operation", () => {
  const HEX = "0123456789abcdef0123456789abcdef";
  const call = (op: (typeof OPERATIONS)[number], response: NextResponse) =>
    versioned(op.op, async () => response)(
      new NextRequest(`https://x.test/api/v4${op.template}`, {
        headers: { [API_VERSION_HEADER]: "v4" },
      }),
      { params: Promise.resolve({ id: HEX, requestId: "token" }) },
    );

  it.each(OPERATIONS.map((op) => [op.op, op] as const))(
    "%s",
    async (_name, op) => {
      const limited = await call(
        op,
        NextResponse.json(
          { error: "Slow down.", code: "RATE_LIMITED" },
          {
            status: 429,
            headers: {
              "Retry-After": "42",
              "X-RateLimit-Limit": "10",
              "X-RateLimit-Remaining": "0",
              "X-RateLimit-Used": "10",
              "X-RateLimit-Reset": "2026-12-08T00:00:00.000Z",
              "X-RateLimit-Policy": "daily",
            },
          },
        ),
      );
      expect(limited.status).toBe(429);
      expect(limited.headers.get("Retry-After")).toBe("42");
      for (const name of ["Limit", "Remaining", "Used", "Reset", "Policy"]) {
        expect(limited.headers.get(`X-RateLimit-${name}`)).not.toBeNull();
      }

      const unauthenticated = await call(
        op,
        NextResponse.json({ error: "Sign in." }, { status: 401 }),
      );
      expect(unauthenticated.status).toBe(401);
      expect(unauthenticated.headers.get("WWW-Authenticate")).toBe(
        'Bearer realm="VulnRadar"',
      );
    },
  );
});
