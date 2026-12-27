import { describe, expect, it } from "vitest";
import { linkWithRel } from "@/lib/scanner/openapi-doc";
import {
  MAX_MATCHED_OPERATIONS,
  describedByLink,
  matchOperation,
  operationsToMatch,
  parseOpenApi,
  type OpenApiOperation,
} from "@/lib/scanner/api-quality/openapi-match";

const DOC_URL = "https://api.example.test/openapi.json";

const doc = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    openapi: "3.1.0",
    info: { title: "T", version: "1" },
    servers: [{ url: "/v1" }],
    paths: {
      "/status": {
        get: {
          responses: {
            "200": { content: { "application/json": {} } },
            "503": {},
          },
        },
      },
      "/items/{id}": { get: { responses: { "200": {} } } },
      "/search": {
        get: {
          parameters: [{ name: "q", in: "query", required: true }],
          responses: { "200": {} },
        },
      },
      "/me": {
        get: { security: [{ key: [] }], responses: { "200": {} } },
      },
      "/write": { post: { responses: { "201": {} } } },
    },
    ...extra,
  });

describe("parseOpenApi", () => {
  it("reads an OpenAPI 3 document: version, server path, public GETs", () => {
    const d = parseOpenApi(doc(), DOC_URL)!;
    expect(d.version).toBe("OpenAPI 3.1.0");
    expect(d.serverPaths).toEqual(["/v1"]);
    expect(d.operations.map((o) => o.url)).toEqual(["/v1/status"]);
    expect(d.operations[0]).toMatchObject({
      statusClasses: [2, 5],
      mediaTypes: ["application/json"],
    });
    expect(d.publicGetPaths).toContain("/v1/items/{id}");
    expect(d.publicGetPaths).not.toContain("/v1/me");
    expect(d.declaresSecurity).toBe(true);
  });

  it("reads Swagger 2: basePath, securityDefinitions, produces", () => {
    const d = parseOpenApi(
      JSON.stringify({
        swagger: "2.0",
        info: { title: "T", version: "1" },
        basePath: "/api/v2",
        produces: ["application/json"],
        securityDefinitions: {
          key: { type: "apiKey", in: "header", name: "X-API-Key" },
        },
        paths: { "/ping": { get: { responses: { "200": {} } } } },
      }),
      DOC_URL,
    )!;
    expect(d.version).toBe("Swagger 2.0");
    expect(d.schemes).toEqual(["key (API key in header X-API-Key)"]);
    expect(d.operations[0]).toMatchObject({
      url: "/api/v2/ping",
      mediaTypes: ["application/json"],
    });
  });

  it("refuses what is not an API description", () => {
    expect(
      parseOpenApi('{"openapi":"9","info":{},"paths":{}}', DOC_URL),
    ).toBeNull();
    expect(parseOpenApi('{"info":{},"paths":{}}', DOC_URL)).toBeNull();
    expect(parseOpenApi("<html>", DOC_URL)).toBeNull();
    expect(parseOpenApi('{"openapi":"3.0.0"', DOC_URL)).toBeNull();
  });

  it("takes no server on another origin, with a template or too long, and then asks for no operation", () => {
    const d = parseOpenApi(
      doc({
        servers: [
          { url: "https://other.example.test/v9" },
          { url: "https://{region}.example.test" },
          { url: `/${"v".repeat(3000)}` },
        ],
      }),
      DOC_URL,
    )!;
    expect(d.serverPaths).toEqual([]);
    expect(d.operations).toEqual([]);
    expect(d.publicGetPaths).toContain("/status");
  });

  it("asks where a path's or an operation's own servers put it", () => {
    const get = { responses: { "200": {} } };
    const elsewhere = [{ url: "https://other.example.test" }];
    const d = parseOpenApi(
      doc({
        paths: {
          "/status": { get },
          "/health": { servers: [{ url: "/" }], get },
          "/ready": { get: { ...get, servers: [{ url: "/ops/" }] } },
          "/far": { servers: elsewhere, get },
          "/near": {
            servers: elsewhere,
            get: { ...get, servers: [{ url: "/v2" }] },
          },
        },
      }),
      DOC_URL,
    )!;
    expect(d.operations.map((o) => o.url)).toEqual([
      "/v1/status",
      "/health",
      "/ops/ready",
      "/v2/near",
    ]);
    expect(d.serverPaths).toEqual(["/v1"]);
  });

  it("asks for no operation whose parameters are references it does not follow", () => {
    const d = parseOpenApi(
      doc({
        paths: {
          "/list": {
            get: {
              parameters: [{ $ref: "#/components/parameters/Tenant" }],
              responses: { "200": {} },
            },
          },
        },
      }),
      DOC_URL,
    )!;
    expect(d.operations).toEqual([]);
  });
});

describe("operationsToMatch", () => {
  it("asks for at most five and never the document itself", () => {
    const paths: Record<string, unknown> = {
      "/openapi.json": { get: { responses: { "200": {} } } },
    };
    for (let i = 0; i < 9; i++) paths[`/p${i}`] = { get: {} };
    const d = parseOpenApi(
      JSON.stringify({ openapi: "3.0.0", info: {}, paths }),
      DOC_URL,
    )!;
    const ops = operationsToMatch(d);
    expect(ops).toHaveLength(MAX_MATCHED_OPERATIONS);
    expect(ops.map((o) => o.url)).not.toContain("/openapi.json");
  });
});

describe("matchOperation", () => {
  const op: OpenApiOperation = {
    path: "/status",
    url: "/v1/status",
    statusClasses: [2],
    mediaTypes: ["application/json"],
  };
  const answer = (status: number, type: string) => ({
    url: "https://api.example.test/v1/status",
    status,
    headers: new Headers({ "content-type": type }),
    body: "{}",
  });

  it("matches the declared status class and content type", () => {
    expect(
      matchOperation(op, answer(200, "application/json; charset=utf-8"), 200)
        .matches,
    ).toBe(true);
  });
  it("names a different status or type", () => {
    expect(
      matchOperation(op, answer(404, "application/json"), 404).why,
    ).toContain("2xx");
    expect(matchOperation(op, answer(200, "text/html"), 200).why).toContain(
      "text/html",
    );
  });
  it("names an answer held back as the site's not-found page", () => {
    const m = matchOperation(op, null, 200);
    expect(m.matches).toBe(false);
    expect(m.why).toContain("does not exist");
  });
});

describe("Link headers", () => {
  it("finds service-desc and describedby, resolved", () => {
    const h = new Headers({
      link: '</docs>; rel="self", </openapi.json>; rel="service-desc"',
    });
    expect(describedByLink(h, "https://api.example.test/v1/")).toBe(
      "https://api.example.test/openapi.json",
    );
    expect(
      describedByLink(
        new Headers({ link: "<spec.json>; rel=describedby" }),
        "https://api.example.test/v1/",
      ),
    ).toBe("https://api.example.test/v1/spec.json");
    expect(describedByLink(new Headers(), DOC_URL)).toBeNull();
  });

  it("reads rel=next among several relations", () => {
    expect(
      linkWithRel(
        new Headers({ link: '<?page=2>; rel="last next"' }),
        "next",
        DOC_URL,
      ),
    ).toBe("https://api.example.test/openapi.json?page=2");
  });

  it("stays linear on a hostile Link header", () => {
    const hostile = `${"<".repeat(50_000)}; rel=${" ".repeat(50_000)}`;
    const start = performance.now();
    linkWithRel(new Headers({ link: hostile }), "next", DOC_URL);
    expect(performance.now() - start).toBeLessThan(200);
  });
});
