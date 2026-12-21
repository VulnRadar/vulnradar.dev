import { describe, expect, it } from "vitest";

import {
  PERMALINKS,
  V3_PERMALINKS,
  resolveApiPath,
  successorOf,
} from "@/lib/api/route-registry";
import {
  exportedHttpMethods,
  listApiRouteFiles,
  readPre40Routes,
  readRouteMoves,
  servingRouteFile,
} from "../_helpers/api-routes";

/**
 * Every URL the API answered before 4.0.0 still answers, from the file the
 * moves map says it moved to (spec 12.1 item 2).
 *
 * For each row of the frozen pre-4.0 inventory and each method it exported:
 * resolve the path the way middleware does, find the file the router serves
 * the canonical path from, and require it to be exactly the file
 * tests/fixtures/api-route-moves.json names for that row, exporting that
 * method. The [...path] catch-all is never an acceptable answer: it exports
 * every method, so accepting it would let a deleted alias, a mistyped
 * template or a file in the wrong directory pass. Identity, not "some file
 * answers": a dynamic route next door can export the right method and still
 * be the wrong route.
 */

const sample = (template: string) =>
  template.replace(/:(\w+)/g, (_, name: string) => `${name}-1`);

const routes = listApiRouteFiles();
const moves = readRouteMoves().moves;
const rows = readPre40Routes();
const permalinkTemplates = new Set(
  [...PERMALINKS, ...V3_PERMALINKS].map((link) => link.template),
);

/**
 * Methods the inventory recorded that a reviewed change deleted before the
 * move, each with its reason. The URL still reaches its route; the method
 * answers 405 there, as it did before the move.
 */
const METHODS_REMOVED_SINCE: Record<string, string> = {
  "POST /api/v3/billing":
    "the duplicate subscription cancel, deleted so one implementation is left (owner decision D8, sec-money-6)",
  "GET /api/v3/stripe/setup-products":
    "a state-changing GET any site could trigger by navigation; it is a POST behind the password and a second factor now",
  "GET /api/v3/stripe/setup-webhook":
    "a state-changing GET any site could trigger by navigation, which also returned the signing secret; it is a POST behind the password and a second factor now",
};

/** The session half of auth/me is new in 4.0.0; a v3 call without a key lands there. */
const AUTH_ME_SESSION = "app/api/internal/auth/me/route.ts";

interface Case {
  label: string;
  path: string;
  bearer: boolean;
  method: string;
  expected: string;
}

const cases: Case[] = rows.flatMap((row) => {
  const path = sample(row.template);
  const target = moves[row.file] ?? row.file;
  return row.methods.flatMap((method) => {
    if (row.template === "/api/v3/auth/me") {
      return [
        {
          label: `${method} ${path} (Bearer)`,
          path,
          bearer: true,
          method,
          expected: target,
        },
        {
          label: `${method} ${path} (cookie)`,
          path,
          bearer: false,
          method,
          expected: AUTH_ME_SESSION,
        },
      ];
    }
    return [
      {
        label: `${method} ${path}`,
        path,
        bearer: false,
        method,
        expected: target,
      },
    ];
  });
});

describe("every pre-4.0 URL still reaches its route", () => {
  it("checks every row and method of the inventory", () => {
    expect(rows).toHaveLength(170);
    expect(cases.length).toBeGreaterThan(240);
  });

  it.each(cases.map((c) => [c.label, c] as const))("%s", (_label, c) => {
    const r = resolveApiPath(c.path, c.bearer, []);
    // A v3 permalink that moved is a one-line re-export of its new address,
    // so the route that answers is the one there. The v3 document is not:
    // it answers from its own file until it retires.
    const moved =
      r.kind === "permalink" &&
      PERMALINKS.some((link) => link.template === r.link.successor);
    const canonical =
      r.kind === "alias"
        ? r.to
        : r.kind === "permalink"
          ? moved
            ? successorOf(r.link, r.path)
            : r.path
          : null;
    expect(canonical, `${c.label} resolved to ${r.kind}`).not.toBeNull();
    const served = servingRouteFile(canonical ?? "", routes);
    expect(served?.file, `${c.label} -> ${canonical}`).toBe(c.expected);
    if (c.label in METHODS_REMOVED_SINCE) return;
    expect(exportedHttpMethods(served!.abs)).toContain(c.method);
  });

  it("answers every permalink at its own URL, with no rewrite", () => {
    for (const row of rows.filter((r) => permalinkTemplates.has(r.template))) {
      const path = sample(row.template);
      const r = resolveApiPath(path, true, ["v3", "v4"]);
      expect(r.kind, path).toBe("permalink");
      const served = servingRouteFile(path, routes);
      expect(served?.file, path).toBe(row.file);
      expect(exportedHttpMethods(served!.abs).sort(), path).toEqual(
        [...row.methods].sort(),
      );
    }
  });
});

describe("S12: static beats dynamic beside the badge token", () => {
  it.each([
    ["GET", "/api/v3/badge/scans", "app/api/internal/badge/scans/route.ts"],
    ["POST", "/api/v3/badge/site", "app/api/internal/badge/site/route.ts"],
    ["PATCH", "/api/v3/badge/site", "app/api/internal/badge/site/route.ts"],
    ["DELETE", "/api/v3/badge/site", "app/api/internal/badge/site/route.ts"],
  ])("%s %s reaches the internal session route", (method, path, file) => {
    const r = resolveApiPath(path, false, []);
    expect(r).toMatchObject({ kind: "alias", target: "internal" });
    if (r.kind !== "alias") return;
    expect(servingRouteFile(r.to, routes)?.file).toBe(file);
    expect(exportedHttpMethods(servingRouteFile(r.to, routes)!.abs)).toContain(
      method,
    );
    const target = resolveApiPath(r.to, false, []);
    expect(target).toMatchObject({ kind: "internal", anonymous: false });
  });

  it.each([`/api/v3/badge/${"a".repeat(64)}`, "/api/v3/badge/abc"])(
    "%s stays the token permalink",
    (path) => {
      const r = resolveApiPath(path, false, []);
      expect(r.kind).toBe("permalink");
      expect(servingRouteFile(path, routes)?.file).toBe(
        "app/api/v3/badge/[token]/route.ts",
      );
    },
  );
});
