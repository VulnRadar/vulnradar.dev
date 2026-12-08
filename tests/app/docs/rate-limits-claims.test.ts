/**
 * What /docs/rate-limits tells a client has to match what the limiters do.
 * The numbers are read from the tables the limiters read; the sample bodies
 * are compared with the responses the server builds; the sentences that
 * describe behaviour are held against the source that decides it.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/lib/database/db", () => ({
  default: { query: vi.fn(), connect: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/docs/rate-limits",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: unknown }) =>
    createElement("a", { href }, children as never),
}));

import { RATE_LIMIT_DEFAULTS } from "@/lib/config/constants";
import {
  CONFIG_DEMO_SCAN_LIMIT,
  CONFIG_DEMO_WINDOW_HOURS,
} from "@/lib/config/config-values";
import { ERROR_CODES } from "@/lib/api/error-codes";
import { apiPath } from "@/lib/api/api-path";
import { PLANS } from "@/lib/billing/catalog";
import {
  burstLimitedResponse,
  concurrentScanLimitResponse,
  rateLimitedResponse,
} from "@/lib/api/rate-limit-response";
import { DAILY_LIMIT_MESSAGE } from "@/lib/scanner/failure-messages";
import { targetScanLimitMessage } from "@/lib/rate-limiting/target-limits";
import {
  BUDGET_ROWS,
  NAMED_LIMIT_ROWS,
  SAMPLES_429,
  TARGET_LIMIT,
  backoffPython,
  backoffTypeScript,
  limitNumbers,
  renderSample,
} from "@/app/docs/rate-limits/limits-data";
import RateLimitsPage from "@/app/docs/rate-limits/page";

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const html = renderToStaticMarkup(createElement(RateLimitsPage));
const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const sample = (id: string) => SAMPLES_429.find((s) => s.id === id)!;

describe("named limits", () => {
  it("lists every named limit the code defines", () => {
    const listed = new Set(NAMED_LIMIT_ROWS.map((row) => row.limit));
    const missing = Object.keys(RATE_LIMIT_DEFAULTS).filter(
      (name) => !listed.has(name as keyof typeof RATE_LIMIT_DEFAULTS),
    );
    expect(missing).toEqual([]);
  });

  it("prints the shipped default of each, in minutes", () => {
    expect(limitNumbers("login")).toEqual({ attempts: 5, minutes: 15 });
    for (const row of NAMED_LIMIT_ROWS) {
      const { maxAttempts, windowSeconds } = RATE_LIMIT_DEFAULTS[row.limit];
      expect(limitNumbers(row.limit)).toEqual({
        attempts: maxAttempts,
        minutes: windowSeconds / 60,
      });
    }
  });

  it("names the support, contact and key-creation limits that were missing", () => {
    const by = (name: string) =>
      NAMED_LIMIT_ROWS.filter((r) => r.limit === name).map((r) => r.action);
    expect(limitNumbers("supportTicketCreate")).toEqual({
      attempts: 5,
      minutes: 60,
    });
    expect(limitNumbers("supportTicketStatus")).toEqual({
      attempts: 20,
      minutes: 60,
    });
    expect(limitNumbers("contactForm")).toEqual({ attempts: 5, minutes: 60 });
    expect(by("login").join(" ")).toContain("create an API key");
  });

  it("describes a fixed window with the double-allowance boundary", () => {
    expect(read("lib/rate-limiting/rate-limit.ts")).toContain(
      "Math.floor(now.getTime() / windowMs) * windowMs",
    );
    expect(text).toContain("fixed window");
    expect(text).toContain("Read every number as up to double");
    expect(text).not.toContain("Sliding window");
  });

  it("names actions or public calls, not internal route paths", () => {
    for (const row of NAMED_LIMIT_ROWS) {
      expect(row.action, row.action).not.toMatch(
        /\/api\/v3\/(auth\/(?!me\b)|account|admin|billing|teams|domains|keys|support-tickets|browser)/,
      );
    }
    expect(text).toContain("not because they are a supported API");
  });
});

describe("the per-target limit", () => {
  const source = read("lib/rate-limiting/target-limits.ts");

  it("matches the constant the limiter uses", () => {
    expect(source).toContain(
      `const TARGET_SCANS_PER_HOUR = ${TARGET_LIMIT.attempts};`,
    );
    expect(source).toContain(
      `const TARGET_WINDOW_SECONDS = ${TARGET_LIMIT.minutes} * 60;`,
    );
  });

  it("is keyed on a domain worked out without the Public Suffix List", () => {
    expect(source).toContain("extractRootDomain");
    expect(read("lib/scanner/root-domain.ts")).toContain(
      "Real registrable-domain\n * detection needs the full Public Suffix List",
    );
    expect(text).toContain("not the full Public Suffix List");
    expect(text).toContain("120 scans per 60 minutes");
  });
});

describe("daily counters", () => {
  it("scans reset at 00:00 UTC and the page says so", () => {
    expect(read("lib/rate-limiting/daily-limits.ts")).toContain(
      "tomorrow.setUTCHours(0, 0, 0, 0)",
    );
    expect(text).toContain("00:00 UTC");
  });

  it("the key budget is a rolling 24 hours", () => {
    expect(read("lib/api/api-keys.ts")).toContain("INTERVAL '24 hours'");
    expect(text).toContain("rolling 24 hours");
  });

  it("polling scan status spends neither counter", () => {
    const status = read("app/api/v4/scan/status/[id]/route.ts");
    expect(status).not.toMatch(/checkRateLimit\(/);
    expect(status).not.toMatch(/recordUsage\(/);
    const row = BUDGET_ROWS.find((r) => r.call.includes("scan/status"));
    expect(row).toMatchObject({ scans: "0", requests: "0" });
    expect(text).toContain("cost nothing from either counter");
  });

  it("every call the table says spends a key request does take the key's budget", () => {
    const spends = [
      "app/api/v4/scan/route.ts",
      "app/api/v4/scan/crawl/route.ts",
      "app/api/v4/scan/authenticated/route.ts",
      "app/api/v4/scan/bulk/route.ts",
      "lib/history/caller.ts",
    ];
    for (const file of spends) {
      expect(read(file), file).toMatch(
        /checkRateLimit\(|checkApiKeyRateLimit\(|peekApiKeyRateLimit\(/,
      );
    }
    for (const file of [
      "app/api/v4/scan/verify/route.ts",
      "app/api/v4/scan/discover/route.ts",
      "app/api/v4/scan/reputation/route.ts",
      "app/api/v4/history/[id]/summary/route.ts",
    ]) {
      expect(read(file), file).not.toMatch(/from "@\/lib\/api\/api-keys"/);
    }
  });

  it("prints every plan's numbers from the catalog", () => {
    for (const plan of PLANS) {
      const scans = plan.limits.dailyScans.toLocaleString();
      expect(html).toContain(scans);
      expect(text).toContain(plan.name.replace(" Supporter", ""));
    }
    expect(text).toContain("Unlimited");
  });

  it("imports the catalog, not the billing shim", () => {
    const page = read("app/docs/rate-limits/page.tsx");
    expect(page).toContain('from "@/lib/billing/catalog"');
    expect(page).not.toContain("@/lib/billing/plans");
  });
});

describe("concurrency", () => {
  it("states the plan caps and the fixed ten second wait", () => {
    for (const plan of PLANS) {
      expect(text).toContain(plan.limits.concurrentScans.toString());
    }
    expect(ERROR_CODES.CONCURRENT_SCAN_LIMIT.retryAfter).toBe(10);
    expect(text).toContain("Retry-After: 10");
  });
});

describe("429 samples are what the server sends", () => {
  const headerNames = (res: Response) =>
    [...res.headers.keys()].filter((h) => h !== "content-type").sort();
  const lower = (headers: Record<string, string>) =>
    Object.keys(headers)
      .map((h) => h.toLowerCase())
      .sort();
  const state = {
    limit: 25,
    used: 25,
    remaining: 0,
    resetsAt: "2026-12-07T00:00:00.000Z",
  };

  it("daily limit", async () => {
    const res = rateLimitedResponse(state, DAILY_LIMIT_MESSAGE, {
      code: "DAILY_LIMIT",
    });
    const real = await res.json();
    const doc = sample("daily-limit");
    expect(Object.keys(doc.body)).toEqual(Object.keys(real));
    expect(doc.body.error).toBe(real.error);
    expect(doc.body.code).toBe(real.code);
    expect(lower(doc.headers)).toEqual(headerNames(res));
    expect(res.status).toBe(429);
  });

  it("key request budget", async () => {
    const res = rateLimitedResponse({ ...state, limit: 100, used: 100 });
    const real = await res.json();
    const doc = sample("api-quota");
    expect(Object.keys(doc.body)).toEqual(Object.keys(real));
    expect(doc.body.error).toBe(
      real.error.replace(/Resets at .*/, `Resets at ${state.resetsAt}`),
    );
    expect(doc.body.code).toBe(real.code);
    expect(lower(doc.headers)).toEqual(headerNames(res));
  });

  it("burst limit", async () => {
    const res = burstLimitedResponse(
      { retryAfterSeconds: 1840 },
      "Scan rate limit reached. Please wait before scanning again.",
    );
    const real = await res.json();
    const doc = sample("burst");
    expect(doc.body).toEqual(real);
    expect(doc.headers).toEqual({
      "Retry-After": res.headers.get("Retry-After"),
    });
    expect(read("app/api/v4/scan/route.ts")).toContain(real.error);
  });

  it("bulk limit", async () => {
    const res = burstLimitedResponse(
      { retryAfterSeconds: 1840 },
      "Bulk scan rate limit reached. Try again in 31 minute(s).",
      { statusCode: "BULK_RATE_LIMIT", code: "BULK_RATE_LIMIT" },
    );
    expect(sample("bulk").body).toEqual(await res.json());
    expect(read("app/api/v4/scan/bulk/route.ts")).toContain(
      "Bulk scan rate limit reached. Try again in ${Math.ceil(burst.retryAfterSeconds / 60)} minute(s).",
    );
  });

  it("concurrent scans", async () => {
    const doc = sample("concurrent");
    const res = concurrentScanLimitResponse(doc.body.error as string);
    expect(doc.body).toEqual(await res.json());
    expect(doc.headers).toEqual({
      "Retry-After": res.headers.get("Retry-After"),
    });
    expect(read("lib/rate-limiting/concurrent-scans.ts")).toContain(
      "scan(s) running. Wait for one to finish, or upgrade for more concurrent scans.",
    );
  });

  it("per-target limit", () => {
    expect(sample("target").body.error).toBe(
      targetScanLimitMessage("example.com"),
    );
    expect(sample("target").body.statusCode).toBe("TARGET_RATE_LIMIT");
  });

  it("every sample code is in the error registry", () => {
    for (const s of SAMPLES_429) {
      const code = (s.body.code ?? s.body.statusCode) as string;
      expect(code in ERROR_CODES, code).toBe(true);
    }
  });

  it("renders status line, headers and body", () => {
    const out = renderSample(sample("concurrent"));
    expect(out.startsWith("HTTP/1.1 429 Too Many Requests\n")).toBe(true);
    expect(out).toContain("Retry-After: 10");
    expect(out).toContain('"code": "CONCURRENT_SCAN_LIMIT"');
  });
});

