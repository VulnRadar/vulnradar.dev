import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020";

import {
  type CardLayout,
  SCAN_PROTOCOLS,
  SHARED_ERRORS,
  buildReference,
  overlayIds,
  type OpenApiDocument,
  type ReferenceEndpoint,
} from "@/app/docs/api/reference-data";
import { MOVED_ROWS, STATUS_ROWS } from "@/app/docs/api/moved-data";
import { toc } from "@/components/docs/toc/api";
import { ERROR_CODE_NAMES } from "@/lib/api/error-codes";
import { errorHeaders } from "@/lib/api/error-envelope";
import { buildOpenApiSpec } from "@/lib/api/openapi-spec";
import { findOperationBySlug } from "@/lib/api/playground";
import { OP_NAMES } from "@/lib/api/v4/types";
import { STATUS_TEXT } from "@/components/docs/docs-types";

/* eslint-disable @typescript-eslint/no-explicit-any -- the document is walked structurally. */

const DOC = buildOpenApiSpec("https://vulnradar.test") as any;
/** The page keeps its own card list, because the anchors are its. Read it from the source. */
const LAYOUT: CardLayout[] = [
  ...readFileSync("app/docs/api/page.tsx", "utf8").matchAll(
    /\{\s*id:\s*"([^"]+)",\s*operationId:\s*"([^"]+)",?\s*\}/g,
  ),
].map((match) => ({ id: match[1], operationId: match[2] }));

const CARDS: ReferenceEndpoint[] = buildReference(
  DOC as unknown as OpenApiDocument,
  LAYOUT,
);

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

/** Every operation of the document, with the address a request is made to. */
function documentOperations() {
  return Object.entries<any>(DOC.paths).flatMap(([path, item]) =>
    METHODS.filter((method) => item[method]).map((method) => {
      const server: string | undefined = item.servers?.[0]?.url;
      return {
        operationId: item[method].operationId as string,
        method: method.toUpperCase(),
        path: server
          ? `${server === "/" ? "" : server.replace(/\/$/, "")}${path}`
          : path,
        key: path,
        operation: item[method],
      };
    }),
  );
}

describe("the cards are the v4 document", () => {
  it("has a card for every operation, and no card for anything else", () => {
    const operations = documentOperations();
    expect(CARDS.map((c) => c.operationId).sort()).toEqual(
      operations.map((o) => o.operationId).sort(),
    );
    // The two permanent URLs sit beside the 23 operations v4 owns.
    expect(operations).toHaveLength(OP_NAMES.length + 2);
    expect(LAYOUT).toHaveLength(OP_NAMES.length + 2);
    expect(overlayIds().sort()).toEqual(
      LAYOUT.map((e) => e.operationId).sort(),
    );
  });

  it("shows each operation's method and the path a request goes to", () => {
    for (const o of documentOperations()) {
      const card = CARDS.find((c) => c.operationId === o.operationId)!;
      expect(`${card.method} ${card.path}`, o.operationId).toBe(
        `${o.method} ${o.path}`,
      );
      expect(card.title).toBe(o.operation.summary);
    }
  });

  it("shows the permanent URLs at their own address, not under /api/v4", () => {
    const paths = Object.fromEntries(CARDS.map((c) => [c.operationId, c.path]));
    expect(paths["health.ready"]).toBe("/api/health/ready");
    expect(paths["apiHealth.get"]).toBe("/api/health");
    expect(paths["scan.create"]).toBe("/scan");
  });

  it("marks the 23 operations v4 owns so each gets its differs-from-v3 note", () => {
    const owned = CARDS.filter((c) => c.op).map((c) => c.op);
    expect(owned.sort()).toEqual([...OP_NAMES].sort());
  });

  it("has unique ids that the playground's ?op= resolves to the same operation", () => {
    expect(new Set(CARDS.map((c) => c.id)).size).toBe(CARDS.length);
    const ops = documentOperations().map((o) => ({
      method: o.method.toLowerCase(),
      path: o.key,
      operationId: o.operationId,
    }));
    for (const card of CARDS) {
      expect(card.tryIt, card.id).toBe(card.id);
      expect(findOperationBySlug(ops, card.tryIt)?.operationId, card.id).toBe(
        card.operationId,
      );
    }
  });

  it("reports the document's own success status, 202 on the creating POSTs", () => {
    const status = Object.fromEntries(
      CARDS.map((c) => [c.operationId, c.successStatus]),
    );
    expect(status["scan.create"]).toBe(202);
    expect(status["scan.createCrawl"]).toBe(202);
    expect(status["scan.createBulk"]).toBe(202);
    expect(status["scan.status"]).toBe(200);
    for (const card of CARDS) {
      expect(STATUS_TEXT[card.successStatus ?? 200], card.id).toBeTruthy();
    }
  });

  it("lists the document's own error statuses and no others", () => {
    for (const o of documentOperations()) {
      const card = CARDS.find((c) => c.operationId === o.operationId)!;
      const wanted = Object.keys(o.operation.responses)
        .filter((code) => Number(code) >= 400)
        .map(Number);
      expect(
        (card.errors ?? []).map((e) => e.code),
        o.operationId,
      ).toEqual(wanted);
      for (const error of card.errors ?? []) {
        expect(error.description, `${o.operationId} ${error.code}`).not.toBe(
          "",
        );
      }
    }
  });

  it("derives the body fields, with required marked, from the request schema", () => {
    const scan = CARDS.find((c) => c.operationId === "scan.create")!;
    const url = scan.bodyParams?.find((p) => p.name === "url");
    expect(url?.required).toBe(true);
    expect(scan.bodyParams?.find((p) => p.name === "portScan")?.required).toBe(
      false,
    );
    const bulk = CARDS.find((c) => c.operationId === "scan.createBulk")!;
    expect(bulk.bodyParams?.map((p) => p.name)).toContain("urls");
    const report = CARDS.find((c) => c.operationId === "history.report")!;
    expect(report.queryParams?.map((p) => p.name)).toEqual([
      "format",
      "includeSuppressed",
      "applyTriage",
      "minConfidence",
    ]);
    const get = CARDS.find((c) => c.operationId === "history.get")!;
    expect(get.pathParams?.map((p) => p.name)).toEqual(["id"]);
  });

  it("says who may call each operation", () => {
    const text = (card: ReferenceEndpoint) =>
      JSON.stringify(card.auth, (_k, v) => (typeof v === "symbol" ? "" : v));
    const byOp = (id: string) => CARDS.find((c) => c.operationId === id)!;
    expect(text(byOp("health.ready"))).toContain("None");
    expect(text(byOp("auth.me"))).toContain("any scope");
    expect(text(byOp("scan.create"))).toContain("scan:write");
    expect(text(byOp("history.delete"))).toContain("scan:delete");
    expect(text(byOp("history.get"))).toContain("session");
  });
});

