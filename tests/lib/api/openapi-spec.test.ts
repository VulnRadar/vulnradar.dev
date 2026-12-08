import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildOpenApiSpec } from "@/lib/api/openapi-spec";
import { resolveApiPath } from "@/lib/api/route-registry";
import {
  REPO_ROOT,
  listApiRouteFiles,
  routeFile,
  spaceFloors,
} from "../../_helpers/api-routes";

/* eslint-disable @typescript-eslint/no-explicit-any -- spec is an untyped
   OpenAPI document; the test walks it structurally. */

describe("buildOpenApiSpec", () => {
  const spec = buildOpenApiSpec("https://example.com") as any;

  it("is a valid-shaped OpenAPI 3.1 document with our own server", () => {
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.info?.title).toBeTruthy();
    expect(spec.info?.version).toBeTruthy();
  });

  // servers[0] must stay relative so a self-hosted deployment, whose compiled
  // APP_URL is the public SaaS host, still points the playground and generated
  // clients at itself. ref: AUDIT-014#apidoc-03
  it("advertises a relative server first and the compiled origin second", () => {
    expect(spec.servers?.[0]?.url).toBe("/api/v3");
    expect(spec.servers?.[1]?.url).toBe("https://example.com/api/v3");
  });

  it("documents the core scan + history + report paths", () => {
    expect(spec.paths["/scan"]?.post).toBeTruthy();
    expect(spec.paths["/scan/status/{id}"]?.get).toBeTruthy();
    expect(spec.paths["/scan/status/{id}"]?.delete).toBeTruthy();
    expect(spec.paths["/history/{id}/report"]?.get).toBeTruthy();

    const fmt = spec.paths["/history/{id}/report"].parameters.find(
      (p: any) => p.name === "format",
    );
    expect(fmt.schema.enum).toContain("sarif");
    expect(fmt.schema.enum).toContain("compliance");
    // The route defaults format to json and accepts `markdown` as an alias for
    // `md`, so the spec must not mark it required or omit the alias.
    // ref: AUDIT-014#apidoc-30
    expect(fmt.required).toBeFalsy();
    expect(fmt.schema.default).toBe("json");
    expect(fmt.schema.enum).toContain("markdown");
  });

  // Every path the spec lists must document all of that route's exported
  // methods; a write-only resource in the spec means a generated SDK and the
  // docs playground silently lose the update and delete operations.
  // ref: AUDIT-014#apidoc-15
  it("documents the mutating methods on the paths it already lists", () => {
    expect(spec.paths["/history"]?.delete).toBeTruthy();
    expect(spec.paths["/history/{id}"]?.patch).toBeTruthy();
    expect(spec.paths["/history/{id}"]?.delete).toBeTruthy();
    expect(spec.paths["/scan/remediation"]?.get).toBeTruthy();
    expect(spec.paths["/scan/remediation"]?.delete).toBeTruthy();
    expect(spec.paths["/schedules"]?.patch).toBeTruthy();
    expect(spec.paths["/schedules"]?.delete).toBeTruthy();
    expect(spec.paths["/teams"]?.patch).toBeTruthy();
    expect(spec.paths["/teams"]?.delete).toBeTruthy();
  });

  // The hand-written list above only catches the ten operations the audit
  // already found. This one is mechanical: it reads every route file the spec
  // names and compares its exported HTTP methods against the operations
  // documented for that path, in BOTH directions. Adding a DELETE to a route
  // the spec already lists, or documenting a method the route dropped, now
  // fails here rather than shipping a spec that lies about the API.
  // ref: AUDIT-014#apidoc-15
  it("documents exactly the methods each listed route actually exports", () => {
    const METHODS = ["get", "post", "put", "patch", "delete"] as const;
    const mismatches: string[] = [];

    for (const [specPath, item] of Object.entries(
      spec.paths as Record<string, any>,
    )) {
      // OpenAPI templating ({id}) maps onto Next's dynamic segments ([id]),
      // and the v3 tail onto wherever that route's file lives now.
      const file = join(
        REPO_ROOT,
        routeFile(specPath.slice(1).replace(/\{(\w+)\}/g, "[$1]")),
      );
      if (!existsSync(file)) {
        mismatches.push(`${specPath}: no route file at ${file}`);
        continue;
      }
      const source = readFileSync(file, "utf8");
      // Both export styles are in use here: `export async function GET` and
      // `export const GET = withErrorHandling(...)`.
      const exported = METHODS.filter((m) =>
        new RegExp(
          `export\\s+(?:async\\s+)?(?:function|const)\\s+${m.toUpperCase()}\\b`,
        ).test(source),
      );
      const documented = METHODS.filter((m) => Boolean(item[m]));

      const missing = exported.filter((m) => !documented.includes(m));
      const extra = documented.filter((m) => !exported.includes(m));
      if (missing.length || extra.length) {
        mismatches.push(
          `${specPath}: undocumented [${missing.join(", ")}], documented but not exported [${extra.join(", ")}]`,
        );
      }
    }

    expect(mismatches).toEqual([]);
  });

  // The check above compares the spec against the ROUTES it already names, so
  // it is silent about a route the spec omits entirely. That is how the two
  // hand-maintained descriptions of this API drifted: /docs/api gained cards
  // for scan/authenticated, verify-batch, history/{id}/summary, crawl/discover,
  // discover/progress, reputation and browser/sessions while the spec never
  // did, and the docs playground reads the SPEC, so those endpoints were
  // documented in prose and unreachable from the tool built to call them.
  // ref: AUDIT-015#api-03
  const DOCS_PAGE = join(process.cwd(), "app/docs/api/page.tsx");

  /** Every { method, path } pair in the docs page's `endpoints` array. */
  function docsEndpoints(): { method: string; path: string }[] {
    const source = readFileSync(DOCS_PAGE, "utf8");
    const out: { method: string; path: string }[] = [];
    const re =
      /method:\s*"(GET|POST|PUT|PATCH|DELETE)",\s*\n\s*path:\s*"([^"]+)"/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(source)) !== null) {
      out.push({ method: m[1].toLowerCase(), path: m[2] });
    }
    return out;
  }

  it("finds the endpoint cards on the docs page (guards the parser below)", () => {
    expect(docsEndpoints().length).toBeGreaterThan(30);
  });

  it("documents in the spec every v3 endpoint the docs page has a card for", () => {
    // /api/version and /api/health are deliberately outside the /api/v3 base
    // URL (a client calls them before it knows which version to use), so
    // neither can be a path in a spec whose server is /api/v3. They are the
    // only legitimate exemptions.
    const EXEMPT = new Set([
      "/api/version (not under /api/v3)",
      "/api/health (not under /api/v3)",
    ]);
    const missing: string[] = [];

    for (const { method, path } of docsEndpoints()) {
      if (EXEMPT.has(path)) continue;
      // Cards write query strings into the path for readability
      // ("/domains?id={id}"); the spec models those as parameters.
      const specPath = path.split("?")[0];
      const item = (spec.paths as Record<string, any>)[specPath];
      if (!item?.[method]) {
        missing.push(`${method.toUpperCase()} ${specPath}`);
      }
    }

    expect(missing).toEqual([]);
  });

  // The other direction, for the endpoints that matter most: anything an API
  // KEY can reach is by definition part of the integrator surface, so it has to
  // be in the machine-readable description. A route that authenticates a Bearer
  // key and is absent from the spec is an endpoint no generated client knows
  // exists. Since 4.0.0 that description is the v4 document, and a key reaches
  // nothing outside /api/v4. GET /auth/me used to be exempt as an identity
  // read; the v4 document lists it. ref: AUDIT-015#api-03
  it("documents in the v4 document every route an API key can authenticate against", () => {
    const v4 = buildOpenApiSpec("https://example.com", "v4") as any;
    const shape = (template: string) => template.replace(/:\w+|\{\w+\}/g, "*");
    const documented = new Set(Object.keys(v4.paths).map(shape));

    const SPACES = ["v3", "v4", "internal", "root"] as const;
    const routes = listApiRouteFiles({ spaces: SPACES });
    const floors = spaceFloors();
    for (const space of ["v3", "v4", "internal"] as const) {
      expect(
        routes.filter((route) => route.space === space).length,
        space,
      ).toBeGreaterThanOrEqual(floors[space]);
    }

    const missing: string[] = [];
    let keyRoutes = 0;
    for (const route of routes) {
      // Comments stripped first, so a route that merely names validateApiKey
      // in prose does not count as authenticating with one. The history and
      // auth/me helpers authenticate the key for the routes that call them.
      const source = readFileSync(route.abs, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      if (
        !/\b(?:validateApiKey|authenticateApiKey|authenticateHistoryCaller|meForApiKey)\s*\(/.test(
          source,
        )
      )
        continue;
      keyRoutes++;
      if (route.space !== "v4") {
        missing.push(`${route.file}: takes an API key outside /api/v4`);
      } else if (
        !documented.has(shape(route.template.slice("/api/v4".length)))
      ) {
        missing.push(route.file);
      }
    }

    // Guards the walk itself: a broken traversal would find no key routes and
    // pass with an empty `missing`, which is the failure mode a coverage test
    // most needs to be immune to.
    expect(keyRoutes).toBeGreaterThan(10);
    expect(missing).toEqual([]);
    expect(v4.paths["/auth/me"]?.get?.operationId).toBe("auth.me");
  });

  it("declares the bearer API-key security scheme", () => {
    expect(spec.components.securitySchemes.apiKey.scheme).toBe("bearer");
    expect(spec.security).toEqual([{ apiKey: [] }]);
  });

  // The document describes the hosted service, which runs over HTTPS, where
  // the session cookie carries the __Host- prefix. A spec consumer sending
  // the plain name is signed out.
  it("names the session cookie as production sets it", () => {
    const cookie = spec.components.securitySchemes.cookieAuth;
    expect(cookie.in).toBe("cookie");
    expect(cookie.name).toBe("__Host-vulnradar_session");
    expect(cookie.description).toMatch(/without HTTPS/);
    expect(cookie.description).toContain("vulnradar_session");
  });

  it("has no broken $refs: every $ref resolves within the document", () => {
    const refs: string[] = [];
    const walk = (v: any) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") {
        for (const [k, val] of Object.entries(v)) {
          if (k === "$ref" && typeof val === "string") refs.push(val);
          else walk(val);
        }
      }
    };
    walk(spec);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      const path = ref.replace(/^#\//, "").split("/");
      let node: any = spec;
      for (const seg of path) node = node?.[seg];
      expect(node, `broken $ref: ${ref}`).toBeTruthy();
    }
  });
});

