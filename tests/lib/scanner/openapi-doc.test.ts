/**
 * The one reader of an API's OpenAPI document and Link header
 * (lib/scanner/openapi-doc.ts): the api-security pack and the API quality pass
 * accept the same documents, and a Link target keeps a comma it holds.
 */
import { describe, expect, it } from "vitest";
import {
  linkEntries,
  linkWithRel,
  readOpenApi,
} from "@/lib/scanner/openapi-doc";
import { parseOpenApi } from "@/lib/scanner/api-quality/openapi-match";
import { pack } from "@/lib/scanner/packs/api-security";
import { buildPageContext } from "@/lib/scanner/page-context";

const DOC_URL = "https://api.example.test/openapi.json";

/** A document the pack reads: an API key in the query string. */
const KEY_IN_QUERY = (extra: Record<string, unknown>) =>
  JSON.stringify({
    paths: { "/items": { get: { responses: { "200": {} } } } },
    security: [{ key: [] }],
    ...extra,
  });

function packReads(body: string): boolean {
  const check = pack.pageChecks.find(
    (c) => c.id === "api-openapi-credential-sent-in-url",
  )!;
  const ctx = buildPageContext(
    DOC_URL,
    new Headers({ "content-type": "application/json" }),
    body,
  );
  return check.run(ctx) !== null;
}

describe("readOpenApi", () => {
  it("is what both the pack and the pass read", () => {
    const docs = [
      // No info object: the pack read it and the pass did not.
      KEY_IN_QUERY({
        openapi: "3.0.3",
        components: {
          securitySchemes: { key: { type: "apiKey", in: "query", name: "k" } },
        },
      }),
      KEY_IN_QUERY({
        swagger: "2.0",
        info: { title: "T", version: "1" },
        securityDefinitions: {
          key: { type: "apiKey", in: "query", name: "k" },
        },
      }),
    ];
    for (const body of docs) {
      expect(readOpenApi(body), body).not.toBeNull();
      expect(packReads(body), body).toBe(true);
      expect(parseOpenApi(body, DOC_URL), body).not.toBeNull();
    }
  });

  it("refuses what is not OpenAPI 3 or Swagger 2", () => {
    for (const body of [
      '{"openapi":"9","paths":{}}',
      '{"swagger":"1.2","paths":{}}',
      '{"info":{},"paths":{}}',
      '{"openapi":"3.0.0","paths":[]}',
      "<html>",
    ])
      expect(readOpenApi(body), body).toBeNull();
  });

  it("names the version and lists every operation", () => {
    const parsed = readOpenApi(
      JSON.stringify({
        openapi: "3.1.0",
        paths: { "/a": { get: {}, post: {} }, "/b": { delete: {} } },
      }),
    )!;
    expect(parsed.version).toBe("OpenAPI 3.1.0");
    expect(parsed.operations.map((o) => `${o.method} ${o.path}`)).toEqual([
      "get /a",
      "post /a",
      "delete /b",
    ]);
  });
});

describe("Link headers", () => {
  it("keeps a target that holds a comma whole", () => {
    const headers = new Headers({
      link: '<https://api.example.test/items?ids=1,2&page=2>; rel="next", </openapi.json>; rel="service-desc"',
    });
    expect(linkWithRel(headers, "next", DOC_URL)).toBe(
      "https://api.example.test/items?ids=1,2&page=2",
    );
    expect(linkEntries(headers).map((e) => e.rels)).toEqual([
      ["next"],
      ["service-desc"],
    ]);
  });
});
