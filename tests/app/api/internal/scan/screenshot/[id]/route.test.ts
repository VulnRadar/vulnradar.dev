import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * GET /api/v3/scan/screenshot/[id], with the route's own helpers running
 * (resolveScanRow, getScanResourceAccess, readScanScreenshot) over a faked
 * pool. tests/app/api/v3/scan/screenshot/route.test.ts covers the public-scan
 * and legacy-id branches with those helpers mocked; this file covers what it
 * does not: a private scan for nobody, for a stranger, and for a scan with no
 * capture all answer the same 404, and the owner's image goes out under a
 * policy that cannot run anything it contains.
 */

// An empty answer until each test installs its own, for the concurrency
// queue's startup reconciliation, which queries while the route module loads.
const mockQuery = vi.fn(async (..._args: unknown[]) => ({
  rows: [] as unknown[],
}));
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({ getSession: () => mockGetSession() }));

const { GET } = await import("@/app/api/internal/scan/screenshot/[id]/route");

const OWNER = 7;
const STRANGER = 8;
const PUBLIC_ID = "a".repeat(32);

interface FakeScan {
  id: number;
  public_id: string;
  user_id: number;
  team_id: number | null;
  is_public: boolean;
}

let scans: FakeScan[];
let screenshots: Map<number, { image_data: Buffer; content_type: string }>;

function answer(sql: string, params: unknown[]) {
  if (/FROM scan_history_teams/.test(sql)) {
    const scan = scans.find((s) => s.id === params[0]);
    return { rows: scan?.team_id ? [{ team_id: scan.team_id }] : [] };
  }
  if (/FROM scan_history\b/.test(sql)) {
    const [publicId, numericId] = params;
    const scan = scans.find(
      (s) =>
        s.public_id === publicId || (numericId !== null && s.id === numericId),
    );
    return { rows: scan ? [scan] : [] };
  }
  if (/FROM team_members/.test(sql)) return { rows: [] };
  if (/FROM users/.test(sql)) return { rows: [{ role: "user" }] };
  if (/FROM scan_screenshots/.test(sql)) {
    const shot = screenshots.get(params[0] as number);
    return { rows: shot ? [shot] : [] };
  }
  throw new Error(`unexpected query: ${sql}`);
}

function screenshotQueries(): number {
  return mockQuery.mock.calls.filter(([sql]) =>
    /FROM scan_screenshots/.test(String(sql)),
  ).length;
}

function signedIn(userId: number | null) {
  mockGetSession.mockResolvedValue(
    userId === null ? null : { userId, email: `u${userId}@example.test` },
  );
}

function callGet(id: string) {
  return GET(new NextRequest(`http://localhost/api/v3/scan/screenshot/${id}`), {
    params: Promise.resolve({ id }),
  });
}

beforeEach(() => {
  mockQuery.mockReset();
  mockQuery.mockImplementation(async (...args: unknown[]) =>
    answer(String(args[0]), (args[1] ?? []) as unknown[]),
  );
  scans = [
    {
      id: 41,
      public_id: PUBLIC_ID,
      user_id: OWNER,
      team_id: null,
      is_public: false,
    },
  ];
  screenshots = new Map([
    [
      41,
      {
        image_data: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        content_type: "image/png",
      },
    ],
  ]);
});

describe("GET /api/v3/scan/screenshot/[id], refusals", () => {
  it("404s a private scan with no session, without reading the image", async () => {
    signedIn(null);
    const res = await callGet(PUBLIC_ID);
    expect(res.status).toBe(404);
    expect(screenshotQueries()).toBe(0);
  });

  it("404s another user's private scan, without reading the image", async () => {
    signedIn(STRANGER);
    const res = await callGet(PUBLIC_ID);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
    expect(screenshotQueries()).toBe(0);
  });

  it("404s a scan id that matches nothing", async () => {
    signedIn(OWNER);
    const res = await callGet("b".repeat(32));
    expect(res.status).toBe(404);
  });

  it("404s the owner's scan when it has no screenshot", async () => {
    screenshots.clear();
    signedIn(OWNER);
    const res = await callGet(PUBLIC_ID);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
  });

  it("answers every refusal with the same body, so none of them says the scan exists", async () => {
    signedIn(null);
    const anonymous = await (await callGet(PUBLIC_ID)).text();
    signedIn(STRANGER);
    const stranger = await (await callGet(PUBLIC_ID)).text();
    signedIn(OWNER);
    const unknown = await (await callGet("b".repeat(32))).text();
    expect(new Set([anonymous, stranger, unknown]).size).toBe(1);
  });
});

describe("GET /api/v3/scan/screenshot/[id], the owner", () => {
  it("serves the stored bytes with their content type", async () => {
    signedIn(OWNER);
    const res = await callGet(PUBLIC_ID);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    );
  });

  it("sends the image under default-src 'none' and sandbox, with nosniff", async () => {
    signedIn(OWNER);
    const res = await callGet(PUBLIC_ID);
    expect(res.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; sandbox",
    );
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("keeps a private scan's image out of shared caches", async () => {
    signedIn(OWNER);
    const res = await callGet(PUBLIC_ID);
    expect(res.headers.get("Cache-Control")).toMatch(/^private\b/);
  });
});
