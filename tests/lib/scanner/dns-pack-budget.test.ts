import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The packs' DNS checks run last in the DNS branch, which has a ceiling of its
 * own. They get what is left of it, so a slow resolver costs the packs'
 * findings and not the 28 sub-checks' findings the branch already holds.
 */

const hoisted = vi.hoisted(() => ({
  branchMs: 12_000,
  runDnsPacks: vi.fn(async () => []),
}));

vi.mock("dns/promises", () => ({
  resolveTxt: vi.fn().mockRejectedValue(new Error("ENOTFOUND")),
  resolveCaa: vi.fn().mockRejectedValue(new Error("ENOTFOUND")),
  resolveMx: vi.fn().mockRejectedValue(new Error("ENOTFOUND")),
  resolveSoa: vi.fn().mockRejectedValue(new Error("ENOTFOUND")),
  resolveCname: vi.fn().mockRejectedValue(new Error("ENOTFOUND")),
  resolve4: vi.fn().mockRejectedValue(new Error("ENOTFOUND")),
  resolve6: vi.fn().mockRejectedValue(new Error("ENOTFOUND")),
  resolveNs: vi.fn().mockRejectedValue(new Error("ENOTFOUND")),
  lookup: vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]),
}));
vi.mock("tls", () => ({ default: { connect: vi.fn() }, connect: vi.fn() }));
vi.mock("http", () => ({
  default: { request: vi.fn() },
  request: vi.fn(),
}));
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: vi.fn(async () => hoisted.branchMs),
}));
vi.mock("@/lib/scanner/dns-records", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scanner/dns-records")>()),
  recordDnsRecords: vi.fn(),
  resolveDnsRecords: vi.fn(async (hostname: string) => ({
    hostname,
    resolvedAt: "2026-12-19T00:00:00.000Z",
    a: ["93.184.216.34"],
    aaaa: [],
    cname: [],
    mx: [],
    ns: [],
    txt: [],
    caa: [],
    soa: null,
  })),
}));
vi.mock("@/lib/scanner/probe-runner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scanner/probe-runner")>()),
  runDnsPacks: hoisted.runDnsPacks,
}));

const { checkDNSSecurity, dnsPackBudgetMs } =
  await import("@/lib/scanner/async-checks");

beforeEach(() => {
  hoisted.runDnsPacks.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status: 200 })),
  );
});

describe("dnsPackBudgetMs", () => {
  it("is the packs' own ceiling while the branch has room", () => {
    expect(dnsPackBudgetMs(12_000, 1000)).toBe(4000);
  });

  it("is what is left of the branch, less a margin, when that is smaller", () => {
    expect(dnsPackBudgetMs(12_000, 9000)).toBe(2500);
  });

  it("is zero or less when the branch is spent", () => {
    expect(dnsPackBudgetMs(12_000, 11_800)).toBeLessThanOrEqual(0);
  });
});

describe("checkDNSSecurity runs the packs' DNS checks inside the branch's time", () => {
  it("runs them when the branch has time left", async () => {
    hoisted.branchMs = 12_000;
    await checkDNSSecurity("example.com", "https://example.com");
    expect(hoisted.runDnsPacks).toHaveBeenCalledTimes(1);
  });

  it("does not start them when the branch has none left", async () => {
    hoisted.branchMs = 1;
    await checkDNSSecurity("example.com", "https://example.com");
    expect(hoisted.runDnsPacks).not.toHaveBeenCalled();
  });

  it("reports the packs it dropped, so the scan does not read as complete", async () => {
    const run = (onDropped: () => void) =>
      checkDNSSecurity(
        "example.com",
        "https://example.com",
        undefined,
        undefined,
        onDropped,
      );
    const kept = vi.fn();
    hoisted.branchMs = 12_000;
    await run(kept);
    expect(kept).not.toHaveBeenCalled();

    const dropped = vi.fn();
    hoisted.branchMs = 1;
    await run(dropped);
    expect(dropped).toHaveBeenCalledTimes(1);
  });
});
