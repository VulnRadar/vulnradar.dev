/**
 * Our own API, graded by our own rules: every address of it that a scan can
 * read gets an A from lib/scanner/api-quality, and no item reads below a pass
 * except the ones BELOW_PASS lists with why.
 *
 * Nothing here says what a rule wants. The requests go through the real
 * middleware and route handlers, the evidence is collected by the scan's own
 * pass and the findings are the engine's, so a route, a header or a document
 * that would cost a customer's API a point costs ours the same. Only what runs
 * around the app is stood in for: the database, the caller's address, and the
 * login page a signed-out page request is redirected to.
 *
 * "Allowed methods" stays not_checked: it needs active probes on a verified
 * domain, and an item nobody checked neither costs nor earns a grade.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const counts = vi.hoisted(() => new Map<string, number>());

vi.mock("@/lib/database/db", () => ({
  getPoolStats: () => ({}),
  default: {
    // The readiness probe: a current schema with every table there.
    connect: async () => ({
      release: () => {},
      query: async (_sql: string, params?: [string[]]) => ({
        rows: params
          ? params[0].map((table_name) => ({ table_name }))
          : [{ schema_version: "99.0.0" }],
      }),
    }),
    query: async (sql: string, params: unknown[] = []) => {
      if (!/INSERT INTO rate_limits/.test(sql)) return { rows: [] };
      const [key, , max] = params as [string, Date, number];
      const next = (counts.get(key) ?? 0) + 1;
      if (next > max) return { rows: [] };
      counts.set(key, next);
      return { rows: [{ count: String(next) }] };
    },
  },
}));

vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "203.0.113.7",
}));

import { middleware } from "@/middleware";
import {
  buildApiQuality,
  collectApiEvidence,
  wantsApiQuality,
} from "@/lib/scanner/api-quality";
import { parseOpenApi } from "@/lib/scanner/api-quality/openapi-match";
import { extractCheckId } from "@/lib/scanner/check-id";
import { runSyncChecks } from "@/lib/scanner/engine";
import {
  PROBE_BODY_BYTES,
  readProbeResponse,
} from "@/lib/scanner/probe-runner";
import { detectedTarget } from "@/lib/scanner/scan-profile";
import { classifyTarget } from "@/lib/scanner/target-type";
import { matchTemplate } from "@/lib/api/route-registry";
import { listApiRouteFiles } from "../_helpers/api-routes";

const ORIGIN = "https://vulnradar.dev";
const SPECS = ["/api/v3/openapi.json", "/api/v4/openapi.json"];

const routes = listApiRouteFiles();
const isCatchAll = (template: string) => template.includes("*");
const dynamicSegments = (template: string) => template.split(":").length;

async function handle(request: NextRequest): Promise<Response> {
  const { pathname } = request.nextUrl;
  const route =
    routes
      .filter(
        (r) => !isCatchAll(r.template) && matchTemplate(r.template, pathname),
      )
      .sort(
        (a, b) => dynamicSegments(a.template) - dynamicSegments(b.template),
      )[0] ?? routes.find((r) => isCatchAll(r.template))!;
  const mod = await import(route.abs);
  return mod.GET(request, { params: Promise.resolve({}) });
}

/** What the running server answers for a GET: middleware, then the route. */
async function serve(url: string): Promise<Response> {
  const gate = middleware(new NextRequest(url));
  if (gate.headers.get("location"))
    return new Response("<!doctype html><title>Sign in</title>", {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  const target = gate.headers.get("x-middleware-rewrite") ?? url;
  if (gate.headers.get("x-middleware-next") !== "1" && target === url)
    return gate;
  const forwarded = new Headers();
  for (const name of (
    gate.headers.get("x-middleware-override-headers") ?? ""
  ).split(",")) {
    const value = gate.headers.get(`x-middleware-request-${name}`);
    if (value !== null) forwarded.set(name, value);
  }
  const answer = await handle(new NextRequest(target, { headers: forwarded }));
  // The middleware's own headers win over the handler's, as Next merges them.
  const headers = new Headers(answer.headers);
  gate.headers.forEach((value, name) => {
    if (!name.startsWith("x-middleware-")) headers.set(name, value);
  });
  return new Response(answer.body, { status: answer.status, headers });
}

async function grade(path: string) {
  const url = `${ORIGIN}${path}`;
  const res = await serve(url);
  const body = await res.text();
  const main = { url, status: res.status, headers: res.headers, body };
  const { target } = detectedTarget(classifyTarget({ url, response: main }));
  const evidence = await collectApiEvidence({
    url,
    targetType: target.type,
    main,
    scanners: null,
    tier: "quick",
    deadlineAt: Date.now() + 15_000,
    fetch: async (spec) =>
      readProbeResponse(
        await serve(spec.url),
        spec.url,
        spec.range ? spec.range.end + 1 : PROBE_BODY_BYTES,
      ),
  });
  const { findings } = runSyncChecks(url, res.headers, body);
  const report = buildApiQuality(
    evidence,
    new Set(findings.map((f) => extractCheckId(f.id))),
  );
  return { target, report };
}

beforeEach(() => {
  counts.clear();
  vi.stubEnv("NEXT_PUBLIC_APP_URL", ORIGIN);
  vi.stubEnv("API_KEY_ENCRYPTION_KEY", "ab".repeat(32));
});

/** What anyone can read, and what a caller with no key is told. */
const PATHS = [
  ...SPECS,
  "/api/v3/finding-types",
  "/api/v4/finding-types",
  "/api/v3/billing/plan-limits",
  "/api/v4/billing/plan-limits",
  "/api/health",
  "/api/health/ready",
  "/api/v3/health",
  "/api/version",
  "/api/whoami-ip",
  // Answered with a 401 that names the scheme.
  "/api/v4/auth/me",
  "/api/v4/history",
  "/api/v3/history",
  // The root of the API, which is no route.
  "/api/v4",
];

// The catalogue of checks is public on purpose, which the authentication item
// asks to have confirmed, and is always sent whole, so there is no next page
// to point at.
const CATALOGUE = ["api-quality-authentication", "api-quality-pagination"];
const BELOW_PASS: Record<string, string[]> = {
  "/api/v3/finding-types": CATALOGUE,
  "/api/v4/finding-types": CATALOGUE,
};

describe("our own API gets our own top grade", () => {
  it.each(PATHS)(
    "%s",
    async (path) => {
      const { target, report } = await grade(path);
      // Without this the scan leaves the report out, and there is no grade.
      expect(wantsApiQuality(target), target.type).toBe(true);
      expect(
        report.items
          .filter((i) => i.status === "warn" || i.status === "fail")
          .map((i) => ({ id: i.id, evidence: i.evidence })),
      ).toEqual(
        (BELOW_PASS[path] ?? []).map((id) => ({
          id,
          evidence: expect.any(Array),
        })),
      );
      expect(report.grade).toBe("A");
    },
    60_000,
  );

  it.each(SPECS)("grades every operation %s offers to anyone", async (spec) => {
    const url = `${ORIGIN}${spec}`;
    const document = parseOpenApi(await (await serve(url)).text(), url)!;
    const open = document.operations.map((o) => o.url);
    expect(open.length).toBeGreaterThan(0);
    expect(open.filter((path) => !PATHS.includes(path))).toEqual([]);
  });
});
