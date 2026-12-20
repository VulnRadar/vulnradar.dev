import { describe, expect, it } from "vitest";
import {
  loadCorpus,
  judgeCase,
  runCase,
  type CorpusCase,
} from "../corpus/_harness";
import { API_EXPOSURE_PATTERNS, pack } from "@/lib/scanner/packs/api-exposure";
import { assertLinear } from "../inventory/_assert-linear";

/**
 * The api-exposure pack over its own corpus cases, with no network: each check
 * must fire on the real thing, say what it saw, and stay quiet on the
 * look-alikes (a public API reference, a demo GraphiQL, a page that only
 * writes the tool's name, a single-page app that answers every path).
 */

const cases = loadCorpus().filter((c) => c.id.startsWith("api-exposure/"));
const byName = (name: string): CorpusCase => {
  const c = cases.find((x) => x.id === `api-exposure/${name}`);
  if (!c) throw new Error(`no case ${name}`);
  return c;
};
const fired = (name: string, checkId: string) =>
  runCase(byName(name)).fired.find((f) => f.checkId === checkId);

const checks = [...pack.pageChecks, ...pack.pathProbes];

describe("api-exposure corpus", () => {
  it("has a true-positive and a look-alike case", () => {
    expect(cases.filter((c) => c.expect.kind === "true-positive")).not.toEqual(
      [],
    );
    expect(cases.filter((c) => c.expect.kind === "look-alike")).not.toEqual([]);
  });

  for (const c of cases) {
    it(`${c.id} behaves as its expect.json says`, () => {
      const problems = judgeCase(c, runCase(c), new Set(), new Set());
      expect(problems).toEqual([]);
    });
  }
});

describe("api-exposure evidence", () => {
  it("names the internal operations the document lists", () => {
    const f = fired(
      "openapi-lists-internal-operations",
      "api-openapi-internal-operations-listed",
    );
    expect(f?.evidence).toContain("3 of its 5 operations");
    expect(f?.evidence).toContain("POST /internal/reindex (tag internal)");
    expect(f?.evidence).toContain("GET /reports/export (x-internal)");
  });

  it("names the request that carries a typed credential and never the value", () => {
    const f = fired(
      "postman-collection-typed-token",
      "api-postman-collection-literal-credential",
    );
    expect(f?.evidence).toContain('"Create order"');
    expect(f?.evidence).toContain("Authorization header");
    expect(f?.evidence).not.toMatch(/vr_test_/);
    expect(f?.excerpt ?? "").not.toMatch(/vr_test_/);
  });

  it("reads the schema as Postman's only when the URL starts with Postman's host", () => {
    const c = byName("postman-collection-typed-token");
    const elsewhere = c.body.replace(
      /https:\/\/schema\.getpostman\.com/,
      "https://evil.example.test/?u=schema.getpostman.com",
    );
    expect(elsewhere).not.toBe(c.body);
    const ids = runCase({ ...c, body: elsewhere }).fired.map((f) => f.checkId);
    expect(ids).not.toContain("api-postman-collection-literal-credential");
  });

  it("lists the routes it read", () => {
    const f = fired(
      "route-table-in-not-found",
      "api-route-table-in-json-response",
    );
    expect(f?.evidence).toContain("5 routes");
    expect(f?.evidence).toContain("GET /api/users");
  });

  it("names the framework asset the page loads", () => {
    const f = fired(
      "drf-browsable-api-page",
      "api-django-rest-framework-browsable-api",
    );
    expect(f?.evidence).toContain(
      "/static/rest_framework/css/bootstrap.min.css",
    );
  });

  it("names what each probe found at its path", () => {
    const docs = "well-known-api-docs-and-tools";
    expect(
      fired(docs, "api-openapi-document-at-well-known-path")?.evidence,
    ).toContain('titled "Shop API"');
    expect(fired(docs, "api-graphql-ide-path-served")?.evidence).toContain(
      "GraphiQL is served at https://shop.example.test/graphiql",
    );
    expect(
      fired(docs, "api-spring-data-rest-profile-exposed")?.evidence,
    ).toContain("2 repository descriptions: orders, customers");
    expect(fired(docs, "api-swagger-ui-path-served")?.evidence).toContain(
      "Swagger UI is served at",
    );
    expect(
      fired(docs, "api-swagger-resources-index-exposed")?.evidence,
    ).toContain("default at /v2/api-docs");
    expect(fired(docs, "api-hal-browser-path-served")?.evidence).toContain(
      "The HAL Browser is served at",
    );
    const files = "soap-rest-odata-and-schema-files";
    expect(
      fired(files, "api-wsdl-document-at-service-path")?.evidence,
    ).toContain("GetOrder, CancelOrder");
    expect(
      fired(files, "api-wadl-document-at-application-path")?.evidence,
    ).toContain("orders, orders/{id}");
    expect(
      fired(files, "api-odata-metadata-at-well-known-path")?.evidence,
    ).toContain("Orders, Customers");
    expect(
      fired(files, "api-graphql-schema-sdl-at-well-known-path")?.evidence,
    ).toContain("Query");
  });
});