// /api/v3/openapi.json now serves the snapshot of this builder's document, so
// the paths a v3 client generated from it must keep reaching a route file
// after the move, through the alias or permalink middleware resolves.
describe("the frozen v3 document", () => {
  const snapshot = JSON.parse(
    readFileSync(join(REPO_ROOT, "lib/api/openapi-v3.snapshot.json"), "utf8"),
  ) as { paths: Record<string, unknown> };

  it("is served from a permalink, which is never retired", () => {
    expect(resolveApiPath("/api/v3/openapi.json", false).kind).toBe(
      "permalink",
    );
  });

  it("resolves every path to an existing route file", () => {
    const unresolved: string[] = [];
    for (const path of Object.keys(snapshot.paths)) {
      const raw = `/api/v3${path.replace(/\{(\w+)\}/g, ":$1")}`;
      const resolved = resolveApiPath(raw, true);
      const target =
        resolved.kind === "alias"
          ? resolved.to
          : resolved.kind === "permalink"
            ? resolved.link.template
            : null;
      const file = target && `app${target.replace(/:(\w+)/g, "[$1]")}/route.ts`;
      if (!file || !existsSync(join(REPO_ROOT, file))) {
        unresolved.push(`${path} -> ${resolved.kind} ${file ?? ""}`);
      }
    }
    expect(Object.keys(snapshot.paths).length).toBeGreaterThan(30);
    expect(unresolved).toEqual([]);
  });
});
