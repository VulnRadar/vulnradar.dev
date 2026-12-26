import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import Ajv2020 from "ajv/dist/2020";

import { buildOpenApiSpec } from "@/lib/api/openapi-spec";
import { V4_CONTRACT_REVISION } from "@/lib/api/openapi-v4";
import { confidenceLabel } from "@/lib/scanner/confidence";
import { TARGET_TYPES } from "@/lib/scanner/target-type";
import { CHOOSABLE_TARGET_TYPES } from "@/lib/scanner/target-type-choice";
import { V4_ROUTES } from "@/lib/api/route-registry";
import { getAdapter } from "@/lib/api/v4/adapters";
import { OPERATIONS } from "@/lib/api/v4/operations";
import { OP_NAMES, type OpName } from "@/lib/api/v4/types";
import { APP_VERSION } from "@/lib/config/constants";
import { listApiRouteFiles } from "../../_helpers/api-routes";
import { v3Cases } from "./v4/adapters/_schema";

/* eslint-disable @typescript-eslint/no-explicit-any -- the document is an
   untyped OpenAPI object; the test walks it structurally. */

const doc = buildOpenApiSpec("https://example.com", "v4") as any;
const METHODS = ["get", "post", "put", "patch", "delete"] as const;
const PERMANENT = ["/api/health/ready", "/api/health"];

function operations(): Array<{ path: string; method: string; op: any }> {
  return Object.entries(doc.paths as Record<string, any>).flatMap(
    ([path, item]) =>
      METHODS.filter((m) => item[m]).map((method) => ({
        path,
        method,
        op: item[method],
      })),
  );
}

/** A template with its parameter names erased, so /a/{x} and /a/:y compare equal. */
const shape = (template: string) => template.replace(/:\w+|\{\w+\}/g, "*");

function operationAt(op: OpName) {
  const found = operations().find((o) => o.op.operationId === op);
  if (!found) throw new Error(`${op} is not in the document`);
  return found;
}

describe("the v4 document: header", () => {
  it("is OpenAPI 3.1, versioned by the contract revision, with the app release beside it", () => {
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.info.version).toBe(V4_CONTRACT_REVISION);
    expect(V4_CONTRACT_REVISION).toBe("4.1.0");
    expect(doc.info["x-app-version"]).toBe(APP_VERSION);
  });

  // ref: AUDIT-014#apidoc-03
  it("points clients at /api/v4 on the instance that served it first", () => {
    expect(doc.servers[0].url).toBe("/api/v4");
    expect(doc.servers[1].url).toBe("https://example.com/api/v4");
  });
});

