import { describe, expect, it } from "vitest";

import { PREFIX, resolveApiPath } from "@/lib/api/route-registry";
import { API } from "@/lib/config/client-constants";
import { CONFIG_API_SUPPORTED_VERSIONS } from "@/lib/config/config-values";
import {
  exportedHttpMethods,
  servingRouteFile,
} from "../../_helpers/api-routes";

/**
 * Every leaf of the API map is built by the helper of the space its route
 * lives in (lib/config/client-constants.ts names them), and the registry
 * middleware reads must agree:
 *
 * - int() leaves resolve to /api/internal;
 * - pub() leaves are public operations at /api/v4, each a registered v4 route;
 * - FROZEN leaves are permalinks.
 *
 * No leaf is a v3 alias: that is how an internal entry left on a versioned
 * URL, or a public one still on /api/v3, would show up.
 *
 * And each one is served by a real route file, never by the catch-all, so a
 * map entry cannot point at a path nothing answers.
 */

type Leaf = { name: string; value: string };

function leaves(node: unknown, name: string): Leaf[] {
  if (typeof node === "string") return [{ name, value: node }];
  if (typeof node === "function") {
    const args = Array.from({ length: Math.max(node.length, 1) }, (_, i) =>
      i === 0 ? "id-1" : "pdf",
    );
    return [{ name, value: (node as (...a: string[]) => string)(...args) }];
  }
  if (node && typeof node === "object") {
    return Object.entries(node).flatMap(([key, child]) =>
      leaves(child, name ? `${name}.${key}` : key),
    );
  }
  return [];
}

/**
 * Entries that are a base a caller appends one segment to, not a route of
 * their own: the badge image URL takes its token, a shared report its token.
 */
const BASES: Record<string, string> = {
  BADGE: "an embed URL is this base plus the badge token",
  SHARED: "a shared report is this base plus its token",
};

/**
 * Entries added ahead of the route that answers them, so the clusters that
 * build those routes in parallel share one set of names. Each is checked
 * against the registry like any other entry; only the route file may still
 * be missing. Remove an entry once its route has landed.
 */
const ROUTE_BUILT_LATER: Record<string, string> = {
  ADMIN_BACKUP_TARGETS: "backup-targets-core, wave 8e3",
  ADMIN_BACKUP_TARGET: "backup-targets-core, wave 8e3",
  ADMIN_BACKUP_TARGET_TEST: "backup-targets-core, wave 8e3",
  ADMIN_BACKUP_TARGET_SYNC: "backup-targets-core, wave 8e3",
  ADMIN_BACKUP_TARGET_OBJECTS: "backup-targets-core, wave 8e3",
  ADMIN_BACKUP_TARGET_FETCH: "backup-targets-core, wave 8e3",
  ADMIN_BACKUP_TARGET_DOWNLOAD: "backup-targets-core, wave 8e3",
};

const all = leaves(API, "").map((leaf) =>
  leaf.name in BASES ? { ...leaf, value: `${leaf.value}/token-1` } : leaf,
);
const pathOf = (value: string) => value.split("?")[0];

