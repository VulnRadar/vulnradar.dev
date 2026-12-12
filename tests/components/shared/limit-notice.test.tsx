/**
 * LimitNotice is one component for six refusals. What matters: each error the
 * API sends today lands on the right kind, says what stopped it and when it
 * clears, and never offers a plan to someone whose limit a plan cannot move.
 */
import { describe, expect, it, vi } from "vitest";
import { markupIn, translatorFor } from "./_intl";
import { readFileSync } from "node:fs";
import path from "node:path";
import { APP_NAME } from "@/lib/config/client-constants";

vi.mock("@/lib/config/client-constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config/client-constants")>()),
  BILLING_ENABLED: true,
}));

import {
  LimitNotice,
  classifyLimit,
  formatWait,
  waitSeconds,
  type LimitError,
} from "@/components/shared/limit-notice";

const html = (error: LimitError, props = {}) =>
  markupIn(<LimitNotice error={error} {...props} />);

describe("classifyLimit", () => {
  it.each<[LimitError, ReturnType<typeof classifyLimit>]>([
    [{ code: "DAILY_LIMIT" }, "quota"],
    [{ code: "API_QUOTA_EXCEEDED" }, "quota"],
    [{ code: "CONCURRENT_SCAN_LIMIT" }, "concurrent"],
    [{ code: "RATE_LIMITED" }, "too_fast"],
    [{ code: "TARGET_RATE_LIMIT" }, "too_fast"],
    [{ code: "BULK_RATE_LIMIT" }, "too_fast"],
    [{ code: "UPGRADE_REQUIRED" }, "plan"],
    [{ code: "CRAWL_PAGE_LIMIT" }, "plan"],
    [{ code: "BLOCKED" }, "off_limits"],
    [{ code: "SCOPE_MISSING" }, "permission"],
    [{ code: "FORBIDDEN" }, "permission"],
    [{ status: 429 }, "too_fast"],
    [{ status: 402 }, "plan"],
    [{ status: 403 }, "permission"],
    [{ status: 500, code: "INTERNAL_ERROR" }, null],
  ])("%j is %s", (error, kind) => {
    expect(classifyLimit(error)).toBe(kind);
  });

  it("lets the code win over the status", () => {
    expect(classifyLimit({ code: "BLOCKED", status: 429 })).toBe("off_limits");
  });
});

describe("waits", () => {
  it("prefers the Retry-After seconds, then the reset time", () => {
    const now = Date.parse("2026-12-10T10:00:00Z");
    expect(waitSeconds({ retryAfter: 45 }, now)).toBe(45);
    expect(
      waitSeconds({ resets_at: "2026-12-10T12:12:00Z", retryAfter: 0 }, now),
    ).toBe(2 * 3600 + 12 * 60);
    expect(waitSeconds({ resets_at: "2026-12-10T09:00:00Z" }, now)).toBeNull();
    expect(waitSeconds({}, now)).toBeNull();
  });

  it("says how long is left, never a clock time", () => {
    const t = translatorFor("common");
    expect(formatWait(t, 45)).toBe("45 seconds");
    expect(formatWait(t, 1)).toBe("1 second");
    expect(formatWait(t, 42 * 60)).toBe("42 minutes");
    expect(formatWait(t, 6 * 3600)).toBe("6 hours");
    expect(formatWait(t, 2 * 3600 + 12 * 60)).toBe("2 hours 12 minutes");
    expect(formatWait(t, 3600)).toBe("1 hour");
  });

  it("says it in the reader's language", () => {
    expect(formatWait(translatorFor("common", "de"), 2 * 3600 + 12 * 60)).toBe(
      "2 Stunden 12 Minuten",
    );
    expect(formatWait(translatorFor("common", "ja"), 45)).toBe("45 秒");
    expect(formatWait(translatorFor("common", "fr"), 42 * 60)).toBe(
      "42 minutes",
    );
  });
});

