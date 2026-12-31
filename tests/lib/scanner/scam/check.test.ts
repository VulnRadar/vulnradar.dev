import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  traceLink: vi.fn(),
  gatherReputation: vi.fn(),
  domainAge: vi.fn(),
  staffDecisionFor: vi.fn(),
}));
vi.mock("@/lib/scanner/scam/trace", () => ({ traceLink: mocks.traceLink }));
vi.mock("@/lib/scanner/scam/domain-age", () => ({
  domainAge: mocks.domainAge,
}));
vi.mock("@/lib/scanner/reputation-lookup", () => ({
  WEB_RISK_METHOD: "Google Web Risk uris.search",
  gatherReputation: mocks.gatherReputation,
}));

vi.mock("@/lib/scanner/scam/reports", () => ({
  staffDecisionFor: mocks.staffDecisionFor,
}));

import { checkLink, scamCheckForScan } from "@/lib/scanner/scam/check";
import type { Vulnerability } from "@/lib/scanner/types";
import { SUSPECT_PAGES } from "@/tests/fixtures/scam/pages";

const HTML = new Headers({ "content-type": "text/html" });
const PLAIN = `<h1>Garden notes</h1><p>What to plant in March, and when to stop digging for the year.</p><a href="/about">About</a>`;
const everywhere = async () => true;

const quad9 = (verdict: "clean" | "flagged") => ({
  findings: [],
  summary: {
    host: "x",
    checkedAt: "",
    flaggedCount: 0,
    reachableCount: 1,
    sources: [{ source: "Quad9", verdict }],
  },
});

function chain(body: string, ...urls: string[]) {
  mocks.traceLink.mockResolvedValue({
    hops: urls.map((u, i) => ({
      url: new URL(u),
      status: i === urls.length - 1 ? 200 : 302,
    })),
    page: { status: 200, headers: HTML, body, cut: false },
    stopped: null,
  });
}

beforeEach(() => {
  mocks.staffDecisionFor.mockReset().mockResolvedValue(null);
  mocks.gatherReputation.mockReset().mockResolvedValue(quad9("clean"));
  mocks.domainAge
    .mockReset()
    .mockResolvedValue({ registeredAt: "2010-01-01T00:00:00Z" });
});

describe("checkLink", () => {
  it("keeps what follows the ? out of the look-ups and the answer", async () => {
    chain(
      PLAIN,
      "https://a.example/go?token=s3cret",
      "https://b.example/in?key=s3cret#s3cret",
    );
    const got = await checkLink(new URL("https://a.example/go"), everywhere);
    expect(mocks.gatherReputation.mock.calls.map(([u]) => u)).toEqual([
      "https://a.example/go",
      "https://b.example/in",
    ]);
    expect(mocks.domainAge).toHaveBeenCalledWith("b.example");
    expect(got.chain).toEqual([
      { address: "https://a.example/go?...", status: 302 },
      { address: "https://b.example/in?...", status: 200 },
    ]);
    expect(JSON.stringify(got)).not.toContain("s3cret");
    expect(got).toMatchObject({ verdict: "no-signs", domain: "b.example" });
  });

  it("does not condemn a shortener for another person's link", async () => {
    chain(PLAIN, "https://bit.ly/abc", "https://garden.example/");
    mocks.gatherReputation.mockImplementation(async (u: string) =>
      quad9(u.includes("bit.ly") ? "flagged" : "clean"),
    );
    const got = await checkLink(new URL("https://bit.ly/abc"), everywhere);
    expect(got.verdict).toBe("no-signs");
    expect(got.reasons.map((r) => r.id)).toContain("listedSharedHost");
  });

  it("names a listed site, wherever in the chain it is", async () => {
    chain(PLAIN, "https://bad.example/", "https://garden.example/");
    mocks.gatherReputation.mockImplementation(async (u: string) =>
      quad9(u.includes("bad.example") ? "flagged" : "clean"),
    );
    const got = await checkLink(new URL("https://bad.example/"), everywhere);
    expect(got.verdict).toBe("known-scam");
  });

  it("looks nothing up about an address it refused to visit", async () => {
    mocks.traceLink.mockResolvedValue({
      hops: [{ url: new URL("http://10.0.0.8/"), status: null }],
      page: null,
      stopped: "refused",
    });
    const got = await checkLink(new URL("http://10.0.0.8/"), everywhere);
    expect(got).toMatchObject({
      verdict: "could-not-check",
      stopped: "refused",
      domain: null,
    });
    expect(mocks.gatherReputation).not.toHaveBeenCalled();
    expect(mocks.domainAge).not.toHaveBeenCalled();
  });

  it("asks what staff decided about every address on the way", async () => {
    chain(PLAIN, "https://bit.ly/abc", "https://sam:pw@garden.example/a?b=1#c");
    mocks.staffDecisionFor.mockResolvedValue({
      verdict: "scam",
      at: "2026-12-01T00:00:00.000Z",
    });
    const got = await checkLink(new URL("https://bit.ly/abc"), everywhere);
    expect(got.verdict).toBe("known-scam");
    // What a report of this result will name.
    expect(got.end).toBe("https://garden.example/a?");
    expect(
      mocks.staffDecisionFor.mock.calls[0]![0].map((u: URL) => u.hostname),
    ).toEqual(["bit.ly", "garden.example"]);
  });

  it("answers without the decision when it cannot be read", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    chain(PLAIN, "https://garden.example/");
    mocks.staffDecisionFor.mockRejectedValue(new Error("no database"));
    const got = await checkLink(new URL("https://garden.example/"), everywhere);
    expect(got.verdict).toBe("no-signs");
    quiet.mockRestore();
  });
});

describe("scamCheckForScan", () => {
  const scan = (over: Partial<Parameters<typeof scamCheckForScan>[0]> = {}) =>
    scamCheckForScan({
      url: "https://shop.example/",
      read: () => ({ page: null, unread: "pageUnreachable" }),
      findings: [],
      threatIntel: undefined,
      age: { notChecked: "ageFailed" },
      ...over,
    });

  it("takes an exact listing from the scan's own finding", async () => {
    const listed = {
      detectionMethod: "Google Web Risk uris.search",
    } as Vulnerability;
    expect((await scan({ findings: [listed] }))?.verdict).toBe("known-scam");
    expect((await scan())?.verdict).toBe("could-not-check");
  });

  it("puts a staff decision about the site on the scan", async () => {
    mocks.staffDecisionFor.mockResolvedValue({
      verdict: "scam",
      at: "2026-12-01T00:00:00.000Z",
    });
    expect((await scan())?.verdict).toBe("known-scam");
    expect(mocks.staffDecisionFor.mock.calls[0]![0][0].href).toBe(
      "https://shop.example/",
    );
  });

  it("is absent, not an error, when reading the page breaks", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const read = () => {
      throw new Error("broken page");
    };
    expect(await scan({ read })).toBeUndefined();
    quiet.mockRestore();
  });

  it("keeps the made-up suspects made up", () => {
    for (const p of SUSPECT_PAGES) {
      expect(new URL(p.url).hostname).toMatch(/\.example$/);
    }
  });
});
