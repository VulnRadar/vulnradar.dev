import { beforeEach, describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

const checkRateLimit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/rate-limiting/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limiting/rate-limit")>()),
  checkRateLimit,
}));
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "203.0.113.7",
}));

import { inSpace } from "../_contract";
import { allCheckDefs } from "@/lib/scanner/registry";
import {
  ASYNC_CHECKS,
  getAsyncCheckDef,
} from "@/lib/scanner/async-check-catalog";
import { extractCheckId } from "@/lib/scanner/check-id";
import * as route from "@/app/api/v4/finding-types/route";

interface Row {
  id: string;
  type: string;
  title: string;
  category: string;
  severity: string;
  description: string;
  idPrefix?: string;
  emitted?: boolean;
  emittedAs?: string[];
}

function call() {
  return route.GET(
    new NextRequest("http://localhost/api/v3/finding-types", {
      method: "GET",
    }),
  );
}

async function rows(): Promise<Row[]> {
  return (await (await call()).json()).data;
}

const BUDGET = {
  allowed: true,
  remaining: 59,
  retryAfterSeconds: 0,
  limit: 60,
  windowSeconds: 60,
  resetSeconds: 42,
};

beforeEach(() => {
  checkRateLimit.mockReset();
  checkRateLimit.mockResolvedValue(BUDGET);
});

describe("the limit per address", () => {
  it("is counted, and every answer says what is left", async () => {
    const res = await call();
    expect(checkRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        key: "finding-types:203.0.113.7",
        limit: "publicScans",
      }),
    );
    expect(res.headers.get("RateLimit-Policy")).toBe('"per-ip";q=60;w=60');
    expect(res.headers.get("RateLimit")).toBe('"per-ip";r=59;t=42');
    // Another caller must never be served this one's numbers.
    expect(res.headers.get("Cache-Control")).toMatch(/^private,/);
  });

  it("refuses past it with Retry-After and nothing a cache keeps", async () => {
    checkRateLimit.mockResolvedValue({
      ...BUDGET,
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 42,
    });
    const res = await call();
    expect(res.status).toBe(429);
    expect((await res.json()).code).toBe("RATE_LIMITED");
    expect(res.headers.get("Retry-After")).toBe("42");
    expect(res.headers.get("RateLimit")).toBe('"per-ip";r=0;t=42');
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("claims no limit when the database cannot count one", async () => {
    checkRateLimit.mockRejectedValue(new Error("down"));
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("RateLimit")).toBeNull();
    expect(res.headers.get("RateLimit-Policy")).toBeNull();
  });
});

describe("GET /api/v3/finding-types", () => {
  it("tells clients they may keep it for an hour", async () => {
    const res = await call();

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/application\/json/);
    expect(res.headers.get("Cache-Control")).toBe(
      "private, max-age=3600, must-revalidate",
    );
  });

  it("answers the same body on every call", async () => {
    expect(await (await call()).text()).toBe(await (await call()).text());
  });

  it("lists every registered check and every async probe", async () => {
    const json = await (await call()).json();
    const asyncCount = Object.values(ASYNC_CHECKS).length;

    expect(json.success).toBe(true);
    expect(json.count).toBe(allCheckDefs.length + asyncCount);
    expect(json.data).toHaveLength(allCheckDefs.length + asyncCount);
  });

  it("keeps the six original keys on a row that is reported under its own id", async () => {
    const data = await rows();
    const headers = data.find((r) => r.id === "hsts-missing");

    expect(Object.keys(headers ?? {}).sort()).toEqual([
      "category",
      "description",
      "id",
      "severity",
      "title",
      "type",
    ]);
  });

  it("keeps the category counts equal to the rows listed under them", async () => {
    const json = await (await call()).json();
    const tally: Record<string, number> = {};
    for (const row of json.data as Row[]) {
      tally[row.category] = (tally[row.category] ?? 0) + 1;
    }
    for (const [category, count] of Object.entries(
      json.categories as Record<string, number>,
    )) {
      expect(tally[category] ?? 0, category).toBe(count);
    }
  });

  describe("async probes", () => {
    it("resolves every async check id to a row of type async-probe", async () => {
      const data = await rows();
      const byId = new Map(data.map((r) => [r.id, r]));

      for (const def of Object.values(ASYNC_CHECKS)) {
        const row = byId.get(def.checkId);
        expect(row, def.checkId).toBeDefined();
        expect(row?.type).toBe("async-probe");
        expect(row?.title).toBe(def.title);
        expect(row?.category).toBe(def.category);
        expect(row?.severity).toBe(def.severity);
        expect(row?.idPrefix).toBe(def.checkId);
      }
    });

    it("resolves the prefix of a real finding id back to its row", async () => {
      const data = await rows();
      const findingId = `${ASYNC_CHECKS.missingSpfRecord.checkId}--k3j9x1`;
      const row = data.find((r) => r.idPrefix === extractCheckId(findingId));

      expect(row?.title).toBe("Missing SPF Record");
      expect(getAsyncCheckDef(row?.idPrefix ?? "")).toBe(
        ASYNC_CHECKS.missingSpfRecord,
      );
    });

    it("never reuses a registry id", async () => {
      const data = await rows();
      const ids = data.map((r) => r.id);

      expect(new Set(ids).size).toBe(ids.length);
    });

    it("gives every async row a description", async () => {
      for (const row of (await rows()).filter(
        (r) => r.type === "async-probe",
      )) {
        expect(row.description.length, row.id).toBeGreaterThan(20);
      }
    });
  });

  describe("write-up entries", () => {
    it("marks an entry no scan reports under its own id, and names what it does report", async () => {
      const row = (await rows()).find((r) => r.id === "spf-record");

      expect(row?.emitted).toBe(false);
      expect(row?.emittedAs).toEqual(["async-missing-spf-record"]);
    });

    it("points every emittedAs at a row the same response lists", async () => {
      const data = await rows();
      const ids = new Set(data.map((r) => r.id));
      const marked = data.filter((r) => r.emitted === false);

      expect(marked.length).toBeGreaterThanOrEqual(47);
      for (const row of marked) {
        for (const asyncId of row.emittedAs ?? []) {
          expect(ids.has(asyncId), `${row.id} -> ${asyncId}`).toBe(true);
        }
      }
    });

    it("leaves emitted off every row a scan reports under its own id", async () => {
      const row = (await rows()).find(
        (r) => r.id === "dns-dnssec-algorithm-weak",
      );

      expect(row).toBeDefined();
      expect("emitted" in (row ?? {})).toBe(false);
    });
  });
});

describe("GET /api/v4/finding-types - the v4 contract", () => {
  const request = () =>
    new NextRequest("http://localhost/api/v3/finding-types", { method: "GET" });

  it.each(["v4", "v4 without marker"] as const)(
    "answers %s with the bytes the v3 alias gets, cache header included",
    async (space) => {
      const v4 = await route.GET(await inSpace(request(), space));
      const v3 = await route.GET(await inSpace(request(), "v3 alias"));
      expect(v4.status).toBe(200);
      expect(v4.headers.get("Cache-Control")).toBe(
        v3.headers.get("Cache-Control"),
      );
      expect(await v4.text()).toBe(await v3.text());
    },
  );
});
