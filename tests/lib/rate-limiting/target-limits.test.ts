/**
 * Tests for the per-TARGET scan volume limit.
 *
 * The property that matters is the key: every other limiter in this codebase
 * is keyed on the caller, so nothing bounded how much traffic a set of free
 * accounts could aim at one third-party site. ref: AUDIT-012#abuse-05
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockCheckRateLimit = vi.fn();
vi.mock("@/lib/rate-limiting/rate-limit", () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
}));

// The all-accounts ceiling per address, at its shipped default.
vi.mock("@/lib/config/runtime-config", async () => {
  const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
  return {
    getSetting: async (key: keyof typeof SETTINGS_REGISTRY) =>
      SETTINGS_REGISTRY[key].default,
  };
});

// The names a test points at a server, and the addresses they resolve to.
const aRecords = new Map<string, string[]>();
vi.mock("node:dns/promises", () => ({
  lookup: async (host: string) => {
    const addrs = aRecords.get(host);
    if (!addrs) {
      throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), {
        code: "ENOTFOUND",
      });
    }
    return addrs.map((address) => ({ address, family: 4 }));
  },
}));

/** The bucket keys the limiter was asked about, in call order. */
function keys(): string[] {
  return mockCheckRateLimit.mock.calls.map(([c]) => c.key);
}

const {
  checkTargetScanLimit,
  targetScanLimitMessage,
  checkDemoTargetScanLimit,
  demoTargetScanLimitMessage,
} = await import("@/lib/rate-limiting/target-limits");

beforeEach(() => {
  aRecords.clear();
  mockCheckRateLimit.mockReset();
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 10,
    retryAfterSeconds: 0,
  });
});

