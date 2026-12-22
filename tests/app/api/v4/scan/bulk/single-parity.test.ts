/**
 * "Same URL, same result" only holds if a URL is scanned the same way in a
 * batch as on its own. Drives both real routes, and the real batch runner,
 * down to executeScan and compares what each hands it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { executeScan } = vi.hoisted(() => ({
  executeScan: vi.fn(async (_params: Record<string, unknown>) => {}),
}));

vi.mock("@/lib/database/db", () => ({
  default: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) },
}));
vi.mock("@/lib/config/runtime-config", async () => {
  const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
  type Key = keyof typeof SETTINGS_REGISTRY;
  return {
    getSetting: async (key: Key) => SETTINGS_REGISTRY[key].default,
    getSettings: async (keys: Key[]) =>
      Object.fromEntries(keys.map((k) => [k, SETTINGS_REGISTRY[k].default])),
  };
});
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getSession: async () => ({ userId: 42 }),
}));
vi.mock("@/lib/rate-limiting/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limiting/rate-limit")>()),
  checkRateLimit: async () => ({ allowed: true }),
}));
vi.mock("@/lib/rate-limiting/daily-limits", () => {
  const quota = { allowed: true, limit: -1, used: 0, remaining: -1 };
  return {
    canMakeRequest: async () => quota,
    getDailyLimit: async () => -1,
    incrementDailyCountCapped: async () => ({ recorded: true, count: 1 }),
    checkAndRecordRequest: async () => quota,
    getRateLimitHeaders: () => ({}),
  };
});
vi.mock("@/lib/billing/plan-limits", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/billing/plan-limits")>()),
  getUserPlanLimits: async () => null,
}));
// The real one refuses every scheme but http and https unless told otherwise.
vi.mock("@/lib/scanner/safe-fetch", () => ({
  validateScanTarget: async (url: string, opts?: { schemes?: string[] }) => ({
    safe: (opts?.schemes ?? ["http:", "https:"]).includes(
      new URL(url).protocol,
    ),
  }),
}));
vi.mock("@/lib/scanner/access-rules", () => ({
  checkAccessRules: async () => ({ allowed: true }),
}));
vi.mock("@/lib/rate-limiting/target-limits", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/rate-limiting/target-limits")
  >()),
  checkTargetScanLimit: async () => ({ allowed: true }),
}));
vi.mock("@/lib/rate-limiting/concurrent-scans", () => ({
  checkConcurrentScanLimit: async () => ({ allowed: true }),
  releaseBulkWaiting: () => {},
  // The single route charges the quota inside this callback.
  reserveConcurrentScanSlot: async (
    _userId: number,
    insert: (client: { query: () => Promise<unknown> }) => Promise<number>,
  ) => ({
    ok: true,
    scanId: await insert({ query: async () => ({ rows: [{ id: 1 }] }) }),
    publicId: "a".repeat(32),
  }),
  reserveConcurrentScanBatch: async () => ({
    ok: true,
    scanIds: [1],
    publicIds: ["a".repeat(32)],
  }),
}));
vi.mock("@/lib/scanner/execute-scan", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scanner/execute-scan")>()),
  executeScan,
}));

const single = await import("@/app/api/v4/scan/route");
const bulk = await import("@/app/api/v4/scan/bulk/route");

async function handedToTheEngine(
  route: { POST: typeof single.POST },
  path: string,
  body: unknown,
) {
  executeScan.mockClear();
  const res = await route.POST(
    new NextRequest(`http://localhost/api/v4/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  expect(res.status, await res.clone().text()).toBeLessThan(300);
  await vi.waitFor(() => expect(executeScan).toHaveBeenCalledTimes(1));
  // Not checks: the batch sends one email for all its URLs, the address is
  // stored canonical, and an unset option and an absent one are the same.
  const { silenceRoutineEmail: _email, ...params } =
    executeScan.mock.calls[0][0];
  const { url: _url, ...rest } = params;
  return Object.fromEntries(
    Object.entries(rest).filter(([, v]) => v !== undefined && v !== false),
  );
}

beforeEach(() => executeScan.mockClear());

describe("a URL in a batch and the same URL on its own", () => {
  it.each([
    "https://example.com",
    "https://example.com/docs?page=2",
    "http://example.com",
    "example.com",
    "93.184.216.34",
    "ssh://example.com:22",
  ])("run the same checks with the same options for %s", async (url) => {
    const alone = await handedToTheEngine(single, "scan", { url });
    const inBatch = await handedToTheEngine(bulk, "scan/bulk", { urls: [url] });
    expect(inBatch).toEqual(alone);
    expect(inBatch.selectedScanners).toBeNull();
  });

  it("probes a bare IP in a batch instead of grading it as a website", async () => {
    const inBatch = await handedToTheEngine(bulk, "scan/bulk", {
      urls: ["93.184.216.34"],
    });
    expect(inBatch.isRawIpTarget).toBe(true);
  });
});