describe("the API map against the route registry", () => {
  it("finds the whole map", () => {
    expect(all.length).toBeGreaterThan(100);
  });

  it.each(all.map((leaf) => [leaf.name, leaf] as const))(
    "API.%s resolves to the space of the helper that built it",
    (_name, { value }) => {
      const path = pathOf(value);
      const r = resolveApiPath(path, false, CONFIG_API_SUPPORTED_VERSIONS);
      if (path.startsWith(`${PREFIX.INTERNAL}/`)) {
        expect(r.kind).toBe("internal");
      } else if (path.startsWith(`${PREFIX.V4}/`)) {
        expect(r).toMatchObject({ kind: "v4" });
        expect(r.kind === "v4" && r.route).toBeTruthy();
      } else {
        expect(r.kind, `${path} is neither pub(), int() nor FROZEN`).toBe(
          "permalink",
        );
      }
    },
  );

  it("only waits for routes the map really names", () => {
    const names = new Set(all.map((leaf) => leaf.name));
    for (const name of Object.keys(ROUTE_BUILT_LATER)) {
      expect(names.has(name), name).toBe(true);
    }
  });

  // The waiting list expires: a route that has landed, at the mapped path or
  // anywhere else the entry could be served from, fails here until its entry is
  // removed and the normal check below takes over. Without this a route built
  // at a different path than the map says would pass silently.
  it.each(Object.keys(ROUTE_BUILT_LATER))(
    "API.%s still waits for its route file, or comes off the waiting list",
    (name) => {
      const leaf = all.find((l) => l.name === name)!;
      const path = pathOf(leaf.value);
      const r = resolveApiPath(path, false, CONFIG_API_SUPPORTED_VERSIONS);
      const canonical = r.kind === "alias" ? r.to : path;
      expect(servingRouteFile(canonical), canonical).toBeNull();
    },
  );

  it.each(
    all
      .filter((leaf) => !(leaf.name in ROUTE_BUILT_LATER))
      .map((leaf) => [leaf.name, leaf] as const),
  )("API.%s is served by a route file", (_name, { value }) => {
    const path = pathOf(value);
    const r = resolveApiPath(path, false, CONFIG_API_SUPPORTED_VERSIONS);
    const canonical = r.kind === "alias" ? r.to : path;
    const served = servingRouteFile(canonical);
    expect(served, canonical).not.toBeNull();
    expect(exportedHttpMethods(served!.abs).length).toBeGreaterThan(0);
  });
});

describe("the public and the internal entries", () => {
  const PUBLIC = [
    "SCAN",
    "SCAN_STATUS",
    "SCAN_CRAWL",
    "SCAN_CRAWL_DISCOVER",
    "SCAN_DISCOVER",
    "SCAN_DISCOVER_PROGRESS",
    "SCAN_AUTHENTICATED",
    "SCAN_BULK",
    "SCAN_VERIFY",
    "SCAN_VERIFY_BATCH",
    "DEMO_SCAN",
    "HISTORY",
    "HISTORY_ITEM",
    "HISTORY_SUMMARY",
    "HISTORY_REPORT",
    "FINDING_TYPES",
    "OPENAPI",
  ];
  const INTERNAL = [
    "HISTORY_SHARE",
    "HISTORY_SHARE_PUBLICLY_LISTED",
    "HISTORY_DELETE",
    "HISTORY_RESOLVE",
    "SUPPORT_TICKET_TRANSLATE",
    "SCAN_REFRESH_DNS",
    "SCAN_REFRESH_PORTS",
    "SCAN_REFRESH_SCREENSHOT",
    "ACCOUNT_UI_STATE",
    "ACCOUNT_GETTING_STARTED",
    "HISTORY_BENCHMARK",
    "SCAN_FINDING_RECHECK",
    "ADMIN_BACKUP_TARGETS",
    "ADMIN_BACKUP_TARGET",
    "ADMIN_BACKUP_TARGET_TEST",
    "ADMIN_BACKUP_TARGET_SYNC",
    "ADMIN_BACKUP_TARGET_OBJECTS",
    "ADMIN_BACKUP_TARGET_FETCH",
    "ADMIN_BACKUP_TARGET_DOWNLOAD",
  ];
  const byName = new Map(all.map((leaf) => [leaf.name, leaf.value]));

  it.each(PUBLIC)("API.%s is a v4 path", (name) => {
    expect(byName.get(name), name).toMatch(/^\/api\/v4\//);
  });

  it.each(INTERNAL)("API.%s is an internal path", (name) => {
    expect(byName.get(name), name).toMatch(/^\/api\/internal\//);
  });

  it("keeps the v3 OpenAPI document at its permalink", () => {
    expect(API.OPENAPI_V3).toBe("/api/v3/openapi.json");
  });
});