describe("checkTargetScanLimit", () => {
  it("keys the bucket on the registrable domain, not the caller and not the hostname", async () => {
    // Per-hostname keying would be defeated by pointing at subdomains, and the
    // victim is the domain, not the label in front of it.
    const result = await checkTargetScanLimit(
      "https://a.b.example.com/deep",
      7,
    );

    expect(result.rootDomain).toBe("example.com");
    const [config] = mockCheckRateLimit.mock.calls[0];
    expect(config.key).toBe("scantarget:example.com");
    expect(config.key).not.toMatch(/\d+$/); // no user id anywhere in it
  });

  it("gives two different subdomains of one site the same bucket", async () => {
    await checkTargetScanLimit("https://www.example.com/", 7);
    await checkTargetScanLimit("https://staging.example.com/login", 7);

    expect(keys()).toEqual([
      "scantarget:example.com",
      "scantarget:example.com",
    ]);
  });

  it("gives every name one caller points at one server that caller's bucket for it too", async () => {
    // Anyone can publish an A record for a server they do not own, so N cheap
    // domains aimed at one address were N separate budgets for it.
    aRecords.set("one.example.com", ["93.184.216.34"]);
    aRecords.set("two.example.net", ["93.184.216.34"]);

    await checkTargetScanLimit("https://one.example.com/", 7);
    await checkTargetScanLimit("https://two.example.net/", 7);

    // The caller's own budget first, then the domain's, then the server's
    // total, each only after the one before allowed the scan.
    expect(keys()).toEqual([
      "scantarget-ip:user:7:93.184.216.34",
      "scantarget:example.com",
      "scantarget-address:93.184.216.34",
      "scantarget-ip:user:7:93.184.216.34",
      "scantarget:example.net",
      "scantarget-address:93.184.216.34",
    ]);
  });

  describe("against a real counter", () => {
    // Counts per key the way the shared limiter does (a refused attempt
    // writes nothing to its own bucket), so these are about who shares a
    // budget, not about which strings the keys happen to be.
    const counts = new Map<string, number>();
    const GLOBAL = "scantarget-address:151.101.65.10";
    beforeEach(() => {
      counts.clear();
      mockCheckRateLimit.mockImplementation(
        async ({ key, maxAttempts }: { key: string; maxAttempts: number }) => {
          const n = counts.get(key) ?? 0;
          if (n >= maxAttempts) {
            return { allowed: false, remaining: 0, retryAfterSeconds: 600 };
          }
          counts.set(key, n + 1);
          return {
            allowed: true,
            remaining: maxAttempts - n - 1,
            retryAfterSeconds: 0,
          };
        },
      );
      // Two unrelated sites behind one CDN address.
      aRecords.set("shop.example.com", ["151.101.65.10"]);
      aRecords.set("blog.example.net", ["151.101.65.10"]);
    });

    async function spendBudget(url: string, userId: number) {
      for (let i = 0; i < 120; i++) await checkTargetScanLimit(url, userId);
    }

    it("shares the address budget across one account's domains on that address", async () => {
      await spendBudget("https://shop.example.com/", 7);

      const second = await checkTargetScanLimit("https://blog.example.net/", 7);

      expect(second.allowed).toBe(false);
    });

    it("does not share it between two accounts scanning different domains on that address", async () => {
      await spendBudget("https://shop.example.com/", 7);

      const other = await checkTargetScanLimit("https://blog.example.net/", 8);

      expect(other.allowed).toBe(true);
    });

    /** A site of its own on the shared address, so its domain budget is fresh. */
    function site(n: number): string {
      aRecords.set(`www.site${n}.com`, ["151.101.65.10"]);
      return `https://www.site${n}.com/`;
    }

    it("refuses everyone once many accounts together reach the address's total", async () => {
      // 25 accounts, each within its own 120 for the address and each on a
      // domain of its own, add up to the 2,000 an hour the server gets.
      for (let account = 1; account <= 25; account++) {
        for (let i = 0; i < 80; i++) {
          const r = await checkTargetScanLimit(site(account), account);
          expect(r.allowed).toBe(true);
        }
      }

      const fresh = await checkTargetScanLimit(site(26), 26);

      expect(fresh.allowed).toBe(false);
      expect(keys()).toContain("scantarget-address:151.101.65.10");
    });

    it("does not reach the total at ordinary multi-account volume", async () => {
      // 10 accounts scanning 100 different-site pages each behind one CDN
      // address: 1,000 scans, half the ceiling.
      for (let account = 1; account <= 10; account++) {
        for (let i = 0; i < 100; i++) {
          const r = await checkTargetScanLimit(site(account), account);
          expect(r.allowed).toBe(true);
        }
      }
    });

    it("charges the server's total once for an allowed scan", async () => {
      await checkTargetScanLimit(site(1), 7);

      expect(counts.get(GLOBAL)).toBe(1);
    });

    it("does not let a caller refused by its own budget spend the server's total", async () => {
      // Otherwise spamming refused requests at a CDN address would use up
      // its total and lock every other account out of every site behind it.
      for (let i = 0; i < 120; i++) await checkTargetScanLimit(site(i % 2), 7);
      expect(counts.get(GLOBAL)).toBe(120);

      for (let i = 0; i < 500; i++) {
        const r = await checkTargetScanLimit(site(100 + i), 7);
        expect(r.allowed).toBe(false);
      }

      expect(counts.get(GLOBAL)).toBe(120);
      // Nor the domain budgets of the sites it kept asking for.
      expect(counts.get("scantarget:site100.com")).toBeUndefined();
    });

    it("does not spend the server's total on a scan its domain budget refused", async () => {
      // Two accounts share one site's domain budget; once it is spent, the
      // next account's attempt stops there.
      for (let i = 0; i < 120; i++) {
        await checkTargetScanLimit(site(1), i < 60 ? 7 : 8);
      }
      const before = counts.get(GLOBAL);

      const refused = await checkTargetScanLimit(site(1), 9);

      expect(refused.allowed).toBe(false);
      expect(counts.get(GLOBAL)).toBe(before);
    });

    it("stops one account at its own 120 long before the total", async () => {
      // Spread over two domains, so neither domain budget is the reason.
      for (let i = 0; i < 60; i++) {
        expect((await checkTargetScanLimit(site(1), 7)).allowed).toBe(true);
        expect((await checkTargetScanLimit(site(2), 7)).allowed).toBe(true);
      }

      expect((await checkTargetScanLimit(site(3), 7)).allowed).toBe(false);
      expect((await checkTargetScanLimit(site(3), 8)).allowed).toBe(true);
    });
  });

  it("refuses a fresh domain once the caller has used its budget for the server", async () => {
    aRecords.set("fresh.example.org", ["93.184.216.34", "2001:db8::1"]);
    mockCheckRateLimit.mockImplementation(async ({ key }: { key: string }) =>
      key === "scantarget-ip:user:7:93.184.216.34"
        ? { allowed: false, remaining: 0, retryAfterSeconds: 600 }
        : { allowed: true, remaining: 50, retryAfterSeconds: 0 },
    );

    const result = await checkTargetScanLimit("https://fresh.example.org/", 7);

    expect(keys()).toContain("scantarget-ip:user:7:2001:db8::1");
    expect(result).toEqual({
      allowed: false,
      retryAfterSeconds: 600,
      rootDomain: "example.org",
    });
  });

  it("counts a raw address in the caller's bucket for it without a lookup", async () => {
    await checkTargetScanLimit("http://93.184.216.34/", 7);

    expect(keys()).toContain("scantarget-ip:user:7:93.184.216.34");
  });

  it("uses an hourly window sized above the largest legitimate bulk batch", async () => {
    // The Elite tier sells a 100-URL batch and those URLs are commonly 100
    // paths on one domain, so a cap at or under 100 would reject a paid
    // feature.
    await checkTargetScanLimit("https://example.com/", 7);

    const [config] = mockCheckRateLimit.mock.calls[0];
    expect(config.windowSeconds).toBe(3600);
    expect(config.maxAttempts).toBeGreaterThan(100);
  });

  it("reports the refusal and its retry-after when the bucket is spent", async () => {
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 1234,
    });

    const result = await checkTargetScanLimit("https://example.com/", 7);

    expect(result.allowed).toBe(false);
    expect(result.retryAfterSeconds).toBe(1234);
  });

  it("fails open on an unparseable URL, leaving that refusal to the SSRF guard", async () => {
    const result = await checkTargetScanLimit("not a url", 7);

    expect(result.allowed).toBe(true);
    expect(mockCheckRateLimit).not.toHaveBeenCalled();
  });
});

