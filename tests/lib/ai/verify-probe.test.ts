/**
 * The verification probe (lib/ai/verify-probe.ts): what it sends, how it
 * classifies what comes back, and what the pass hands each finding. safeFetch
 * and DNS are mocked; the classification runs for real, because it is the
 * scan's own (lib/scanner/response-classifier.ts).
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Vulnerability } from "@/lib/scanner/types";

const mockSafeFetch = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", () => ({
  safeFetch: (...args: unknown[]) => mockSafeFetch(...args),
}));

const dnsAnswers = vi.hoisted(() => ({
  txt: vi.fn(),
  mx: vi.fn(),
  ns: vi.fn(),
  cname: vi.fn(),
}));
vi.mock("node:dns/promises", () => ({
  resolveTxt: (...a: unknown[]) => dnsAnswers.txt(...a),
  resolveMx: (...a: unknown[]) => dnsAnswers.mx(...a),
  resolveNs: (...a: unknown[]) => dnsAnswers.ns(...a),
  resolveCname: (...a: unknown[]) => dnsAnswers.cname(...a),
}));

const {
  probeTarget,
  isUsableProbe,
  scannerSawFromRow,
  probeUrlFor,
  buildDnsContext,
  buildPassContext,
  MAX_PROBED_PAGES,
} = await import("@/lib/ai/verify-probe");
const { SCANNER_UA } = await import("@/lib/scanner/user-agent");

function reply(
  status: number,
  body: string,
  headers: Record<string, string> = {},
  url = "https://example.com/",
) {
  return {
    status,
    url,
    headers: new Headers(headers),
    body: new Response(body).body,
  };
}

function finding(id: string, extra: Partial<Vulnerability> = {}) {
  return {
    id,
    title: id,
    severity: "medium",
    category: "headers",
    description: "",
    evidence: "e",
    riskImpact: "",
    explanation: "",
    fixSteps: [],
    codeExamples: [],
    ...extra,
  } as unknown as Vulnerability;
}

function noRecord() {
  return Object.assign(new Error("no data"), { code: "ENODATA" });
}

beforeEach(() => {
  mockSafeFetch.mockReset();
  for (const fn of Object.values(dnsAnswers)) {
    fn.mockReset();
    fn.mockRejectedValue(noRecord());
  }
});

describe("probeTarget: the request", () => {
  it("sends the page fetch's own User-Agent, so the probe sees the page the scan graded", async () => {
    mockSafeFetch.mockResolvedValue(reply(200, "<html></html>"));
    await probeTarget("example.com", 5000, 4096);
    const [url, init] = mockSafeFetch.mock.calls[0];
    expect(url).toBe("https://example.com");
    expect((init as RequestInit).headers).toMatchObject({
      "User-Agent": SCANNER_UA,
    });
    expect(SCANNER_UA).toContain("VulnRadar/1.0");
  });
});

describe("probeTarget: classifying the answer", () => {
  it("passes a 200 page through as ok, headers and body intact", async () => {
    mockSafeFetch.mockResolvedValue(
      reply(200, "<html>hello</html>", { server: "nginx" }),
    );
    const probe = await probeTarget("https://example.com", 5000, 4096);
    expect(probe).toMatchObject({
      status_code: 200,
      probe_status: "ok",
      response_headers: { server: "nginx" },
      body_snippet: "<html>hello</html>",
    });
    expect(probe.error).toBeUndefined();
    expect(isUsableProbe(probe)).toBe(true);
  });

  it("treats a 403 as blocked: the error shape, no headers, no body", async () => {
    mockSafeFetch.mockResolvedValue(
      reply(403, "<html>403 Forbidden</html>", {
        "x-frame-options": "SAMEORIGIN",
        "x-content-type-options": "nosniff",
      }),
    );
    const probe = await probeTarget("https://example.com", 5000, 4096);
    expect(probe.probe_status).toBe("blocked");
    expect(probe.status_code).toBe(0);
    expect(probe.response_headers).toEqual({});
    expect(probe.body_snippet).toBe("");
    expect(probe.error).toContain("HTTP 403");
    expect(isUsableProbe(probe)).toBe(false);
  });

  it("treats a Cloudflare challenge as challenge, and does not pass on the challenge's own headers", async () => {
    mockSafeFetch.mockResolvedValue(
      reply(403, "<html><title>Just a moment...</title></html>", {
        "cf-mitigated": "challenge",
        "x-frame-options": "SAMEORIGIN",
      }),
    );
    const probe = await probeTarget("https://example.com", 5000, 4096);
    expect(probe.probe_status).toBe("challenge");
    expect(probe.response_headers).toEqual({});
    expect(isUsableProbe(probe)).toBe(false);
  });

  it("treats a 5xx as an error, the same way the scan's page gate does", async () => {
    mockSafeFetch.mockResolvedValue(reply(502, "bad gateway"));
    const probe = await probeTarget("https://example.com", 5000, 4096);
    expect(probe.probe_status).toBe("error");
    expect(probe.error).toContain("502");
  });

  it("keeps a 404 gradable: the scan grades a 404 as the site's page too", async () => {
    mockSafeFetch.mockResolvedValue(reply(404, "<html>not found</html>"));
    const probe = await probeTarget("https://example.com", 5000, 4096);
    expect(probe.probe_status).toBe("ok");
    expect(probe.status_code).toBe(404);
  });

  it("reports a fetch that threw as an error with the reason", async () => {
    mockSafeFetch.mockRejectedValue(new Error("blocked: private address"));
    const probe = await probeTarget("https://example.com", 5000, 4096);
    expect(probe.probe_status).toBe("error");
    expect(probe.error).toBe("blocked: private address");
    expect(isUsableProbe(probe)).toBe(false);
  });
});

describe("scannerSawFromRow", () => {
  it("reads the stored headers and the page status the scan recorded", () => {
    expect(
      scannerSawFromRow({
        response_headers: { Server: "nginx", "X-Frame-Options": "DENY" },
        result_meta: { page: { status: 200, contentType: "text/html" } },
      }),
    ).toEqual({
      status_code: 200,
      response_headers: { server: "nginx", "x-frame-options": "DENY" },
    });
  });

  it("is undefined for a scan that stored neither", () => {
    expect(
      scannerSawFromRow({ response_headers: null, result_meta: null }),
    ).toBeUndefined();
    expect(
      scannerSawFromRow({ response_headers: {}, result_meta: {} }),
    ).toBeUndefined();
  });

  it("ignores values that are not strings and caps a hostile value and the whole block", () => {
    const saw = scannerSawFromRow({
      response_headers: {
        a: ["x"],
        b: 7,
        long: "z".repeat(50_000),
        ...Object.fromEntries(
          Array.from({ length: 400 }, (_, i) => [`h${i}`, "v".repeat(500)]),
        ),
      },
    })!;
    expect(saw.response_headers.a).toBeUndefined();
    expect(saw.response_headers.b).toBeUndefined();
    expect(saw.response_headers.long).toHaveLength(1024);
    expect(JSON.stringify(saw.response_headers).length).toBeLessThan(10_000);
  });
});

describe("probeUrlFor", () => {
  it("is the entry URL for a finding with no page of its own", () => {
    expect(probeUrlFor(finding("a"), "example.com")).toBe(
      "https://example.com",
    );
  });

  it("is the first listed page on the same host", () => {
    const f = finding("a", {
      affectedPages: ["https://evil.test/x", "https://example.com/blog"],
    });
    expect(probeUrlFor(f, "https://example.com")).toBe(
      "https://example.com/blog",
    );
  });

  it("never follows a page on another host, which the route's access check did not cover", () => {
    const f = finding("a", { affectedPages: ["http://169.254.169.254/x"] });
    expect(probeUrlFor(f, "https://example.com")).toBe("https://example.com");
  });
});

describe("buildDnsContext", () => {
  it("collects TXT, MX, NS and CNAME for the name and its mail domain, and names the platform", async () => {
    dnsAnswers.txt.mockImplementation(async (name: string) =>
      name === "example.com"
        ? [["v=spf1 ", "-all"]]
        : Promise.reject(noRecord()),
    );
    dnsAnswers.mx.mockResolvedValue([
      { exchange: "mx.example.com", priority: 10 },
    ]);
    const ctx = await buildDnsContext("https://www.example.com", 1000);
    expect(ctx?.checked_name).toBe("www.example.com");
    expect(ctx?.platform).toBeNull();
    expect(Object.keys(ctx!.names).sort()).toEqual([
      "example.com",
      "www.example.com",
    ]);
    expect(ctx!.names["example.com"].txt).toEqual(["v=spf1 -all"]);
    expect(ctx!.names["www.example.com"].txt).toEqual([]);
    expect(ctx!.names["example.com"].mx).toEqual([
      { exchange: "mx.example.com", priority: 10 },
    ]);
  });

  it("separates an empty answer from a lookup that failed", async () => {
    dnsAnswers.txt.mockRejectedValue(
      Object.assign(new Error("servfail"), { code: "ESERVFAIL" }),
    );
    const ctx = await buildDnsContext("https://example.com", 1000);
    expect(ctx!.names["example.com"].txt).toBeNull();
    expect(ctx!.names["example.com"].mx).toEqual([]);
  });

  it("bounds the number of entries and the length of each", async () => {
    dnsAnswers.ns.mockResolvedValue(
      Array.from({ length: 40 }, (_, i) => `ns${i}.${"x".repeat(400)}`),
    );
    const ctx = await buildDnsContext("https://example.com", 1000);
    const ns = ctx!.names["example.com"].ns!;
    expect(ns).toHaveLength(6);
    expect(ns[0].length).toBe(255);
  });

  it("names a tenant host's platform", async () => {
    const ctx = await buildDnsContext("https://shop.vercel.app", 1000);
    expect(ctx?.platform).toBe("Vercel");
  });

  it("does not look up an address or a bare label", async () => {
    expect(await buildDnsContext("http://203.0.113.9", 1000)).toBeUndefined();
    expect(await buildDnsContext("http://localhost", 1000)).toBeUndefined();
    expect(dnsAnswers.txt).not.toHaveBeenCalled();
  });

  it("gives up on a lookup that does not answer in time", async () => {
    dnsAnswers.mx.mockReturnValue(new Promise(() => {}));
    const ctx = await buildDnsContext("https://example.com", 20);
    expect(ctx!.names["example.com"].mx).toBeNull();
  });
});

describe("buildPassContext", () => {
  const options = { probeTimeoutMs: 5000, probeBodySnippetChars: 4096 };

  it("fetches each distinct page once, however many findings are about it", async () => {
    mockSafeFetch.mockImplementation(async (url: string) =>
      reply(200, "<html></html>", {}, url),
    );
    const blog = ["https://example.com/blog"];
    const contextFor = await buildPassContext(
      "https://example.com",
      [
        finding("a"),
        finding("b"),
        finding("c", { affectedPages: blog }),
        finding("d", { affectedPages: blog }),
      ],
      options,
    );
    const urls = mockSafeFetch.mock.calls.map((c) => c[0]).sort();
    expect(urls).toEqual(["https://example.com", "https://example.com/blog"]);
    expect(
      contextFor(finding("c", { affectedPages: blog })).probe.final_url,
    ).toBe("https://example.com/blog");
    expect(contextFor(finding("a")).probe.final_url).toBe(
      "https://example.com",
    );
  });

  it("caps the pages fetched and judges the rest against the entry page", async () => {
    mockSafeFetch.mockImplementation(async (url: string) =>
      reply(200, "<html></html>", {}, url),
    );
    const many = Array.from({ length: MAX_PROBED_PAGES + 4 }, (_, i) =>
      finding(`f${i}`, { affectedPages: [`https://example.com/p${i}`] }),
    );
    const contextFor = await buildPassContext(
      "https://example.com",
      many,
      options,
    );
    expect(mockSafeFetch).toHaveBeenCalledTimes(MAX_PROBED_PAGES);
    expect(contextFor(many[many.length - 1]).probe.final_url).toBe(
      "https://example.com",
    );
  });

  it("hands the scanner's own response to the findings about the entry page only", async () => {
    mockSafeFetch.mockImplementation(async (url: string) =>
      reply(200, "<html></html>", {}, url),
    );
    const scannerSaw = { status_code: 200, response_headers: { server: "x" } };
    const contextFor = await buildPassContext(
      "https://example.com",
      [
        finding("a"),
        finding("b", { affectedPages: ["https://example.com/p"] }),
      ],
      { ...options, scannerSaw },
    );
    expect(contextFor(finding("a")).scannerSaw).toEqual(scannerSaw);
    expect(
      contextFor(finding("b", { affectedPages: ["https://example.com/p"] }))
        .scannerSaw,
    ).toBeUndefined();
  });

  it("looks up DNS only when a finding is about DNS or email, and gives it to those findings only", async () => {
    mockSafeFetch.mockResolvedValue(reply(200, "<html></html>"));
    const withHeaders = await buildPassContext(
      "https://example.com",
      [finding("hsts-missing--1")],
      options,
    );
    expect(dnsAnswers.txt).not.toHaveBeenCalled();
    expect(withHeaders(finding("hsts-missing--1")).dnsContext).toBeUndefined();

    const mixed = await buildPassContext(
      "https://example.com",
      [finding("hsts-missing--1"), finding("async-mx-record-missing--2")],
      options,
    );
    expect(dnsAnswers.txt).toHaveBeenCalled();
    expect(mixed(finding("hsts-missing--1")).dnsContext).toBeUndefined();
    expect(
      mixed(finding("async-mx-record-missing--2")).dnsContext?.checked_name,
    ).toBe("example.com");
    for (const id of ["dns-wildcard-record-present--3", "email-spf-soft--4"]) {
      expect(mixed(finding(id)).dnsContext).toBeDefined();
    }
  });
});
