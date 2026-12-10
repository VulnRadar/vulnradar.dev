/**
 * GET /api/v4/history: the target type on each row and the ?type= filter.
 *
 * The unit tier fakes the pool, so this proves the clause and its bound
 * values, not what PostgreSQL returns for them.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { inSpace } from "../_contract";

const mockBusinessQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: {
    query: async (sql: string, params?: unknown[]) =>
      sql.trim().startsWith("SELECT key, value FROM system_settings")
        ? { rows: [] }
        : mockBusinessQuery(sql, params),
  },
}));

vi.mock("@/lib/auth", () => ({
  getSession: async () => ({ userId: 7 }),
}));

const { invalidateSettingsCache } = await import("@/lib/config/runtime-config");
const { GET } = await import("@/app/api/v4/history/route");

const list = async (query: string, space: "v4" | "v3 alias" = "v4") =>
  GET(
    await inSpace(
      new NextRequest(`http://localhost/api/v4/history${query}`),
      space,
    ),
  );

function answers() {
  mockBusinessQuery.mockResolvedValueOnce({
    rows: [{ plan: "free", role: "user" }],
  });
  mockBusinessQuery.mockResolvedValueOnce({
    rows: [{ id: "a", url: "https://api.test", target_type: "rest-api" }],
  });
  mockBusinessQuery.mockResolvedValueOnce({ rows: [{ total: 9, matched: 1 }] });
}

const listCall = () =>
  mockBusinessQuery.mock.calls.find(([sql]) =>
    String(sql).includes("ORDER BY sh.scanned_at DESC"),
  )!;
const countCall = () =>
  mockBusinessQuery.mock.calls.find(([sql]) =>
    String(sql).includes("COUNT(*)"),
  )!;

beforeEach(() => {
  invalidateSettingsCache();
  mockBusinessQuery.mockReset();
});

describe("GET /api/v4/history - target type", () => {
  it("selects each row's target_type and filters nothing when no type was asked", async () => {
    answers();
    const res = await list("");

    expect(res.status).toBe(200);
    expect(listCall()[0]).toContain("sh.target_type");
    expect(listCall()[0]).not.toContain("sh.target_type =");
  });

  it("is not part of v3: the alias ignores ?type=, valid or not", async () => {
    answers();
    const res = await list("?type=nonsense", "v3 alias");
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(listCall()[0]).not.toContain("sh.target_type =");
    expect(listCall()[0]).not.toContain("sh.target_type IS NULL");
    expect(json.type).toBeNull();
  });

  it("narrows the page and the matched count to one type, bound, never spliced", async () => {
    answers();
    const res = await list("?type=rest-api");
    const json = await res.json();

    const [sql, params] = listCall();
    const placeholder = (params as unknown[]).indexOf("rest-api") + 1;
    expect(placeholder).toBeGreaterThan(0);
    expect(sql).toContain(`sh.target_type = $${placeholder}`);
    expect(sql).not.toContain("'rest-api'");
    // The counts statement filters `matched` by the same condition and leaves
    // `total` as the account total.
    const [countSql, countParams] = countCall();
    expect(countSql).toContain(
      `COUNT(*) FILTER (WHERE sh.target_type = $${placeholder})`,
    );
    expect(countParams).toEqual(params?.slice(0, -2));
    expect(json.matched).toBe(1);
    expect(json.total).toBe(9);
  });

  // The list shows a dash for a row with no type and for the classifier's
  // own 'unknown', and a repository scan as a repo. The filter has to find
  // exactly the rows that show the dash, or one can never be found by it.
  it("finds every row the list shows unclassified with ?type=unclassified, and no repository scan", async () => {
    answers();
    await list("?type=unclassified");

    const [sql, params] = listCall();
    expect(sql).toContain(
      "(sh.target_type IS NULL OR sh.target_type = 'unknown') AND sh.scan_type <> 'github'",
    );
    expect(countCall()[0]).toContain("sh.target_type = 'unknown'");
    expect(params).not.toContain("unclassified");
  });

  it("combines with the URL search rather than replacing it", async () => {
    answers();
    await list("?q=shop&type=graphql");

    const [sql, params] = listCall();
    expect(sql).toContain("sh.url ILIKE");
    expect(params).toEqual(expect.arrayContaining(["%shop%", "graphql"]));
    expect(countCall()[0]).toMatch(/ILIKE .* AND sh\.target_type = \$\d/);
  });

  it("refuses a type that is not one with a 400 listing them, before the list query", async () => {
    mockBusinessQuery.mockResolvedValueOnce({
      rows: [{ plan: "free", role: "user" }],
    });
    const res = await list("?type=api");

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(JSON.stringify(json)).toContain("rest-api");
    expect(JSON.stringify(json)).toContain("unclassified");
    expect(
      mockBusinessQuery.mock.calls.some(([sql]) =>
        String(sql).includes("FROM scan_history"),
      ),
    ).toBe(false);
  });

  it("treats a blank type as no filter, like a cleared q", async () => {
    answers();
    const res = await list("?type=%20");

    expect(res.status).toBe(200);
    expect(listCall()[0]).not.toContain("sh.target_type =");
  });
});
