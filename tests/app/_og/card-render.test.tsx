/**
 * The social cards for a shared report and a host report, rendered for real
 * through next/og, not read as source.
 *
 * Production (v3.9.1) answers both with a Cloudflare 502 for every report that
 * has a summary. The cause is the severity row: each count went in as a
 * number, satori rejects a number child ("Expected <div> to have explicit
 * display: flex ... more than one child node"), and it throws while the body
 * streams, after next/og has already sent 200 and image/png. The origin then
 * drops the connection mid-response, which Cloudflare reports as 502. The fix
 * (84191900) passes String(count); nothing tested it, because tests could not
 * import a .tsx module until vitest.config.ts compiled JSX.
 *
 * The stream is consumed in full on purpose: the status and headers look fine
 * on the broken version, and only reading the body surfaces the failure.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ImageResponse } from "next/og";
import { OG_LIVE_DATA_HEADERS } from "@/app/_og/cache";

const shareSummary = vi.hoisted(() => ({ value: null as unknown }));
const hostSummary = vi.hoisted(() => ({ value: null as unknown }));

// The host card's headline helper reaches lib/scanner/host-reputation, which
// imports the pool. Nothing here should touch a database.
vi.mock("@/lib/database/db", () => ({
  default: {
    query: () => {
      throw new Error("no database in this test");
    },
  },
}));
vi.mock("@/app/shared/[token]/share-summary", () => ({
  getShareSummary: async () => shareSummary.value,
}));
vi.mock("@/app/host/[hostname]/host-summary", () => ({
  getHostSummary: async () => hostSummary.value,
  decodeHostParam: (raw: string) => raw,
}));

/** Read the whole body and return its PNG width and height. */
async function renderedSize(res: Response): Promise<[number, number]> {
  const png = Buffer.from(await res.arrayBuffer());
  expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

// One, two and three digits, plus zero: the shapes a real report has.
const COUNTS = { critical: 0, high: 12, medium: 125, low: 3, info: 40 };
const CLEAN = { critical: 0, high: 0, medium: 0, low: 0, info: 3 };
const LONG_HOST = `${"a-very-long-subdomain-name.".repeat(8)}example.com`;
const HOSTILE_HOST = "<script>alert(1)</script>.example.com";

async function renderShared(summary: unknown) {
  shareSummary.value = summary;
  const { default: card } =
    await import("@/app/shared/[token]/opengraph-image");
  const res = await card({
    params: Promise.resolve({ token: "t".repeat(64) }),
  });
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("image/png");
  expect(res.headers.get("cache-control")).toBe(
    OG_LIVE_DATA_HEADERS["cache-control"],
  );
  return renderedSize(res);
}

async function renderHost(summary: unknown, hostname = "example.com") {
  hostSummary.value = summary;
  const { default: card } =
    await import("@/app/host/[hostname]/opengraph-image");
  const res = await card({ params: Promise.resolve({ hostname }) });
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe(
    OG_LIVE_DATA_HEADERS["cache-control"],
  );
  return renderedSize(res);
}

const sharedSummary = (over: Record<string, unknown> = {}) => ({
  hostname: "example.com",
  url: "https://example.com/",
  ...COUNTS,
  total: 180,
  scannedAt: new Date("2026-10-20T12:00:00Z"),
  grade: "C",
  ...over,
});

const hostSummaryRow = (over: Record<string, unknown> = {}) => ({
  host: "example.com",
  dangerScore: 7,
  ...COUNTS,
  lastScannedAt: new Date("2026-10-20T12:00:00Z"),
  grade: "D",
  ...over,
});

describe("shared report card", () => {
  beforeEach(() => {
    shareSummary.value = null;
  });

  it.each([
    ["a normal report", {}],
    ["a long hostname", { hostname: LONG_HOST }],
    ["a hostname that is markup", { hostname: HOSTILE_HOST }],
    ["a report with no grade", { grade: null }],
    ["a clean report", { ...CLEAN, total: 3, grade: "A+" }],
    ["a single finding", { ...CLEAN, low: 1, total: 1 }],
    ["a report with no scan date", { scannedAt: null }],
  ])(
    "renders %s as 1200x630",
    async (_name, over) => {
      expect(await renderShared(sharedSummary(over))).toEqual([1200, 630]);
    },
    30_000,
  );

  it("renders the unavailable card for a revoked or unknown link", async () => {
    expect(await renderShared(null)).toEqual([1200, 630]);
  }, 30_000);
});

describe("host report card", () => {
  beforeEach(() => {
    hostSummary.value = null;
  });

  it.each([
    ["a risk score of 7", {}],
    ["no risk score yet", { dangerScore: null }],
    ["a long hostname", { host: LONG_HOST }],
    ["a hostname that is markup", { host: HOSTILE_HOST }],
    ["no grade", { grade: null }],
    ["a clean host", { ...CLEAN, dangerScore: 0, grade: "A+" }],
    ["no scan date", { lastScannedAt: null }],
  ])(
    "renders %s as 1200x630",
    async (_name, over) => {
      expect(await renderHost(hostSummaryRow(over))).toEqual([1200, 630]);
    },
    30_000,
  );

  it("renders the unscanned card for a host with no public scan", async () => {
    expect(await renderHost(null, "never-scanned.example")).toEqual([
      1200, 630,
    ]);
  }, 30_000);

  it("renders the unscanned card for a path that is not a hostname", async () => {
    expect(
      await renderHost(null, "Your%20account%20is%20locked%3A%20visit%20evil"),
    ).toEqual([1200, 630]);
  }, 30_000);
});

describe("site default card", () => {
  it("renders as 1200x630", async () => {
    const { OgDefaultCard, OG_SIZE } = await import("@/app/_og/card");
    const res = new ImageResponse(<OgDefaultCard />, OG_SIZE);
    expect(await renderedSize(res)).toEqual([1200, 630]);
  }, 30_000);
});

describe("why the counts are strings", () => {
  // If this starts passing, satori accepts number children and the String()
  // in app/_og/card.tsx is no longer needed. Until then it is the whole fix.
  it("still fails the stream on a number child, after a 200 has been sent", async () => {
    const res = new ImageResponse(
      <div style={{ display: "flex" }}>
        <div style={{ fontSize: 28 }}>{12}</div>
      </div>,
      { width: 200, height: 100 },
    );
    expect(res.status).toBe(200);
    await expect(res.arrayBuffer()).rejects.toThrow(/display/);
  }, 30_000);
});