describe("the v4 document: operations", () => {
  it("holds the 35 route files' 47 operations plus the two health URLs", () => {
    const paths = Object.keys(doc.paths);
    expect(paths).toHaveLength(V4_ROUTES.length + PERMANENT.length);
    expect(V4_ROUTES).toHaveLength(35);
    expect(operations()).toHaveLength(OP_NAMES.length + PERMANENT.length);
    expect(OP_NAMES).toHaveLength(47);
  });

  it("gives every operation a unique operationId, one per v4 operation", () => {
    const ids = operations().map((o) => o.op.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    const v4Ids = operations()
      .filter((o) => !PERMANENT.includes(o.path))
      .map((o) => o.op.operationId)
      .sort();
    expect(v4Ids).toEqual([...OP_NAMES].sort());
  });

  it("lists exactly V4_ROUTES, each operation on its own path and method", () => {
    const v4Paths = Object.keys(doc.paths).filter(
      (path) => !PERMANENT.includes(path),
    );
    expect(v4Paths.map(shape).sort()).toEqual(
      V4_ROUTES.map((r) => shape(r.template)).sort(),
    );
    for (const entry of OPERATIONS) {
      const found = operationAt(entry.op);
      expect(shape(found.path), entry.op).toBe(shape(entry.template));
      expect(found.method, entry.op).toBe(entry.method.toLowerCase());
    }
  });

  it("matches the app/api/v4 route files and the methods each exports", () => {
    const files = listApiRouteFiles({ spaces: ["v4"] });
    expect(
      files.map((f) => shape(f.template.slice("/api/v4".length))).sort(),
    ).toEqual(
      Object.keys(doc.paths)
        .filter((path) => !PERMANENT.includes(path))
        .map(shape)
        .sort(),
    );
    for (const file of files) {
      const source = readFileSync(file.abs, "utf8");
      const exported = METHODS.filter((m) =>
        new RegExp(
          `export\\s+(?:async\\s+)?(?:function|const)\\s+${m.toUpperCase()}\\b`,
        ).test(source),
      );
      const path = Object.keys(doc.paths).find(
        (p) => shape(p) === shape(file.template.slice("/api/v4".length)),
      )!;
      expect(
        METHODS.filter((m) => doc.paths[path][m]),
        file.file,
      ).toEqual(exported);
    }
  });

  // A status a handler writes out by number and the document leaves out is an
  // answer no generated client expects. The 409s on the report and the
  // summary and the 422 on the two crawl routes were missed that way.
  it("documents every status a v4 route file writes out", () => {
    const missing: string[] = [];
    for (const file of listApiRouteFiles({ spaces: ["v4"] })) {
      const source = readFileSync(file.abs, "utf8");
      const written = new Set(
        [...source.matchAll(/status:\s*(\d{3})\b/g)].map((m) => m[1]),
      );
      const path = Object.keys(doc.paths).find(
        (p) => shape(p) === shape(file.template.slice("/api/v4".length)),
      )!;
      const documented = new Set(
        METHODS.flatMap((m) =>
          Object.keys(doc.paths[path][m]?.responses ?? {}),
        ),
      );
      for (const status of written) {
        if (!documented.has(status)) missing.push(`${file.file} ${status}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("serves the two health URLs from outside /api/v4", () => {
    expect(doc.paths["/api/health/ready"].servers[0].url).toBe("/");
    expect(doc.paths["/api/health"].servers[0].url).toBe("/");
    for (const path of PERMANENT) {
      expect(doc.paths[path].get.tags).toEqual(["Permanent URLs"]);
      expect(doc.paths[path].get.security).toEqual([]);
    }
  });

  it("asks for what the API enforces: nothing, any key, or the scope or a session", () => {
    for (const entry of OPERATIONS) {
      const { security } = operationAt(entry.op).op;
      const bearer = V4_ROUTES.find(
        (r) => r.template === entry.template,
      )!.bearer;
      if (bearer === "none") expect(security, entry.op).toEqual([]);
      else if (bearer === "required")
        expect(security, entry.op).toEqual([{ apiKey: [] }]);
      else
        expect(security, entry.op).toEqual([
          { apiKey: [entry.scope] },
          { cookieAuth: [] },
        ]);
    }
    expect(operationAt("auth.me").op.security).toEqual([{ apiKey: [] }]);
  });

  it("documents a 503 and a 500 on every v4 operation", () => {
    for (const { path, op } of operations()) {
      if (PERMANENT.includes(path)) continue;
      expect(op.responses["503"], op.operationId).toEqual({
        $ref: "#/components/responses/ServiceUnavailable",
      });
      expect(op.responses["500"], op.operationId).toBeTruthy();
    }
  });

  it("takes scan ids through the shared 32-hex ScanId parameter", () => {
    expect(doc.components.parameters.ScanId).toMatchObject({
      name: "id",
      in: "path",
      required: true,
      schema: { type: "string", pattern: "^[0-9a-f]{32}$" },
    });
    for (const entry of OPERATIONS.filter((o) => o.pathId)) {
      const { path } = operationAt(entry.op);
      expect(doc.paths[path].parameters, entry.op).toEqual([
        { $ref: "#/components/parameters/ScanId" },
        // The paths with a second name in them.
        ...(entry.op === "history.removeTag"
          ? [expect.objectContaining({ name: "tag", in: "path" })]
          : []),
        ...(entry.op === "history.updateFinding"
          ? [expect.objectContaining({ name: "findingId", in: "path" })]
          : []),
      ]);
    }
  });

  it("answers the creates with 202 and a Location, and only them", () => {
    for (const entry of OPERATIONS) {
      const { responses } = operationAt(entry.op).op;
      expect(Boolean(responses["202"]), entry.op).toBe(entry.creates202);
      if (entry.creates202) {
        expect(responses["202"].headers.Location).toBeTruthy();
      }
    }
  });
});

describe("the v4 document: components", () => {
  it("carries the resources, the error envelope and the shared headers", () => {
    for (const name of [
      "Error",
      "ErrorCode",
      "Scan",
      "ScanStatus",
      "Me",
      "Quota",
    ]) {
      expect(doc.components.schemas[name], name).toBeTruthy();
    }
    for (const name of [
      "Retry-After",
      "X-RateLimit-Limit",
      "X-RateLimit-Remaining",
      "X-RateLimit-Used",
      "X-RateLimit-Reset",
      "X-RateLimit-Policy",
      "RateLimit-Policy",
      "RateLimit",
    ]) {
      expect(doc.components.headers[name], name).toBeTruthy();
    }
    for (const response of Object.values(doc.components.responses) as any[]) {
      expect(response.content["application/json"].schema).toEqual({
        $ref: "#/components/schemas/Error",
      });
    }
    expect(
      doc.components.responses.RateLimited.headers["Retry-After"],
    ).toBeTruthy();
    expect(
      doc.components.responses.ServiceUnavailable.headers["Retry-After"],
    ).toBeTruthy();
  });

  it("names the session cookie as the hosted service sets it, and the plain fallback", () => {
    const cookie = doc.components.securitySchemes.cookieAuth;
    expect(cookie.in).toBe("cookie");
    expect(cookie.name).toBe("__Host-vulnradar_session");
    expect(cookie.description).toMatch(/without HTTPS.*vulnradar_session/);
  });

  it("has no broken $refs", () => {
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
    walk(doc);
    expect(refs.length).toBeGreaterThan(20);
    for (const ref of refs) {
      let node: any = doc;
      for (const seg of ref.replace(/^#\//, "").split("/")) node = node?.[seg];
      expect(node, ref).toBeTruthy();
    }
  });

  it("names no property with an underscore (B3: camelCase)", () => {
    const offenders: string[] = [];
    const walk = (v: any, at: string) => {
      if (Array.isArray(v)) v.forEach((item, i) => walk(item, `${at}/${i}`));
      else if (v && typeof v === "object") {
        for (const [k, val] of Object.entries(v)) {
          if (k === "properties" && val && typeof val === "object") {
            for (const name of Object.keys(val)) {
              if (name.includes("_")) offenders.push(`${at}/${name}`);
            }
          }
          walk(val, `${at}/${k}`);
        }
      }
    };
    walk(doc, "");
    expect(offenders).toEqual([]);
  });

  // Owner decision D34: the identity check answers without the quota when it
  // cannot be read.
  it("marks the quota optional on /auth/me and says when it is left out", () => {
    const me = doc.components.schemas.Me;
    expect(me.required).not.toContain("quota");
    expect(me.properties.quota.description).toMatch(/absent|left out/i);
    expect(operationAt("auth.me").op.description).toMatch(/quota.*left out/);
  });
});

describe("the v4 document: confidence", () => {
  const finding = doc.components.schemas.Finding;

  it("describes the confidence keys of every finding a scan carries", () => {
    for (const name of ["Scan", "AuthenticatedScan"]) {
      expect(doc.components.schemas[name].properties.findings.items).toEqual({
        $ref: "#/components/schemas/Finding",
      });
    }
    expect(finding.properties.confidence.type).toBe("integer");
    expect(
      finding.properties.confidenceFactors.items.properties.source.enum,
    ).toEqual(["evidence", "history", "recheck", "ai", "you"]);
    expect(finding.properties.aiChecks.maxItems).toBe(4);
  });

  it("names who gave the AI verdict and when, as the finding carries them", () => {
    expect(finding.properties.aiModel.type).toBe("string");
    expect(finding.properties.aiCheckedAt).toMatchObject({
      type: "string",
      format: "date-time",
    });
  });

  it("documents the one-finding Re-run on POST /scan/verify", () => {
    const { op } = operationAt("scan.verify");
    expect(op.description).toContain("findingId");
    expect(
      doc.components.schemas.VerifyRequest.properties.findingId,
    ).toMatchObject({ type: "string", minLength: 1 });
  });

  it("takes the grade thresholds from confidenceLabel, so they cannot drift", () => {
    const high = Array.from({ length: 99 }, (_, i) => i + 1).find(
      (c) => confidenceLabel(c) === "high",
    );
    const medium = Array.from({ length: 99 }, (_, i) => i + 1).find(
      (c) => confidenceLabel(c) === "medium",
    );
    const text = finding.properties.confidence.description;
    expect(text).toContain(`${high} and up counts fully`);
    expect(text).toContain(`${medium} to ${high! - 1} counts half`);
    expect(text).toContain(`under ${medium} a quarter`);
  });

  it("offers minConfidence on the report, 0 to 99, every finding by default", () => {
    const param = operationAt("history.report").op.parameters.find(
      (p: any) => p.name === "minConfidence",
    );
    expect(param.schema).toEqual({
      type: "integer",
      minimum: 0,
      maximum: 99,
      default: 0,
    });
    expect(param.description).toContain("excludedLowConfidence");
    expect(param.description).toMatch(/AI verdict and a re-check never move/);
  });
});

describe("the v4 document: API quality", () => {
  const schemas = doc.components.schemas;

  it("documents the report on a scan as its own object that does not affect the grade", async () => {
    const { API_QUALITY_WEIGHTS, MIN_CHECKED_ITEMS } =
      await import("@/lib/scanner/api-quality/grade");
    const { buildApiQuality } = await import("@/lib/scanner/api-quality");
    for (const name of ["Scan", "AuthenticatedScan"]) {
      const { apiQuality } = schemas[name].properties;
      expect(apiQuality.type, name).toBe("object");
      expect(apiQuality.description, name).toMatch(/does not affect the grade/);
      expect(apiQuality.description, name).toContain(
        `fewer than ${MIN_CHECKED_ITEMS} checked items`,
      );
      expect(Object.keys(apiQuality.properties), name).toEqual([
        "version",
        "grade",
        "score",
        "note",
        "items",
      ]);
      expect(apiQuality.properties.grade.enum).toEqual([
        "A",
        "B",
        "C",
        "D",
        "F",
        null,
      ]);
      expect(apiQuality.properties.items.items.properties.id.enum).toEqual(
        Object.keys(API_QUALITY_WEIGHTS),
      );
    }
    // What the engine stores validates against what is documented.
    const report = buildApiQuality(
      {
        url: "https://api.example.test/",
        targetType: "rest-api",
        main: {
          url: "https://api.example.test/",
          status: 401,
          headers: new Headers({ "www-authenticate": "Bearer" }),
          body: "",
        },
        notFound: null,
        openapi: { document: null, asked: [], matches: [], answers: [] },
        methods: { selected: false },
        graphqlDepth: { selected: false },
        introspectionProbed: false,
      },
      new Set(),
    );
    const ajv = new Ajv2020({ strict: false });
    const validate = ajv.compile(schemas.Scan.properties.apiQuality);
    expect(
      validate(JSON.parse(JSON.stringify(report))),
      JSON.stringify(validate.errors),
    ).toBe(true);
  });
});

describe("the v4 document: target type", () => {
  const schemas = doc.components.schemas;

  it("takes targetType on a scan and a crawl, auto by default, never unknown", () => {
    for (const name of ["ScanCreateRequest", "CrawlCreateRequest"]) {
      const field = schemas[name].properties.targetType;
      expect(field.default, name).toBe("auto");
      expect(field.enum, name).toEqual(["auto", ...CHOOSABLE_TARGET_TYPES]);
      expect(field.enum, name).not.toContain("unknown");
      expect(field.description, name).toMatch(/400/);
    }
  });

  it("has no targetType on bulk, which classifies each URL itself", () => {
    expect(schemas.BulkCreateRequest.properties.targetType).toBeUndefined();
  });

  it("describes the target and the not-applicable findings on a scan", () => {
    for (const name of ["Scan", "AuthenticatedScan"]) {
      const { target, notApplicable } = schemas[name].properties;
      expect(Object.keys(target.properties), name).toEqual([
        "type",
        "confidence",
        "label",
        "source",
        "detected",
        "evidence",
      ]);
      expect(target.properties.type.enum).toEqual([...TARGET_TYPES]);
      expect(target.properties.source.enum).toEqual(["detected", "user"]);
      expect(Object.keys(notApplicable.items.properties), name).toEqual([
        "id",
        "title",
        "reason",
      ]);
      expect(target.description).toBeTruthy();
      expect(notApplicable.description).toBeTruthy();
    }
  });

  it("gives every history row its targetType, null when never classified", () => {
    for (const row of [
      schemas.HistoryRow,
      schemas.HistoryPage.properties.scans.items,
    ]) {
      expect(row.properties.targetType.enum).toEqual([...TARGET_TYPES, null]);
      expect(row.required).toContain("targetType");
    }
  });

  it("filters history by ?type=, one type or unclassified", () => {
    const { op } = operationAt("history.list");
    const param = op.parameters.find((p: any) => p.name === "type");
    expect(param.schema.enum).toEqual([...TARGET_TYPES, "unclassified"]);
    expect(param.description).toContain("unclassified");
    expect(op.responses["400"]).toBeTruthy();
    expect(schemas.HistoryPage.properties.type).toBeTruthy();
  });
});

describe("the v4 document: what v3 got wrong", () => {
  const text = JSON.stringify(doc);

  it("calls the discovery token progressToken, never requestId", () => {
    const progress = operationAt("scan.discoverProgress");
    expect(progress.path).toBe("/scan/discover/progress/{progressToken}");
    const body = doc.components.schemas.DiscoverRequest.properties;
    expect(body.progressToken).toBeTruthy();
    expect(body.requestId).toBeUndefined();
  });

  it("documents no 402, because no v4 operation sends one", () => {
    for (const { op } of operations()) {
      expect(op.responses["402"], op.operationId).toBeUndefined();
    }
    expect(text).not.toMatch(/only 402/i);
  });

  it("never prefills portScan on", () => {
    expect(
      doc.components.schemas.ScanCreateRequest.properties.portScan.example,
    ).toBe(false);
    expect(
      doc.components.schemas.CrawlCreateRequest.properties.portScan.example,
    ).toBe(false);
  });

  it("says how API keys are stored and where to make one", () => {
    const scheme = doc.components.securitySchemes.apiKey.description;
    expect(scheme).toContain("Profile > Developer > API Keys");
    expect(scheme).toContain("SHA-256 digest");
    expect(text).not.toMatch(/AES|encrypted/);
  });

  it("uses no em or en dashes in its prose", () => {
    expect(text).not.toMatch(/[–—]/);
  });
});

// The adapter fixtures, put through the adapters as versioned() does, must
// validate against the schemas this document publishes, reached the way a
// client reaches them: through each operation's own responses.
describe("the v4 document validates what v4 sends", () => {
  const ajv = new Ajv2020({
    strict: true,
    allErrors: true,
    discriminator: true,
  });
  ajv.addKeyword("example");
  ajv.addFormat(
    "date-time",
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/,
  );
  const defs = JSON.parse(
    JSON.stringify(doc.components.schemas).replaceAll(
      "#/components/schemas/",
      "v4doc#/$defs/",
    ),
  );
  ajv.addSchema({ $id: "v4doc", $defs: defs });

  function validator(schema: any) {
    const target = schema.$ref.replace(
      "#/components/schemas/",
      "v4doc#/$defs/",
    );
    return ajv.compile({ $ref: target });
  }

  it("compiles every component schema under strict mode", () => {
    for (const name of Object.keys(defs)) {
      expect(() => ajv.getSchema(`v4doc#/$defs/${name}`), name).not.toThrow();
      expect(ajv.getSchema(`v4doc#/$defs/${name}`), name).toBeTruthy();
    }
  });

  const SUCCESS_FIXTURES: Record<string, OpName[]> = {
    "scan-status": ["scan.status"],
    "scan-cancel": ["scan.cancel"],
    "scan-create": ["scan.create", "scan.createCrawl"],
    "history-detail": ["history.get"],
    "history-update": ["history.update"],
    "history-list": ["history.list"],
    bulk: ["scan.createBulk"],
    authenticated: ["scan.createAuthenticated"],
    reputation: ["scan.reputation"],
    verify: ["scan.verify"],
    "auth-me": ["auth.me"],
  };
  const rows = Object.entries(SUCCESS_FIXTURES).flatMap(([file, ops]) =>
    Object.entries(v3Cases(file)).flatMap(([name, c]) =>
      ops.map((op) => ({ label: `${op} ${file}/${name}`, op, c })),
    ),
  );

  it.each(rows)("$label", ({ op, c }) => {
    const { responses } = operationAt(op).op;
    const success = responses["202"] ?? responses["200"];
    const validate = validator(success.content["application/json"].schema);
    const body = getAdapter(op)(structuredClone(c.body), {
      op,
      status: c.status,
      requestId: "req-test",
    }).body;
    const valid = validate(JSON.parse(JSON.stringify(body)));
    expect(validate.errors ?? [], op).toEqual([]);
    expect(valid).toBe(true);
  });

  it("validates every error fixture against the documented error answer", () => {
    const validate = validator(
      doc.components.responses.BadRequest.content["application/json"].schema,
    );
    for (const op of OP_NAMES) {
      for (const [name, c] of Object.entries(v3Cases("errors"))) {
        const body = getAdapter(op)(structuredClone(c.body), {
          op,
          status: c.status,
          requestId: "req-test",
        }).body;
        expect(
          validate(JSON.parse(JSON.stringify(body))),
          `${op} ${name}`,
        ).toBe(true);
      }
    }
  });
});