describe("the backoff samples honour Retry-After", () => {
  for (const [name, code] of [
    ["TypeScript", backoffTypeScript("https://x.test")],
    ["Python", backoffPython("https://x.test")],
  ] as const) {
    it(`${name} waits at least as long as the header says`, () => {
      expect(code).toContain("Retry-After");
      expect(code).toContain(`https://x.test${apiPath("/scan")}`);
      // The old sample took the smaller of the header and a 1s, 2s, 4s ladder,
      // which waited less than the server asked.
      expect(code).not.toMatch(/Math\.min\(|min\(retry_after/);
      expect(code).toMatch(/Math\.random\(\)|random\.random\(\)/);
      expect(code).toMatch(/MAX_WAIT_SECONDS/);
    });
  }
});

describe("best practices", () => {
  it("quotes the demo limit from the config", () => {
    expect(text).toContain(
      `${CONFIG_DEMO_SCAN_LIMIT} scans per ${CONFIG_DEMO_WINDOW_HOURS} hours`,
    );
  });

  it("quotes each plan's key allowance from the catalog", () => {
    for (const plan of PLANS) {
      const keys =
        plan.limits.apiKeys === -1 ? "unlimited" : String(plan.limits.apiKeys);
      expect(text).toContain(`${plan.name.replace(" Supporter", "")} ${keys}`);
    }
  });
});