describe("targetScanLimitMessage", () => {
  it("names the domain and points at domain verification as the way out", () => {
    const message = targetScanLimitMessage("example.com");
    expect(message).toContain("example.com");
    expect(message).toMatch(/verify ownership/i);
  });
});

describe("checkDemoTargetScanLimit", () => {
  it("counts anonymous demo scans in their own bucket on the registrable domain", async () => {
    const result = await checkDemoTargetScanLimit(
      "https://www.example.com/",
      "203.0.113.9",
    );

    expect(result.rootDomain).toBe("example.com");
    const [config] = mockCheckRateLimit.mock.calls[0];
    // Never the shared bucket: demo traffic must not spend the allowance of
    // the accounts scanning the same site.
    expect(config.key).toBe("scantarget-demo:example.com");
  });

  it("keys the demo's address budget on the visitor, as the demo limiter does", async () => {
    aRecords.set("www.example.com", ["93.184.216.34"]);

    await checkDemoTargetScanLimit("https://www.example.com/", "203.0.113.9");

    expect(keys()).toContain("scantarget-demo-ip:ip:203.0.113.9:93.184.216.34");
  });

  it("allows a handful of demo scans of one site an hour, far fewer than the shared bucket", async () => {
    await checkDemoTargetScanLimit("https://example.com/", "203.0.113.9");
    await checkTargetScanLimit("https://example.com/", 7);

    const [demo, shared] = mockCheckRateLimit.mock.calls.map(([c]) => c);
    expect(demo.windowSeconds).toBe(3600);
    expect(demo.maxAttempts).toBeGreaterThanOrEqual(10);
    expect(demo.maxAttempts).toBeLessThanOrEqual(20);
    expect(demo.maxAttempts).toBeLessThan(shared.maxAttempts);
  });

  it("reports the refusal and its retry-after when the bucket is spent", async () => {
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 99,
    });

    const result = await checkDemoTargetScanLimit(
      "https://example.com/",
      "203.0.113.9",
    );

    expect(result).toEqual({
      allowed: false,
      retryAfterSeconds: 99,
      rootDomain: "example.com",
    });
  });

  it("fails open on an unparseable URL, like the shared bucket", async () => {
    const result = await checkDemoTargetScanLimit("not a url", "203.0.113.9");

    expect(result.allowed).toBe(true);
    expect(mockCheckRateLimit).not.toHaveBeenCalled();
  });

  it("names the domain and offers an account, since there is no domain to verify without one", () => {
    const message = demoTargetScanLimitMessage("example.com");
    expect(message).toContain("example.com");
    expect(message).toMatch(/free account/);
    expect(message).not.toMatch(/[–—]/);
  });
});