describe("every example is true to the contract", () => {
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
  ajv.addSchema({
    $id: "v4doc",
    $defs: JSON.parse(
      JSON.stringify(DOC.components.schemas).replaceAll(
        "#/components/schemas/",
        "v4doc#/$defs/",
      ),
    ),
  });

  function validatorFor(schema: any) {
    if (!schema) return null;
    const rewritten = JSON.parse(
      JSON.stringify(schema).replaceAll(
        "#/components/schemas/",
        "v4doc#/$defs/",
      ),
    );
    return ajv.compile(rewritten);
  }

  const success = (operation: any) => {
    const code = Object.keys(operation.responses).find((c) =>
      c.startsWith("2"),
    )!;
    return operation.responses[code].content?.["application/json"]?.schema;
  };

  it("parses every response example as JSON", () => {
    for (const card of CARDS) {
      expect(() => JSON.parse(card.responseExample), card.id).not.toThrow();
    }
  });

  it("validates each response example against the schema its operation answers with", () => {
    let checked = 0;
    for (const o of documentOperations()) {
      const schema = success(o.operation);
      // The report is a file, and the document itself and the readiness
      // probe have no object schema to hold an example to.
      if (!schema || schema.type === "object") continue;
      const card = CARDS.find((c) => c.operationId === o.operationId)!;
      const validate = validatorFor(schema)!;
      const value = JSON.parse(card.responseExample);
      expect(
        validate(value),
        `${o.operationId}: ${ajv.errorsText(validate.errors)}`,
      ).toBe(true);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(15);
  });

  it("validates each request example against the request schema", () => {
    let checked = 0;
    for (const o of documentOperations()) {
      const schema =
        o.operation.requestBody?.content?.["application/json"]?.schema;
      if (!schema) continue;
      const card = CARDS.find((c) => c.operationId === o.operationId)!;
      const validate = validatorFor(schema)!;
      const value = JSON.parse(card.requestBody!);
      expect(
        validate(value),
        `${o.operationId}: ${ajv.errorsText(validate.errors)}`,
      ).toBe(true);
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(10);
  });

  it("builds the finding-types example from the registry at render time", () => {
    const card = CARDS.find((c) => c.operationId === "findingTypes.list")!;
    const body = JSON.parse(card.responseExample);
    expect(body.data).toHaveLength(2);
    expect(body.count).toBeGreaterThan(100);
    expect(Object.keys(body.categories).length).toBeGreaterThan(0);
  });
});

describe("the notes", () => {
  it("are capped at five a card, so the page's prose carries the rest", () => {
    for (const card of CARDS) {
      expect((card.notes ?? []).length, card.id).toBeLessThanOrEqual(5);
    }
  });

  it("name the bulk and discover facts the routes enforce", () => {
    const text = (id: string) =>
      JSON.stringify(CARDS.find((c) => c.operationId === id)!.notes, (_k, v) =>
        typeof v === "symbol" ? "" : v,
      );
    const bulk = text("scan.createBulk");
    expect(bulk).toContain("captureScreenshot");
    expect(bulk).toContain("not_run");
    expect(text("scan.discover")).toContain("registrable domain");
  });
});

describe("what the page claims in prose agrees with the code", () => {
  it("lists exactly the protocols POST /scan accepts", () => {
    const source = readFileSync("lib/scanner/execute-scan.ts", "utf8");
    const block = source.match(/SUPPORTED_PROTOCOLS = \[([\s\S]*?)\];/);
    expect(block).not.toBeNull();
    const protocols = [...block![1].matchAll(/"([a-z0-9]+):"/g)].map(
      (m) => m[1],
    );
    expect([...SCAN_PROTOCOLS]).toEqual(protocols);
  });

  it("names only error codes the registry has", () => {
    const names = new Set<string>(ERROR_CODE_NAMES);
    const texts = [
      ...Object.values(SHARED_ERRORS),
      ...STATUS_ROWS.map((row) => row.detail),
    ];
    for (const text of texts) {
      for (const code of text.match(/\b[A-Z][A-Z_]{5,}\b/g) ?? []) {
        // Header and setting names read the same way in prose.
        if (/^(WWW|SHA|HTTP|JSON|HTTPS)/.test(code)) continue;
        expect(names.has(code), code).toBe(true);
      }
    }
  });

  it("covers the statuses the reference tells a client to handle", () => {
    expect(STATUS_ROWS.map((row) => row.status)).toEqual([
      "400",
      "401",
      "403",
      "404",
      "409",
      "413",
      "422",
      "429",
      "500",
      "502",
      "503",
      "504",
    ]);
    const flat = STATUS_ROWS.map((row) => row.detail).join(" ");
    expect(flat).toContain("bearer works");
    expect(flat).toContain("not a 403");
    expect(flat).toContain("Retry-After");
    expect(flat).toContain("SERVICE_PAUSED");
    expect(flat).toContain("SERVICE_UNAVAILABLE");
    expect(flat).toContain("Reads are limited too");
  });

  it("says every 503 carries Retry-After, as errorHeaders sends it", () => {
    const detail = STATUS_ROWS.find((row) => row.status === "503")!.detail;
    expect(detail).toContain("always carry Retry-After");
    expect(detail).not.toContain("when the time is known");
    for (const code of ["SERVICE_PAUSED", "SERVICE_UNAVAILABLE"] as const) {
      const headers = errorHeaders({
        status: 503,
        code,
        version: "v4",
        message: "down",
        requestId: "req_test",
      });
      expect(Number(headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
    }
  });
});

describe("the table of contents", () => {
  it("lists the cards in page order under their document summaries", () => {
    const cardItems = toc.filter((item) => item.level === 2);
    expect(cardItems.map((item) => item.id)).toEqual(CARDS.map((c) => c.id));
    expect(cardItems.map((item) => item.label)).toEqual(
      CARDS.map((c) => c.title),
    );
  });

  it("carries the sections between them", () => {
    expect(toc.filter((item) => !item.level).map((item) => item.id)).toEqual([
      "overview",
      "authentication",
      "finding-object",
      "endpoints",
      "status-codes",
      "moved-to-internal",
    ]);
  });
});

describe("the moved cards", () => {
  it("keep every anchor the integrator reference had for a session-only route", () => {
    expect(MOVED_ROWS.map((row) => row.id)).toEqual(
      expect.arrayContaining([
        "post-keys",
        "patch-domains-id",
        "delete-domains",
        "post-browser-sessions",
        "post-webhooks-rotate-secret",
      ]),
    );
    expect(new Set(MOVED_ROWS.map((row) => row.id)).size).toBe(
      MOVED_ROWS.length,
    );
    for (const row of MOVED_ROWS) {
      expect(
        CARDS.some((card) => card.id === row.id),
        `${row.id} is a supported card now`,
      ).toBe(false);
    }
  });
});
