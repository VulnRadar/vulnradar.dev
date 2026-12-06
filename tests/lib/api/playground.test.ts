import { describe, it, expect } from "vitest";
import {
  absoluteBaseUrl,
  substitutePathParams,
  buildRequestUrl,
  findOperationBySlug,
  hasRequestBody,
  operationAuth,
  operationSlug,
  pathParamNames,
  resolveRef,
  buildExample,
} from "@/lib/api/playground";
import { buildOpenApiSpec } from "@/lib/api/openapi-spec";
import { parseScannerSelection } from "@/lib/scanner/scanner-selection";
import { requestsActiveProbing } from "@/lib/scanner/active-probe-catalog";
import { toc as apiToc } from "@/components/docs/toc/api";

type Spec = {
  security: unknown;
  paths: Record<string, Record<string, Record<string, unknown>>>;
};
const SPEC = buildOpenApiSpec("https://vulnradar.test") as unknown as Spec;
const METHODS = ["get", "post", "put", "patch", "delete"];

function operations() {
  return Object.entries(SPEC.paths).flatMap(([path, item]) =>
    METHODS.filter((m) => item[m]).map((method) => ({
      method,
      path,
      op: item[method],
    })),
  );
}

describe("playground helpers", () => {
  it("substitutePathParams fills declared params and leaves unfilled ones", () => {
    expect(substitutePathParams("/scan/status/{id}", { id: "42" })).toBe(
      "/scan/status/42",
    );
    expect(substitutePathParams("/scan/status/{id}", {})).toBe(
      "/scan/status/{id}",
    );
    expect(substitutePathParams("/a/{x}", { x: "a b" })).toBe("/a/a%20b");
  });

  it("pathParamNames lists the templated segments", () => {
    expect(pathParamNames("/history/{id}/report")).toEqual(["id"]);
    expect(pathParamNames("/scan")).toEqual([]);
  });

  it("buildRequestUrl joins base, path, and non-empty query", () => {
    expect(
      buildRequestUrl(
        "https://x.com/api/v3/",
        "/history/{id}/report",
        { id: "7" },
        { format: "sarif", empty: "" },
      ),
    ).toBe("https://x.com/api/v3/history/7/report?format=sarif");
  });

  it("resolveRef follows a local ref, rejects a foreign one", () => {
    const spec = { components: { schemas: { Foo: { type: "string" } } } };
    expect(resolveRef(spec, "#/components/schemas/Foo")).toEqual({
      type: "string",
    });
    expect(resolveRef(spec, "https://other#/x")).toBeUndefined();
    expect(resolveRef(spec, "#/components/schemas/Missing")).toBeUndefined();
  });

  it("buildExample resolves a $ref and uses property examples", () => {
    const spec = {
      components: {
        schemas: {
          ScanRequest: {
            type: "object",
            properties: {
              url: { type: "string", example: "example.com" },
              crawl: { type: "boolean" },
            },
          },
        },
      },
    };
    const ex = buildExample(spec, {
      $ref: "#/components/schemas/ScanRequest",
    }) as Record<string, unknown>;
    expect(ex.url).toBe("example.com");
    // Optional with no example or default: left for the developer to add.
    expect(ex).not.toHaveProperty("crawl");
  });

  it("buildExample does not blow up on a self-referential schema", () => {
    const spec = {
      components: { schemas: { Node: { $ref: "#/components/schemas/Node" } } },
    };
    expect(() =>
      buildExample(spec, { $ref: "#/components/schemas/Node" }),
    ).not.toThrow();
  });
});

/**
 * Composition keywords.
 *
 * The spec gained an allOf (CrawlScanRequest extends ScanRequest) and a
 * discriminated oneOf (ScanAuth, shared by the authenticated and crawl scan
 * routes). buildExample handled neither, and a schema with no `type` and no
 * `properties` fell through to null - so the editor would have prefilled the
 * literal `null` as the whole request body for both of those endpoints.
 *
 * That is the failure the `scanners` example in openapi-spec.ts was written to
 * prevent: a prefilled body that looks like a valid request, is not, and costs
 * the developer a real scan to find out.
 */
