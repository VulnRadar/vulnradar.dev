import { describe, expect, it } from "vitest";

import { ERROR_CODE_NAMES } from "@/lib/api/error-codes";
import { V4_SCHEMAS, type V4SchemaName } from "@/lib/api/v4/schemas";
import { FAILURE_KINDS } from "@/lib/scanner/failure-kinds";

import { compileSchema, schemaErrors } from "./_schema";

const NAMES = Object.keys(V4_SCHEMAS) as V4SchemaName[];

/** Every property name declared anywhere in a schema, with where it is. */
function propertyNames(node: unknown, at = "", out: string[] = []): string[] {
  if (Array.isArray(node)) {
    node.forEach((item, i) => propertyNames(item, `${at}/${i}`, out));
  } else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (key === "properties" && value && typeof value === "object") {
        for (const name of Object.keys(value)) out.push(`${at}/${name}`);
      }
      propertyNames(value, `${at}/${key}`, out);
    }
  }
  return out;
}

describe("v4 JSON Schemas", () => {
  it.each(NAMES)("%s compiles under strict mode", (name) => {
    expect(() => compileSchema(name)).not.toThrow();
  });

  it("names no property with an underscore (B3: camelCase)", () => {
    const offenders = NAMES.flatMap((name) =>
      propertyNames(V4_SCHEMAS[name], name),
    ).filter((where) => where.split("/").pop()!.includes("_"));
    expect(offenders).toEqual([]);
  });

  it("enumerates exactly the error code registry", () => {
    expect(V4_SCHEMAS.ErrorCode.enum).toEqual(ERROR_CODE_NAMES);
  });

  it("enumerates exactly the failure kinds a scan row can carry", () => {
    const status = V4_SCHEMAS.ScanStatus.properties as Record<
      string,
      { enum?: unknown }
    >;
    expect(status.failureKind.enum).toEqual([...FAILURE_KINDS]);
  });

  it("closes every resource, so a key no adapter should send fails validation", () => {
    for (const name of [
      "Error",
      "Quota",
      "Scan",
      "AuthenticatedScan",
      "ScanStatus",
      "ScanCreated",
      "ScanCancelled",
      "HistoryRow",
      "HistoryPage",
      "HistoryUpdate",
      "BulkResult",
      "Reputation",
      "VerifyResult",
      "Me",
    ] as const) {
      expect(V4_SCHEMAS[name].additionalProperties, name).toBe(false);
    }
    expect(
      schemaErrors("ScanCancelled", {
        id: "a".repeat(32),
        status: "failed",
        failureKind: "cancelled",
        cancelled: true,
      }),
    ).not.toEqual([]);
  });

  it("refuses a numeric scan id and accepts only 32 lowercase hex", () => {
    const created = { status: "pending" };
    expect(schemaErrors("ScanCreated", { ...created, id: 4512 })).not.toEqual(
      [],
    );
    expect(
      schemaErrors("ScanCreated", { ...created, id: "A".repeat(32) }),
    ).not.toEqual([]);
    expect(
      schemaErrors("ScanCreated", { ...created, id: "a".repeat(32) }),
    ).toEqual([]);
  });

  it("spells unlimited quota as null and refuses v3's stand-ins only by type", () => {
    const window = {
      used: 1,
      resetsAt: "2026-11-21T00:00:00.000Z",
    };
    expect(
      schemaErrors("Quota", {
        scans: { ...window, limit: 150, remaining: 149 },
        requests: { ...window, limit: null, remaining: null },
      }),
    ).toEqual([]);
    expect(
      schemaErrors("Quota", {
        scans: { ...window, limit: "unlimited", remaining: -1 },
        requests: null,
      }),
    ).not.toEqual([]);
  });

  it("accepts the request bodies the docs show", () => {
    expect(
      schemaErrors("ScanCreateRequest", {
        url: "https://example.com",
        scanners: null,
        portScan: true,
      }),
    ).toEqual([]);
    expect(
      schemaErrors("CrawlCreateRequest", {
        url: "https://example.com",
        urls: ["https://example.com/a"],
      }),
    ).toEqual([]);
    expect(schemaErrors("BulkCreateRequest", { urls: [] })).not.toEqual([]);
    expect(schemaErrors("VerifyRequest", { scanId: "f".repeat(32) })).toEqual(
      [],
    );
    expect(schemaErrors("VerifyRequest", { scanId: 4512 })).not.toEqual([]);
    expect(
      schemaErrors("VerifyRequest", {
        scanId: "f".repeat(32),
        findingId: "hsts-missing--1a2b3c4d",
      }),
    ).toEqual([]);
    expect(
      schemaErrors("VerifyRequest", { scanId: "f".repeat(32), findingId: "" }),
    ).not.toEqual([]);
  });
});
