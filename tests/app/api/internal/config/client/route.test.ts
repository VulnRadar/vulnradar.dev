/**
 * GET /api/v3/config/client: the one place admin-editable settings cross to
 * the browser. Only the settings resolver is faked; the field mapping and the
 * keys asked for are the real route.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockGetSettings = vi.fn();

vi.mock("@/lib/config/runtime-config", () => ({
  getSettings: (...args: unknown[]) => mockGetSettings(...args),
}));

let emailConfigured = true;
vi.mock("@/lib/email/email", () => ({
  isEmailConfigured: () => emailConfigured,
}));

let maintenance = false;
vi.mock("@/lib/admin/service-state", () => ({
  getServiceState: async () => ({ maintenance }),
}));

const { GET } = await import("@/app/api/internal/config/client/route");

beforeEach(() => {
  emailConfigured = true;
  maintenance = false;
  mockGetSettings.mockReset();
  mockGetSettings.mockImplementation(async (keys: readonly string[]) =>
    Object.fromEntries(keys.map((k) => [k, k])),
  );
});

describe("GET /api/v3/config/client", () => {
  it("sends the scan watchdog budgets the dashboard's wait is derived from", async () => {
    // The dashboard used to wait a fixed 6 or 16 minutes, so an admin who
    // raised either budget had running scans declared failed. It can only
    // follow them if the budgets cross to the browser.
    const res = await GET();
    const body = await res.json();

    expect(mockGetSettings.mock.calls[0][0]).toEqual(
      expect.arrayContaining([
        "SCAN_TIMEOUT_SECONDS",
        "CRAWL_SCAN_TIMEOUT_SECONDS",
      ]),
    );
    expect(body.scanTimeoutSeconds).toBe("SCAN_TIMEOUT_SECONDS");
    expect(body.crawlScanTimeoutSeconds).toBe("CRAWL_SCAN_TIMEOUT_SECONDS");
  });

  it("still sends the poll interval and the feature flags", async () => {
    const body = await (await GET()).json();
    expect(body.scanStatusPollIntervalMs).toBe("SCAN_STATUS_POLL_INTERVAL_MS");
    expect(body.featureBulkScans).toBe("FEATURE_BULK_SCANS");
  });

  it("says whether maintenance mode is on, for the middleware's 503", async () => {
    // middleware.ts reads `maintenance === true` from this route; a missing
    // key reads as off, which leaves crawlers indexing the maintenance screen.
    expect((await (await GET()).json()).maintenance).toBe(false);
    maintenance = true;
    expect((await (await GET()).json()).maintenance).toBe(true);
  });

  it("sends the contact form's live message limit", async () => {
    const body = await (await GET()).json();
    expect(body.contactMessageMaxLength).toBe("CONTACT_MESSAGE_MAX_LENGTH");
  });

  it("sends the date the plan changes take effect", async () => {
    const body = await (await GET()).json();
    expect(body.planChangesEffectiveDate).toBe(
      "BILLING_PLAN_CHANGES_EFFECTIVE_DATE",
    );
  });

  it("says whether this server can send mail", async () => {
    // The Security tab hides email codes on a server without mail, and an
    // account with no password is offered a fresh sign-in instead of a code.
    expect((await (await GET()).json()).emailConfigured).toBe(true);
    emailConfigured = false;
    expect((await (await GET()).json()).emailConfigured).toBe(false);
  });

  it("is cacheable for a minute", async () => {
    const res = await GET();
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=60");
  });
});