describe("LimitNotice", () => {
  it("quota: the count, when it resets, the exact time in a tooltip, and See plans", () => {
    const out = html({
      code: "DAILY_LIMIT",
      used: 50,
      limit: 50,
      resets_at: new Date(Date.now() + 2 * 3600 * 1000 + 30_000).toISOString(),
    });
    expect(out).toContain("You have used up today&#x27;s allowance.");
    expect(out).toContain("50 of 50 used.");
    expect(out).toContain("It resets in");
    expect(out).toMatch(/title="[A-Z][a-z]{2} \d{1,2}, \d{4}/);
    expect(out).toContain("2 hours");
    expect(out).toContain('href="/pricing"');
    expect(out).toContain("data-primary-action");
    expect(out).not.toContain("UTC");
  });

  it("too fast: the wait and the promise that nothing ran, with no plan offered", () => {
    const out = html({ code: "RATE_LIMITED", retryAfter: 45 });
    expect(out).toContain("Too many attempts.");
    expect(out).toContain("Wait 45 seconds and try again. Nothing ran.");
    expect(out).not.toContain("/pricing");
  });

  it("concurrent: names the cap and says it ends when one finishes", () => {
    const out = html({
      code: "CONCURRENT_SCAN_LIMIT",
      limit: 2,
      retryAfter: 10,
    });
    expect(out).toContain("You already have scans running.");
    expect(out).toContain("2 of 2 on your plan.");
    expect(out).toContain(
      "Try again in 10 seconds, or when one of them finishes.",
    );
    expect(out).not.toContain("/pricing");
  });

  it("permission denied: names who can grant it", () => {
    const out = html(
      { code: "FORBIDDEN", error: "Team viewers cannot start scans." },
      { grantedBy: ["Priya Nair", "Jordan Okafor"] },
    );
    expect(out).toContain("You do not have access to this.");
    expect(out).toContain("Team viewers cannot start scans.");
    expect(out).toContain(
      "Priya Nair and Jordan Okafor can change your access.",
    );
  });

  it("plan limit: the number, what is kept and the way past it", () => {
    const out = html(
      {
        code: "UPGRADE_REQUIRED",
        used: 4,
        limit: 4,
        error: "Free accounts get 4 schedules.",
      },
      { subject: "schedules" },
    );
    expect(out).toContain("4 of 4 schedules in use");
    expect(out).toContain("Free accounts get 4 schedules.");
    expect(out).toContain("Everything you already have stays as it is.");
    expect(out).toContain("Compare plans");
  });

  it("off limits: the server's own reason, in the error tone", () => {
    const out = html({
      code: "BLOCKED",
      error: "10.0.0.12 is a private address.",
    });
    expect(out).toContain("That target is off limits.");
    expect(out).toContain("10.0.0.12 is a private address.");
    expect(out).toContain('role="alert"');
  });

  it("off limits: names the kind of rule from details.reasonCode", () => {
    const out = html({
      code: "BLOCKED",
      error: "This target cannot be scanned.",
      details: { reasonCode: "BLOCKED_BY_OWNER" },
    });
    expect(out).toContain("That target is off limits.");
    expect(out).toContain("Only the owner can lift that.");
  });

  it("off limits: words RULES_UNAVAILABLE as a wait and retry, not a permanent block", () => {
    const out = html({
      code: "BLOCKED",
      error: "This target cannot be scanned.",
      details: { reasonCode: "RULES_UNAVAILABLE" },
    });
    expect(out).not.toContain("off limits");
    expect(out).toContain("Scanning is paused for a moment.");
    expect(out).toContain("Try again in a minute.");
  });

  it("off limits: falls back to the app's own name, never a typed one", () => {
    const out = html({ code: "BLOCKED" });
    expect(out).toContain(`${APP_NAME} will not scan that address.`);
    expect(
      readFileSync(
        path.resolve(__dirname, "../../../components/shared/limit-notice.tsx"),
        "utf8",
      ),
    ).not.toContain('"VulnRadar');
  });

  it("renders nothing for an error that is not a limit", () => {
    expect(html({ code: "INTERNAL_ERROR", status: 500 })).toBe("");
  });

  it("passes the caller's own actions through", () => {
    const out = html(
      { code: "DAILY_LIMIT" },
      { actions: <button type="button">Schedule it for later</button> },
    );
    expect(out).toContain("Schedule it for later");
  });
});