describe("buildExample composition", () => {
  const spec = {
    components: {
      schemas: {
        Base: {
          type: "object",
          properties: { url: { type: "string", example: "example.com" } },
        },
      },
    },
  } as unknown as Parameters<typeof buildExample>[0];

  it("merges an allOf into one object", () => {
    const out = buildExample(spec, {
      allOf: [
        { $ref: "#/components/schemas/Base" },
        {
          type: "object",
          required: ["urls"],
          properties: { urls: { type: "array", items: { type: "string" } } },
        },
      ],
    } as never) as Record<string, unknown>;

    expect(out).not.toBeNull();
    expect(out.url).toBe("example.com");
    expect(out.urls).toEqual([""]);
  });

  it("takes the first variant of a oneOf", () => {
    const out = buildExample(spec, {
      oneOf: [
        {
          type: "object",
          properties: { method: { type: "string", example: "form" } },
        },
        {
          type: "object",
          properties: { method: { type: "string", example: "header" } },
        },
      ],
    } as never) as Record<string, unknown>;

    expect(out.method).toBe("form");
  });

  it("does not return null for a composed schema", () => {
    for (const schema of [
      { allOf: [{ type: "object", properties: {} }] },
      { oneOf: [{ type: "object", properties: {} }] },
      { anyOf: [{ type: "object", properties: {} }] },
    ]) {
      expect(buildExample(spec, schema as never)).not.toBeNull();
    }
  });
});

describe("buildExample is the smallest valid body", () => {
  const spec = {} as never;

  it("writes required properties and ones with an example or default only", () => {
    const out = buildExample(spec, {
      type: "object",
      required: ["name"],
      properties: {
        name: { type: "string" },
        note: { type: "string" },
        shown: { type: "string", example: "hi" },
        level: { type: "integer", default: 3 },
      },
    } as never);
    expect(out).toEqual({ name: "", shown: "hi", level: 3 });
  });

  it("takes enum[0] for an enum", () => {
    expect(
      buildExample(spec, {
        type: "object",
        required: ["role"],
        properties: { role: { type: "string", enum: ["admin", "viewer"] } },
      } as never),
    ).toEqual({ role: "admin" });
  });

  it("never prefills an optional boolean from its example", () => {
    expect(
      buildExample(spec, {
        type: "object",
        properties: {
          optIn: { type: "boolean", example: true },
          quiet: { type: "boolean", default: true },
        },
      } as never),
    ).toEqual({ quiet: true });
  });

  it("never carries both teamId and teamIds", () => {
    expect(
      buildExample(spec, {
        type: "object",
        properties: {
          teamId: { type: "integer", example: 1 },
          teamIds: { type: "array", items: { type: "integer" }, example: [1] },
        },
      } as never),
    ).toEqual({ teamIds: [1] });
  });
});

describe("the prefill for every operation in the real spec", () => {
  const bodies = operations().flatMap(({ method, path, op }) => {
    const schema = (
      op.requestBody as {
        content?: { "application/json"?: { schema?: unknown } };
      }
    )?.content?.["application/json"]?.schema;
    return schema ? [{ method, path, body: buildExample(SPEC, schema) }] : [];
  });

  it("is a JSON object for every operation that takes a body, never null", () => {
    expect(bodies.length).toBeGreaterThan(10);
    for (const { method, path, body } of bodies) {
      expect(body, `${method} ${path}`).not.toBeNull();
      expect(typeof body, `${method} ${path}`).toBe("object");
    }
  });

  it("never carries teamId and teamIds together", () => {
    for (const { method, path, body } of bodies) {
      const keys = Object.keys((body ?? {}) as object);
      expect(
        keys.includes("teamId") && keys.includes("teamIds"),
        `${method} ${path}`,
      ).toBe(false);
    }
  });

  it("POST /scan is a request the route accepts as it stands", () => {
    const body = bodies.find((b) => b.method === "post" && b.path === "/scan")
      ?.body as Record<string, unknown>;
    expect(typeof body.url).toBe("string");
    expect((body.url as string).length).toBeGreaterThan(0);
    const selection = parseScannerSelection(body.scanners);
    expect(selection.ok).toBe(true);
    if (selection.ok) {
      expect(selection.scanners?.length ?? 0).toBeGreaterThan(0);
      // Neither of the two gates that need a verified domain.
      expect(requestsActiveProbing(selection.scanners)).toBe(false);
    }
    expect(body.portScan).toBeUndefined();
    expect(body.isPublic).toBeUndefined();
    expect(body.teamId).toBeUndefined();
  });
});

