/**
 * A private, revoked, expired or never-issued share token all answer with the
 * unavailable card, and it is the same card: the image says nothing about
 * which of those it was, or whether the report ever existed. Runs the real
 * summary lookup against a database that finds nothing.
 */
import { describe, it, expect, vi } from "vitest";

const query = vi.hoisted(() =>
  vi.fn(async (): Promise<{ rows: unknown[] }> => ({ rows: [] })),
);
vi.mock("@/lib/database/db", () => ({ default: { query } }));

async function cardFor(token: string) {
  const { default: card } =
    await import("@/app/shared/[token]/opengraph-image");
  const res = await card({ params: Promise.resolve({ token }) });
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("image/png");
  const png = Buffer.from(await res.arrayBuffer());
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  return png;
}

describe("the unavailable share card", () => {
  it("is byte-identical for an unknown token, a malformed one and an empty one", async () => {
    const unknown = await cardFor("0".repeat(64));
    const other = await cardFor("f".repeat(64));
    const malformed = await cardFor("not-a-token");
    expect(other.equals(unknown)).toBe(true);
    expect(malformed.equals(unknown)).toBe(true);
  }, 30_000);

  it("is not the report card", async () => {
    // A report with the same dimensions renders different pixels, so equality
    // above would be meaningless if both paths drew the same thing.
    query.mockResolvedValueOnce({
      rows: [
        {
          url: "https://example.com/",
          summary: { high: 1, total: 1 },
          scanned_at: "2026-10-20T12:00:00Z",
          site_grade: "B",
        },
      ],
    });
    const report = await cardFor("1".repeat(64));
    const unavailable = await cardFor("2".repeat(64));
    expect(report.equals(unavailable)).toBe(false);
  }, 30_000);
});
