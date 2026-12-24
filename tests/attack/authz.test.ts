/**
 * Black-box: the booted image lets exactly the reviewed anonymous routes
 * through without a session, and refuses every other route at the door.
 *
 * Which routes are anonymous is the route registry's call: every permalink,
 * the v4 operations marked `bearer: "none"`, and the exact INTERNAL_ANONYMOUS
 * templates (wave 3e reviewed that list, and CODEOWNERS reviews every change
 * to it). The unit suites prove the middleware reads the registry correctly
 * on requests built in memory; this asks the container the Self-host smoke
 * test just booted, so a route the compiled middleware misses, or a handler
 * that answers before the gate, shows up here.
 *
 * "Refused at the door" is the middleware's own answer: a 401 whose body says
 * "Authentication required.". A handler may still refuse an anonymous route's
 * request for its own reasons (a missing token, an empty body), and that is
 * not this suite's concern; what it pins is who gets past the gate.
 *
 * Skipped unless VULNRADAR_ATTACK_URL names that container. Only that address
 * is contacted, one request at a time, each with X-Forwarded-Proto: https and
 * the container's own Origin, so neither the plain-HTTP redirect nor the
 * Origin check is the answer.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { PREFIX, resolveApiPath } from "@/lib/api/route-registry";
import { CONFIG_API_SUPPORTED_VERSIONS } from "@/lib/config/config-values";
import {
  REPO_ROOT,
  exportedHttpMethods,
  listApiRouteFiles,
  type ApiRouteFile,
  type RouteMethod,
} from "../_helpers/api-routes";

const BASE = process.env.VULNRADAR_ATTACK_URL?.replace(/\/+$/, "");

/** The middleware's refusal of a request that carries no credential. */
const DOOR_REFUSAL = "Authentication required.";

const SELF_ORIGIN = (() => {
  if (!BASE) return "";
  return `https://${new URL(BASE).host}`;
})();

/**
 * The URL a client reaches a route file at. While v4 is not switched on, a
 * v4 file is served only through its v3 alias, so that is the URL probed.
 */
function probePath(template: string): string {
  const concrete = template
    .split("/")
    .map((segment) => (segment.startsWith(":") ? "probe-1" : segment))
    .join("/");
  const v4Live = CONFIG_API_SUPPORTED_VERSIONS.includes("v4");
  return !v4Live && concrete.startsWith(`${PREFIX.V4}/`)
    ? `${PREFIX.V3}${concrete.slice(PREFIX.V4.length)}`
    : concrete;
}

/** Whether the registry lets a path through with no credential, as middleware decides it. */
function anonymousInRegistry(path: string): boolean {
  const r = resolveApiPath(path, false, CONFIG_API_SUPPORTED_VERSIONS);
  switch (r.kind) {
    case "permalink":
      return true;
    case "v4":
      return r.route?.bearer === "none";
    case "internal":
      return r.anonymous;
    case "alias":
      return r.target === "v4"
        ? r.route?.bearer === "none"
        : anonymousInRegistry(r.to);
    default:
      return false;
  }
}

interface Probe {
  route: ApiRouteFile;
  method: RouteMethod;
  path: string;
  anonymous: boolean;
}

const probes: Probe[] = listApiRouteFiles({
  spaces: ["v3", "v4", "internal", "root"],
})
  .filter((route) => !route.template.includes("*"))
  .flatMap((route) =>
    exportedHttpMethods(route.abs)
      // OPTIONS and HEAD carry no body to read a refusal from.
      .filter((method) => method !== "OPTIONS" && method !== "HEAD")
      .map((method) => {
        const path = probePath(route.template);
        return { route, method, path, anonymous: anonymousInRegistry(path) };
      }),
  );

const label = (p: Probe) => `${p.method} ${p.path}`;

async function send(p: Probe): Promise<{ status: number; body: string }> {
  const withBody = p.method !== "GET" && p.method !== "HEAD";
  const res = await fetch(`${BASE}${p.path}`, {
    method: p.method,
    redirect: "manual",
    headers: {
      "X-Forwarded-Proto": "https",
      Origin: SELF_ORIGIN,
      ...(withBody ? { "Content-Type": "application/json" } : {}),
    },
    body: withBody ? "{}" : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  return { status: res.status, body: await res.text() };
}

function refusedAtTheDoor(a: { status: number; body: string }): boolean {
  if (a.status !== 401) return false;
  try {
    const parsed = JSON.parse(a.body) as { code?: unknown; error?: unknown };
    return parsed.code === "UNAUTHENTICATED" && parsed.error === DOOR_REFUSAL;
  } catch {
    return false;
  }
}

describe("the walk", () => {
  it("probes every route file and method, the reviewed anonymous ones among them", () => {
    expect(probes.length).toBeGreaterThan(200);
    const anonymous = probes.filter((p) => p.anonymous);
    expect(anonymous.length).toBeGreaterThan(30);
    expect(probes.length - anonymous.length).toBeGreaterThan(150);
    expect(anonymous.map(label)).toEqual(
      expect.arrayContaining([
        "GET /api/v3/health",
        "POST /api/internal/auth/login",
        "GET /api/internal/config/client",
        "GET /api/v4/finding-types",
      ]),
    );
    expect(probes.filter((p) => !p.anonymous).map(label)).toEqual(
      expect.arrayContaining([
        "GET /api/internal/admin",
        "GET /api/internal/badge/scans",
        "POST /api/internal/stripe/setup-webhook",
        "GET /api/v4/history",
      ]),
    );
  });

  it("names the refusal the middleware really sends", () => {
    const source = readFileSync(join(REPO_ROOT, "middleware.ts"), "utf8");
    expect(source).toContain(`fail(401, "UNAUTHENTICATED", "${DOOR_REFUSAL}"`);
  });
});

describe.skipIf(!BASE)("anonymous requests against the booted image", () => {
  it(
    "pass the door on every reviewed anonymous route",
    { timeout: 600_000 },
    async () => {
      let checked = 0;
      for (const p of probes.filter((probe) => probe.anonymous)) {
        const a = await send(p);
        expect(refusedAtTheDoor(a), `${label(p)}: ${a.status} ${a.body}`).toBe(
          false,
        );
        checked++;
      }
      expect(checked).toBeGreaterThan(30);
    },
  );

  it(
    "are refused at the door on every other route",
    { timeout: 600_000 },
    async () => {
      let checked = 0;
      for (const p of probes.filter((probe) => !probe.anonymous)) {
        const a = await send(p);
        expect(refusedAtTheDoor(a), `${label(p)}: ${a.status} ${a.body}`).toBe(
          true,
        );
        checked++;
      }
      expect(checked).toBeGreaterThan(150);
    },
  );
});