describe("api-exposure pack declarations", () => {
  it("builds fourteen checks", () => {
    expect(checks).toHaveLength(14);
    expect(new Set(checks.map((c) => c.id)).size).toBe(14);
  });

  it("leaves quick scans to the critical packs and sends only GET", () => {
    expect(pack.pathProbes.filter((p) => p.scanTier === "quick")).toHaveLength(
      0,
    );
    for (const p of pack.pathProbes) expect(p.method).toBe("GET");
  });

  it("states a class, a CWE and OWASP, an explanation and fix steps for each", () => {
    for (const c of checks) {
      expect(c.category as string, c.id).toBe("api");
      expect(c.evidenceClass, c.id).toBeTruthy();
      expect(c.evidenceNote ?? "", c.id).not.toBe("");
      expect(c.cwe, c.id).toMatch(/^CWE-\d+$/);
      expect(c.fixSteps.length, c.id).toBeGreaterThan(0);
      expect(c.codeExamples.length, c.id).toBeGreaterThan(0);
      expect(c.references.length, c.id).toBeGreaterThan(0);
      const seo = c.seoDescription ?? "";
      expect(seo.length, c.id).toBeGreaterThanOrEqual(90);
      expect(seo.length, c.id).toBeLessThanOrEqual(150);
    }
  });

  it("writes no em dash, en dash or middle dot", () => {
    for (const c of checks) {
      const text = JSON.stringify([
        c.title,
        c.description,
        c.riskImpact,
        c.explanation,
        c.fixSteps,
        c.evidenceNote,
        c.seoDescription,
      ]);
      expect(text, c.id).not.toMatch(/[—–·]/);
    }
  });
});

describe("api-exposure patterns", () => {
  it("runs in linear time on adversarial input", () => {
    for (const re of API_EXPOSURE_PATTERNS) assertLinear(re);
  });
});

describe("api-exposure edge cases", () => {
  const route = pack.pageChecks.find(
    (c) => c.id === "api-route-table-in-json-response",
  )!;
  const ctxFor = (body: string) =>
    ({ url: "https://api.example.test/x", body }) as Parameters<
      typeof route.run
    >[0];

  it("reads a route table keyed by method and path", () => {
    const hit = route.run(
      ctxFor(
        JSON.stringify({
          routes: {
            "GET /a": "listA",
            "POST /a": "makeA",
            "DELETE /a/:id": "dropA",
          },
        }),
      ),
    );
    expect(hit).toMatchObject({
      evidence: expect.stringContaining("3 routes"),
    });
  });

  it("reads routes written as objects with a method and a path", () => {
    const hit = route.run(
      ctxFor(
        JSON.stringify([
          { path: "/a", methods: ["GET", "POST"] },
          { path: "/b", method: "GET" },
          { path: "/c", method: "delete" },
        ]),
      ),
    );
    expect(hit).toMatchObject({
      evidence: expect.stringContaining("GET|POST /a"),
    });
  });

  it("needs three routes and ignores text that is not JSON", () => {
    expect(
      route.run(ctxFor(JSON.stringify({ routes: ["GET /a", "GET /b"] }))),
    ).toBeNull();
    expect(
      route.run(ctxFor("<html>routes: GET /a GET /b GET /c</html>")),
    ).toBeNull();
    expect(route.run(ctxFor("{ not json"))).toBeNull();
  });
});

describe("api-exposure review fixes", () => {
  const ide = pack.pathProbes.find(
    (p) => p.id === "api-graphql-ide-path-served",
  )!;
  const answer = (body: string) => ({
    url: "https://shop.example.test/altair",
    status: 200,
    headers: new Headers({ "content-type": "text/html" }),
    bytes: new Uint8Array(),
    body,
  });

  it("does not take a page titled with the word Altair for the GraphQL client", () => {
    expect(
      ide.verify(
        answer(
          "<html><head><title>Altair - Simulation software</title></head></html>",
        ),
        null,
      ),
    ).toBeNull();
    expect(
      ide.verify(
        answer(
          "<html><head><title>Altair GraphQL Client</title></head></html>",
        ),
        null,
      ),
    ).not.toBeNull();
  });

  it("keeps the internal-operations finding out of the document dedupe group", () => {
    const internal = pack.pageChecks.find(
      (c) => c.id === "api-openapi-internal-operations-listed",
    )!;
    expect(internal.dedupeGroup).toBeUndefined();
  });
});
