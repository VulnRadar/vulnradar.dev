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
 * - pub() and legacyV3() leaves are public operations: a v4 route once v4 is
 *   live, or until then the v3 alias of one, never an alias to an internal
 *   route (that would be an internal entry left on a versioned URL);
 * - FROZEN leaves are permalinks.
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
      } else if (r.kind === "alias") {
        expect(r.target, `${path} is internal: build it with int()`).toBe("v4");
      } else {
        expect(r.kind).toBe("permalink");
      }
    },
  );

  it.each(all.map((leaf) => [leaf.name, leaf] as const))(
    "API.%s is served by a route file",
    (_name, { value }) => {
      const path = pathOf(value);
      const r = resolveApiPath(path, false, CONFIG_API_SUPPORTED_VERSIONS);
      const canonical = r.kind === "alias" ? r.to : path;
      const served = servingRouteFile(canonical);
      expect(served, canonical).not.toBeNull();
      expect(exportedHttpMethods(served!.abs).length).toBeGreaterThan(0);
    },
  );
});
