import { describe, expect, it } from "vitest";

import { OPS_IN_V3, V3_TO_V4 } from "@/lib/api/migration";
import { getAdapter } from "@/lib/api/v4/adapters";
import { OPERATIONS } from "@/lib/api/v4/operations";
import { OP_NAMES } from "@/lib/api/v4/types";

const row = (id: string) => V3_TO_V4.find((change) => change.id === id)!;
const opsWhere = (test: (entry: (typeof OPERATIONS)[number]) => boolean) =>
  OPERATIONS.filter(test)
    .map((entry) => entry.op)
    .sort();

describe("the v3 to v4 migration table", () => {
  it.each(["B1", "B2", "B3", "B4", "B5", "B6"])("lists %s once", (id) => {
    expect(V3_TO_V4.filter((change) => change.id === id)).toHaveLength(1);
  });

  it("has unique ids and names only real operations", () => {
    expect(new Set(V3_TO_V4.map((change) => change.id)).size).toBe(
      V3_TO_V4.length,
    );
    for (const change of V3_TO_V4) {
      expect(change.ops.length, change.id).toBeGreaterThan(0);
      for (const op of change.ops) expect(OP_NAMES).toContain(op);
    }
  });

  it("fills every field, in copy the docs can print", () => {
    for (const change of V3_TO_V4) {
      for (const field of ["v3", "v4", "why", "clientImpact"] as const) {
        expect(change[field].trim(), `${change.id}.${field}`).not.toBe("");
        expect(change[field], `${change.id}.${field}`).not.toMatch(
          /[\u2013\u2014\u00b7]/,
        );
      }
    }
  });

  it("B2 (the error envelope) applies to every operation v3 has", () => {
    expect([...row("B2").ops].sort()).toEqual([...OPS_IN_V3].sort());
  });

  it("B1 covers every v3 operation that takes a scan id in its path", () => {
    for (const op of opsWhere(
      (entry) => entry.pathId && OPS_IN_V3.includes(entry.op),
    )) {
      expect(row("B1").ops).toContain(op);
    }
  });

  it("B4 names exactly the operations that answer 202", () => {
    expect([...row("B4").ops].sort()).toEqual(
      opsWhere((entry) => entry.creates202),
    );
  });

  it("bulk-rows matches the bulk adapter: no total, rows carry id", () => {
    const { body } = getAdapter("scan.createBulk")(
      {
        submitted: 1,
        total: 1,
        queued: 1,
        failed: 0,
        skipped: 0,
        results: [
          {
            url: "https://a.test",
            success: true,
            scanId: 1,
            publicId: "0123456789abcdef0123456789abcdef",
            status: "queued",
          },
        ],
      },
      { op: "scan.createBulk", status: 200, requestId: "r" },
    );
    expect(body).not.toHaveProperty("total");
    expect((body as { results: unknown[] }).results[0]).toEqual({
      url: "https://a.test",
      success: true,
      id: "0123456789abcdef0123456789abcdef",
      status: "pending",
    });
  });
});
