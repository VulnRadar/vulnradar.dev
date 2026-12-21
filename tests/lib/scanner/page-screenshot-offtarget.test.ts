/**
 * A page that sends the headless browser somewhere the scanner's SSRF guard
 * would refuse must not have the result captured. validateScanTarget only
 * sees the entry URL, so captureViaCdp re-checks every frame the browser
 * actually navigated to (navigatedOffSafeTarget). This drives that through
 * capturePageScreenshot with a scripted CDP connection; DNS is a stubbed
 * validateScanTarget, the private-literal check is the real one.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  validateScanTarget: vi.fn(),
  openCdpPageSession: vi.fn(),
}));

vi.mock("@/lib/browserbase/client", () => ({
  createBrowserSession: vi.fn(async () => ({
    id: "sess_off",
    status: "RUNNING",
    url: "",
    connectUrl: "wss://example/connect",
  })),
  endBrowserSession: vi.fn(async () => undefined),
  openCdpPageSession: mocks.openCdpPageSession,
  isBrowserBaseConfigured: () => true,
}));
vi.mock("@/lib/scanner/safe-fetch", async (orig) => ({
  ...(await orig<typeof import("@/lib/scanner/safe-fetch")>()),
  validateScanTarget: mocks.validateScanTarget,
}));
vi.mock("@/lib/billing/browserbase-usage", () => ({
  checkBrowserbaseQuota: vi.fn(async () => ({ allowed: true })),
  recordBrowserbaseSeconds: vi.fn(async () => undefined),
}));
vi.mock("@/lib/browserbase/concurrency-queue", () => ({
  acquireConcurrencySlot: vi.fn(async () => ({
    acquired: true,
    queued: false,
  })),
  releaseConcurrencySlot: vi.fn(async () => undefined),
}));
vi.mock("@/lib/rate-limiting/daily-limits", () => ({
  getUserPlan: vi.fn(async () => "free"),
}));
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

const { capturePageScreenshot } = await import("@/lib/scanner/page-screenshot");

const ENTRY = "https://a.example/";

/** A CDP connection whose navigation lands on `frames`, then screenshots. */
function browserThatLandsOn(...frames: string[]) {
  const handlers = new Map<string, (p: Record<string, unknown>) => void>();
  const send = vi.fn(async (method: string) => {
    if (method === "Page.navigate") {
      for (const url of frames)
        handlers.get("Page.frameNavigated")?.({ frame: { url } });
      handlers.get("Page.loadEventFired")?.({});
    }
    if (method === "Page.captureScreenshot") {
      return { data: Buffer.from("jpeg-bytes").toString("base64") };
    }
    return {};
  });
  mocks.openCdpPageSession.mockResolvedValue({
    send,
    on: (m: string, h: (p: Record<string, unknown>) => void) =>
      void handlers.set(m, h),
    close: vi.fn(),
  });
  return send;
}

beforeEach(() => {
  mocks.validateScanTarget.mockReset();
  mocks.validateScanTarget.mockResolvedValue({ safe: true });
  mocks.openCdpPageSession.mockReset();
});

describe("capturePageScreenshot: a navigation that left the validated target", () => {
  it("captures a page that stayed on its own host", async () => {
    const send = browserThatLandsOn(ENTRY);
    await expect(
      capturePageScreenshot(ENTRY, { userId: 1 }),
    ).resolves.not.toBeNull();
    expect(send).toHaveBeenCalledWith(
      "Page.captureScreenshot",
      expect.anything(),
    );
  });

  it("captures nothing when a frame landed on the cloud-metadata address", async () => {
    const send = browserThatLandsOn(ENTRY, "http://169.254.169.254/");
    await expect(
      capturePageScreenshot(ENTRY, { userId: 1 }),
    ).resolves.toBeNull();
    expect(send).not.toHaveBeenCalledWith(
      "Page.captureScreenshot",
      expect.anything(),
    );
  });

  it("captures nothing when a frame landed on a name that resolves inside", async () => {
    mocks.validateScanTarget.mockImplementation(async (u: string) =>
      u === "https://b.example/"
        ? { safe: false, code: "blocked", resolvedIp: "10.0.0.1" }
        : { safe: true, resolvedIp: "93.184.216.34" },
    );
    const send = browserThatLandsOn(ENTRY, "https://b.example/landing");
    await expect(
      capturePageScreenshot(ENTRY, { userId: 1 }),
    ).resolves.toBeNull();
    expect(mocks.validateScanTarget).toHaveBeenCalledWith("https://b.example/");
    expect(send).not.toHaveBeenCalledWith(
      "Page.captureScreenshot",
      expect.anything(),
    );
  });
});
