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
    const result = await checkTargetScanLimit("https://a.b.example.com/deep");

    expect(result.rootDomain).toBe("example.com");
    const [config] = mockCheckRateLimit.mock.calls[0];
    expect(config.key).toBe("scantarget:example.com");
    expect(config.key).not.toMatch(/\d+$/); // no user id anywhere in it
  });

  it("gives two different subdomains of one site the same bucket", async () => {
    await checkTargetScanLimit("https://www.example.com/");
    await checkTargetScanLimit("https://staging.example.com/login");

    expect(keys()).toEqual([
      "scantarget:example.com",
      "scantarget:example.com",
    ]);
  });

  it("gives every name that points at one server that server's bucket too", async () => {
    // Anyone can publish an A record for a server they do not own, so N cheap
    // domains aimed at one address were N separate budgets for it.
    aRecords.set("one.example.com", ["93.184.216.34"]);
    aRecords.set("two.example.net", ["93.184.216.34"]);

    await checkTargetScanLimit("https://one.example.com/");
    await checkTargetScanLimit("https://two.example.net/");

    expect(keys()).toEqual([
      "scantarget:example.com",
      "scantarget-ip:93.184.216.34",
      "scantarget:example.net",
      "scantarget-ip:93.184.216.34",
    ]);
  });

  it("refuses a fresh domain once the server it points at has used its budget", async () => {
    aRecords.set("fresh.example.org", ["93.184.216.34", "2001:db8::1"]);
    mockCheckRateLimit.mockImplementation(async ({ key }: { key: string }) =>
      key === "scantarget-ip:93.184.216.34"
        ? { allowed: false, remaining: 0, retryAfterSeconds: 600 }
        : { allowed: true, remaining: 50, retryAfterSeconds: 0 },
    );

    const result = await checkTargetScanLimit("https://fresh.example.org/");

    expect(keys()).toContain("scantarget-ip:2001:db8::1");
    expect(result).toEqual({
      allowed: false,
      retryAfterSeconds: 600,
      rootDomain: "example.org",
    });
  });

  it("counts a raw address in its server bucket without a lookup", async () => {
    await checkTargetScanLimit("http://93.184.216.34/");

    expect(keys()).toContain("scantarget-ip:93.184.216.34");
  });

  it("uses an hourly window sized above the largest legitimate bulk batch", async () => {
    // The Elite tier sells a 100-URL batch and those URLs are commonly 100
    // paths on one domain, so a cap at or under 100 would reject a paid
    // feature.
    await checkTargetScanLimit("https://example.com/");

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

    const result = await checkTargetScanLimit("https://example.com/");

    expect(result.allowed).toBe(false);
    expect(result.retryAfterSeconds).toBe(1234);
  });

  it("fails open on an unparseable URL, leaving that refusal to the SSRF guard", async () => {
    const result = await checkTargetScanLimit("not a url");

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
    const result = await checkDemoTargetScanLimit("https://www.example.com/");

    expect(result.rootDomain).toBe("example.com");
    const [config] = mockCheckRateLimit.mock.calls[0];
    // Never the shared bucket: demo traffic must not spend the allowance of
    // the accounts scanning the same site.
    expect(config.key).toBe("scantarget-demo:example.com");
  });

  it("allows a handful of demo scans of one site an hour, far fewer than the shared bucket", async () => {
    await checkDemoTargetScanLimit("https://example.com/");
    await checkTargetScanLimit("https://example.com/");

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

    const result = await checkDemoTargetScanLimit("https://example.com/");

    expect(result).toEqual({
      allowed: false,
      retryAfterSeconds: 99,
      rootDomain: "example.com",
    });
  });

  it("fails open on an unparseable URL, like the shared bucket", async () => {
    const result = await checkDemoTargetScanLimit("not a url");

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