describe("operationAuth", () => {
  it("reads key, session and public off the real spec", () => {
    const auth = (method: string, path: string) => {
      const found = operations().find(
        (o) => o.method === method && o.path === path,
      );
      return operationAuth(found?.op, SPEC.security);
    };
    expect(auth("post", "/scan")).toBe("key");
    expect(auth("get", "/history/{id}")).toBe("key");
    expect(auth("post", "/keys")).toBe("session");
    expect(auth("delete", "/webhooks")).toBe("session");
    expect(auth("get", "/health")).toBe("public");
    expect(auth("get", "/finding-types")).toBe("public");
  });

  it("an operation with no security of its own inherits the document's", () => {
    expect(operationAuth({}, [{ apiKey: [] }])).toBe("key");
    expect(operationAuth({}, [])).toBe("public");
    expect(operationAuth({ security: [] }, [{ apiKey: [] }])).toBe("public");
  });

  it("an operation that accepts a key or a cookie counts as key", () => {
    expect(
      operationAuth({ security: [{ cookieAuth: [] }, { apiKey: [] }] }),
    ).toBe("key");
  });
});

describe("hasRequestBody", () => {
  it("follows the spec, not the verb", () => {
    expect(hasRequestBody("delete", true)).toBe(true);
    expect(hasRequestBody("DELETE", false)).toBe(false);
    expect(hasRequestBody("get", true)).toBe(false);
    expect(hasRequestBody("post", true)).toBe(true);
  });

  it("agrees with the spec for DELETE /teams and DELETE /webhooks", () => {
    for (const path of ["/teams", "/webhooks", "/schedules"]) {
      const op = SPEC.paths[path].delete;
      expect(hasRequestBody("delete", Boolean(op.requestBody)), path).toBe(
        true,
      );
    }
  });
});

describe("?op= deep links", () => {
  const ops = operations();

  it("builds the slug from method and path", () => {
    expect(operationSlug("GET", "/history/{id}/report")).toBe(
      "get-history-id-report",
    );
    expect(operationSlug("post", "/keys/{id}/rotate", true)).toBe(
      "post-keys-rotate",
    );
  });

  it("every slug is unique", () => {
    const slugs = ops.map((o) => operationSlug(o.method, o.path));
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it("resolves every documented reference id that has an operation", () => {
    // /version is a permalink outside this document; everything else in the
    // reference's endpoint list is an operation here.
    const ids = apiToc
      .filter((t) => t.level === 2 && /^(get|post|patch|delete)-/.test(t.id))
      .map((t) => t.id)
      .filter((id) => id !== "get-version");
    expect(ids.length).toBeGreaterThan(30);
    for (const id of ids) {
      expect(findOperationBySlug(ops, id), id).toBeDefined();
    }
  });

  it("prefers the exact slug and rejects an ambiguous or unknown one", () => {
    expect(findOperationBySlug(ops, "get-history")?.path).toBe("/history");
    expect(findOperationBySlug(ops, "get-history-id")?.path).toBe(
      "/history/{id}",
    );
    expect(findOperationBySlug(ops, "get-nothing")).toBeUndefined();
    expect(findOperationBySlug(ops, "")).toBeUndefined();
    expect(findOperationBySlug(ops, null)).toBeUndefined();
  });
});

describe("absoluteBaseUrl", () => {
  it("resolves the spec's relative server against the origin", () => {
    expect(absoluteBaseUrl("/api/v3", "https://vulnradar.dev")).toBe(
      "https://vulnradar.dev/api/v3",
    );
    expect(
      absoluteBaseUrl("https://other.test/api/v3/", "https://x.test"),
    ).toBe("https://other.test/api/v3");
  });
});
