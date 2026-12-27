import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CheckPack,
  DnsPackCheck,
  DnsPackContext,
  PackCheckMeta,
  PathProbeCheck,
  ProbeResponse,
  ReferencedResourceCheck,
} from "@/lib/scanner/packs/types";
import type { DnsRecords } from "@/lib/scanner/dns-records";

/**
 * The probe runner over fake fetches and resolvers: the budget per tier, what
 * stops a run, the soft-404 baseline, Range, and that nothing but GET and
 * HEAD ever leaves. The last block runs the live-fetch branch with a sample
 * pack to prove where the probes run in a scan and a crawl.
 */

function meta(id: string): PackCheckMeta {
  return {
    id,
    title: `Sample ${id}`,
    category: "information-disclosure",
    severity: "high",
    description: "A sample pack check.",
    riskImpact: "None, it is a test.",
    explanation: "A test check.",
    fixSteps: ["Nothing to fix."],
    codeExamples: [],
    references: [],
    cwe: "CWE-538",
    owasp: "A05:2021",
    evidenceClass: "proof",
  };
}

const hoisted = vi.hoisted(() => ({
  safeFetch: vi.fn(),
  samplePaths: [] as unknown[],
}));

vi.mock("@/lib/scanner/safe-fetch", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/scanner/safe-fetch")>();
  return {
    ...actual,
    safeFetch: hoisted.safeFetch,
    validateScanTarget: vi.fn(async () => ({
      safe: true,
      resolvedIp: "93.184.216.34",
    })),
  };
});

// async-checks reads its branch settings through the database-backed config.
vi.mock("@/lib/config/runtime-config", async () => {
  const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
  return {
    getSetting: vi.fn(
      async (key: keyof typeof SETTINGS_REGISTRY) =>
        SETTINGS_REGISTRY[key].default,
    ),
  };
});

vi.mock("@/lib/scanner/packs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/scanner/packs")>();
  return {
    ...actual,
    get packPathProbes() {
      return hoisted.samplePaths;
    },
  };
});

const {
  PROBE_BUDGET,
  readCnameChain,
  readProbeResponse,
  packResolver,
  runDnsPacks,
  runPathProbes,
  runReferencedChecks,
  safeProbeFetch,
} = await import("@/lib/scanner/probe-runner");
const { readSoft404Baseline } = await import("@/lib/scanner/soft-404");
const { checkLiveFetch, runAsyncChecksDetailed } =
  await import("@/lib/scanner/async-checks");
const { buildPageContext } = await import("@/lib/scanner/page-context");

const ORIGIN = "https://app.example.test";

function response(
  url: string,
  status: number,
  body = "",
  headers: Record<string, string> = { "content-type": "text/plain" },
): ProbeResponse {
  return {
    url,
    status,
    headers: new Headers(headers),
    bytes: new TextEncoder().encode(body),
    body,
  };
}

/** A probe that reports any 200 whose body starts with `marker`. */
function probe(
  id: string,
  paths: string[],
  extra: Partial<PathProbeCheck> = {},
): PathProbeCheck {
  return {
    ...meta(id),
    paths,
    method: "GET",
    scanTier: "quick",
    verify: (res) =>
      res.status === 200 && res.body.startsWith("MARKER")
        ? { evidence: `${res.url} starts with the marker` }
        : null,
    ...extra,
  };
}

const manyPaths = (n: number, prefix = "/p") =>
  Array.from({ length: n }, (_, i) => `${prefix}${i}`);

/** Every request any runner sent in this file, to check the methods once. */
const everyRequest: { method: string }[] = [];

afterEach(() => {
  hoisted.safeFetch.mockReset();
  hoisted.samplePaths.length = 0;
});

describe("runPathProbes: the request budget", () => {
  it("sends at most 25 pack requests on a quick scan and 150 on a deep one", async () => {
    const checks = [probe("many", manyPaths(200))];
    const fake = async (spec: { url: string }) => response(spec.url, 404);
    const quick = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "quick",
      baseline: null,
      checks,
      fetch: fake,
    });
    const deep = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "deep",
      baseline: null,
      checks,
      fetch: fake,
    });
    everyRequest.push(...quick.requests, ...deep.requests);
    expect(PROBE_BUDGET).toEqual({ quick: 25, deep: 150 });
    expect(quick.requests).toHaveLength(25);
    expect(quick.stoppedBy).toBe("budget");
    expect(deep.requests).toHaveLength(150);
    expect(deep.stoppedBy).toBe("budget");
  });

  it("runs deep-tier probes only on a deep scan, after the quick ones", async () => {
    const checks = [
      probe("deep-one", ["/deep"], { scanTier: "deep" }),
      probe("quick-one", ["/quick"]),
    ];
    const fake = async (spec: { url: string }) => response(spec.url, 404);
    const quick = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "quick",
      baseline: null,
      checks,
      fetch: fake,
    });
    const deep = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "deep",
      baseline: null,
      checks,
      fetch: fake,
    });
    everyRequest.push(...quick.requests, ...deep.requests);
    expect(quick.requests.map((r) => r.url)).toEqual([`${ORIGIN}/quick`]);
    expect(deep.requests.map((r) => r.url)).toEqual([
      `${ORIGIN}/quick`,
      `${ORIGIN}/deep`,
    ]);
  });

  it("sends the deep probes most severe first, so the budget cuts info and low", async () => {
    const checks = [
      probe("info-one", manyPaths(100, "/info"), {
        scanTier: "deep",
        severity: "info",
      }),
      probe("low-one", ["/low"], { scanTier: "deep", severity: "low" }),
      probe("critical-one", manyPaths(140, "/critical"), {
        scanTier: "deep",
        severity: "critical",
      }),
      probe("quick-one", ["/quick"], { severity: "medium" }),
      probe("high-one", ["/high", "/info0"], {
        scanTier: "deep",
        severity: "high",
      }),
    ];
    const deep = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "deep",
      baseline: null,
      checks,
      fetch: async (spec) => response(spec.url, 404),
    });
    everyRequest.push(...deep.requests);
    const paths = deep.requests.map((r) => new URL(r.url).pathname);
    expect(paths).toHaveLength(PROBE_BUDGET.deep);
    expect(deep.stoppedBy).toBe("budget");
    // Three in flight, so the order is the plan's: quick, critical, high
    // (with the info path it shares), and the last free places for low.
    expect(paths[0]).toBe("/quick");
    expect(paths.slice(1, 141)).toEqual(manyPaths(140, "/critical"));
    expect(paths.slice(141, 143)).toEqual(["/high", "/info0"]);
    expect(paths[143]).toBe("/low");
    expect(paths.slice(144)).toEqual(manyPaths(7, "/info").slice(1));
  });

  it("keeps three requests in flight and no more", async () => {
    let inFlight = 0;
    let peak = 0;
    const result = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "quick",
      baseline: null,
      checks: [probe("many", manyPaths(12))],
      fetch: async (spec) => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 1));
        inFlight--;
        return response(spec.url, 404);
      },
    });
    everyRequest.push(...result.requests);
    expect(peak).toBe(3);
  });

  it("sends one request for two checks that ask for the same thing, and both read it", async () => {
    const result = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "quick",
      baseline: null,
      checks: [probe("a", ["/.env"]), probe("b", ["/.env"])],
      fetch: async (spec) => response(spec.url, 200, "MARKER=1"),
    });
    everyRequest.push(...result.requests);
    expect(result.requests).toHaveLength(1);
    expect(result.findings.map((f) => f.title).sort()).toEqual([
      "Sample a",
      "Sample b",
    ]);
  });

  it("resolves relative paths against the page's directory and drops other origins", async () => {
    const result = await runPathProbes({
      scannedUrl: `${ORIGIN}/app/page`,
      tier: "quick",
      baseline: null,
      checks: [
        probe("paths", [
          "config.json",
          "/root.txt",
          "//elsewhere.example.test/x",
          "https://elsewhere.example.test/y",
        ]),
      ],
      fetch: async (spec) => response(spec.url, 404),
    });
    everyRequest.push(...result.requests);
    expect(result.requests.map((r) => r.url)).toEqual([
      `${ORIGIN}/app/config.json`,
      `${ORIGIN}/root.txt`,
    ]);
  });
});

describe("runPathProbes: redirects", () => {
  it("holds every probe to the scanned host and its www twin", async () => {
    const seen: (string[] | undefined)[] = [];
    const result = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "quick",
      baseline: null,
      checks: [probe("one", ["/.env"])],
      fetch: async (spec) => {
        seen.push(spec.allowedHostnames);
        return response(spec.url, 404);
      },
    });
    everyRequest.push(...result.requests);
    expect(seen).toEqual([["app.example.test", "www.app.example.test"]]);
  });
});

describe("runPathProbes: what stops a run", () => {
  it("stops at the first 429", async () => {
    const result = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "deep",
      baseline: null,
      checks: [probe("many", manyPaths(40))],
      fetch: async (spec) =>
        response(spec.url, spec.url.endsWith("/p0") ? 429 : 404),
    });
    everyRequest.push(...result.requests);
    expect(result.stoppedBy).toBe("rate-limited");
    // The two already in flight beside it finish; nothing new is sent.
    expect(result.requests).toHaveLength(3);
  });

  it("stops at the first bot challenge", async () => {
    const result = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "deep",
      baseline: null,
      checks: [probe("many", manyPaths(40))],
      fetch: async (spec) =>
        spec.url.endsWith("/p1")
          ? response(spec.url, 403, "<html>Just a moment...</html>", {
              "content-type": "text/html",
              "cf-mitigated": "challenge",
            })
          : response(spec.url, 404),
    });
    everyRequest.push(...result.requests);
    expect(result.stoppedBy).toBe("challenge");
    expect(result.requests.length).toBeLessThanOrEqual(4);
  });

  it("sends nothing when the baseline itself was a limit or a challenge", async () => {
    const baseline = await readSoft404Baseline(`${ORIGIN}/`, async (u) =>
      response(u, 429),
    );
    const fetch = vi.fn(async (spec: { url: string }) =>
      response(spec.url, 404),
    );
    const result = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "quick",
      baseline,
      checks: [probe("one", ["/.env"])],
      fetch,
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(result.stoppedBy).toBe("rate-limited");
  });

  it("sends nothing once the scan is cancelled, and stops when it is cancelled mid-run", async () => {
    const before = new AbortController();
    before.abort();
    const none = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "deep",
      baseline: null,
      checks: [probe("many", manyPaths(40))],
      signal: before.signal,
      fetch: async (spec) => response(spec.url, 404),
    });
    expect(none.requests).toHaveLength(0);
    expect(none.stoppedBy).toBe("cancelled");

    const during = new AbortController();
    let inFlightTold = false;
    const some = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "deep",
      baseline: null,
      checks: [probe("many", manyPaths(40))],
      signal: during.signal,
      fetch: async (spec, signal) => {
        if (spec.url.endsWith("/p4")) {
          during.abort();
          // What is in flight is told too, not only the next request.
          inFlightTold = signal.aborted;
        }
        return response(spec.url, 404);
      },
    });
    everyRequest.push(...some.requests);
    expect(some.stoppedBy).toBe("cancelled");
    expect(inFlightTold).toBe(true);
    expect(some.requests.length).toBeLessThan(10);
  });
});

describe("runPathProbes: the soft-404 baseline", () => {
  const shell =
    '<!doctype html><html><head><title>Acme</title><script src="/assets/app-1f2e3d.js"></script></head><body><div id="root"></div><p>Loading the Acme dashboard for you now.</p></body></html>';

  it("never reports, or shows a check, an answer that matches the baseline", async () => {
    const baseline = await readSoft404Baseline(`${ORIGIN}/`, async (u) =>
      response(u, 200, shell, { "content-type": "text/html" }),
    );
    const verify = vi.fn(() => ({ evidence: "any 200" }));
    const result = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "quick",
      baseline,
      checks: [probe("status-only", ["/.env"], { verify })],
      fetch: async (spec) =>
        response(spec.url, 200, shell, { "content-type": "text/html" }),
    });
    everyRequest.push(...result.requests);
    expect(result.requests).toHaveLength(1);
    expect(verify).not.toHaveBeenCalled();
    expect(result.findings).toEqual([]);
  });

  it("hands a check the baseline answer beside the probe and reports a real file", async () => {
    const baseline = await readSoft404Baseline(`${ORIGIN}/`, async (u) =>
      response(u, 200, shell, { "content-type": "text/html" }),
    );
    let seen: ProbeResponse | null = null;
    const result = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "quick",
      baseline,
      checks: [
        probe("env", ["/.env"], {
          verify: (res, notFound) => {
            seen = notFound;
            return res.body.startsWith("MARKER") ? { evidence: "file" } : null;
          },
        }),
      ],
      fetch: async (spec) => response(spec.url, 200, "MARKER=1\n"),
    });
    everyRequest.push(...result.requests);
    expect(seen).not.toBeNull();
    expect(seen!.body).toBe(shell);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]!.title).toBe("Sample env");
    expect(result.findings[0]!.detectionMethod).toBe("network-probe");
  });

  it("skips a check that throws and keeps the others", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "quick",
      baseline: null,
      checks: [
        probe("throws", ["/x"], {
          verify: () => {
            throw new Error("bad check");
          },
        }),
        probe("works", ["/x"]),
      ],
      fetch: async (spec) => response(spec.url, 200, "MARKER"),
    });
    everyRequest.push(...result.requests);
    expect(result.findings.map((f) => f.title)).toEqual(["Sample works"]);
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe("a pack check that throws is logged the way the engine logs it", () => {
  const boom = () => {
    throw new Error("bad check");
  };

  async function lines(run: () => Promise<unknown>) {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await run();
    const calls = errors.mock.calls.map((c) =>
      c
        .map((x) =>
          x instanceof Error
            ? x.message
            : typeof x === "string"
              ? x
              : JSON.stringify(x),
        )
        .join(" "),
    );
    errors.mockRestore();
    return calls;
  }

  it("names the check and the scanned url for a path probe, a referenced check and a dns check", async () => {
    const path = await lines(() =>
      runPathProbes({
        scannedUrl: `${ORIGIN}/`,
        tier: "quick",
        baseline: null,
        checks: [probe("path-boom", ["/x"], { verify: boom })],
        fetch: async (spec) => response(spec.url, 200, "MARKER"),
      }),
    );
    const referenced = await lines(() =>
      runReferencedChecks({
        page: buildPageContext(
          `${ORIGIN}/`,
          new Headers({ "content-type": "text/html" }),
          "<html></html>",
        ),
        checks: [
          {
            ...meta("ref-boom"),
            hosts: ["s3.amazonaws.com"],
            method: "GET",
            extract: boom,
            verify: () => null,
          },
        ],
      }),
    );
    const dns = await lines(() =>
      runDnsPacks({
        records: {
          hostname: "shop.example.test",
          resolvedAt: "2026-12-14T00:00:00.000Z",
          a: [],
          aaaa: [],
          cname: [],
          mx: [],
          ns: [],
          txt: [],
          caa: [],
          soa: null,
        },
        url: "https://shop.example.test/",
        mainResponse: async () => null,
        packs: [
          {
            pageChecks: [],
            tlsChecks: [],
            dnsChecks: [{ ...meta("dns-boom"), run: async () => boom() }],
            pathProbes: [],
            referenced: [],
          },
        ],
        lookup: (async () => []) as never,
      }),
    );
    for (const [id, got, url] of [
      ["path-boom", path, `${ORIGIN}/`],
      ["ref-boom", referenced, `${ORIGIN}/`],
      ["dns-boom", dns, "https://shop.example.test/"],
    ] as const) {
      expect(got).toHaveLength(1);
      expect(got[0], id).toContain(
        `[scanner] check "${id}" threw and did not run`,
      );
      expect(got[0], id).toContain(url);
    }
  });
});

describe("Range and the methods that leave", () => {
  it("sends a declared byte range as a Range header and reads only that much", async () => {
    const zip = new Uint8Array([
      0x50, 0x4b, 0x03, 0x04, 0xff, 0xfe, 0x00, 0x01,
    ]);
    hoisted.safeFetch.mockImplementation(async () => new Response(zip));
    const result = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "quick",
      baseline: null,
      checks: [
        probe("zip", ["/backup.zip"], {
          range: { start: 0, end: 3 },
          verify: (res) =>
            res.bytes.length === 4 &&
            res.bytes[0] === 0x50 &&
            res.bytes[1] === 0x4b &&
            res.bytes[2] === 0x03 &&
            res.bytes[3] === 0x04
              ? { evidence: "ZIP local file header" }
              : null,
        }),
      ],
    });
    everyRequest.push(...result.requests);
    expect(result.requests[0]!.range).toBe("bytes=0-3");
    const [url, init] = hoisted.safeFetch.mock.calls[0]!;
    expect(url).toBe(`${ORIGIN}/backup.zip`);
    expect((init as RequestInit).method).toBe("GET");
    expect((init as RequestInit).body).toBeUndefined();
    const headers = new Headers((init as RequestInit).headers);
    expect(headers.get("range")).toBe("bytes=0-3");
    expect(headers.get("user-agent")).toMatch(/VulnRadar/);
    expect(result.findings).toHaveLength(1);
  });

  it("sends HEAD without reading a body", async () => {
    const cancel = vi.fn(async () => {});
    hoisted.safeFetch.mockResolvedValue({
      url: `${ORIGIN}/x`,
      status: 200,
      headers: new Headers(),
      body: { cancel },
    });
    const res = await safeProbeFetch(
      { method: "HEAD", url: `${ORIGIN}/x` },
      new AbortController().signal,
    );
    expect(res.body).toBe("");
    expect(cancel).toHaveBeenCalled();
    expect((hoisted.safeFetch.mock.calls[0]![1] as RequestInit).method).toBe(
      "HEAD",
    );
  });

  it("never sends a write method, even when a pack declares one", async () => {
    const fetch = vi.fn(async (spec: { url: string }) =>
      response(spec.url, 404),
    );
    const result = await runPathProbes({
      scannedUrl: `${ORIGIN}/`,
      tier: "quick",
      baseline: null,
      checks: [
        probe("post", ["/a"], { method: "POST" as unknown as "GET" }),
        probe("get", ["/b"]),
      ],
      fetch,
    });
    everyRequest.push(...result.requests);
    expect(result.requests.map((r) => r.url)).toEqual([`${ORIGIN}/b`]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("logged nothing but GET and HEAD across every run in this file", () => {
    expect(everyRequest.length).toBeGreaterThan(0);
    expect(
      everyRequest.filter((r) => r.method !== "GET" && r.method !== "HEAD"),
    ).toEqual([]);
  });
});

describe("readProbeResponse", () => {
  it("keeps the bytes undecoded and bounded", async () => {
    const raw = new Uint8Array([
      0x00, 0x00, 0x00, 0x01, 0x42, 0x75, 0x64, 0x31, 0xff, 0xfe,
    ]);
    const res = await readProbeResponse(
      new Response(raw),
      `${ORIGIN}/.DS_Store`,
      8,
    );
    expect([...res.bytes]).toEqual([0, 0, 0, 1, 0x42, 0x75, 0x64, 0x31]);
    expect(res.body.startsWith("\x00\x00\x00\x01Bud1")).toBe(true);
  });

  it("reads an answer with no body as empty", async () => {
    const res = await readProbeResponse(
      new Response(null, { status: 204 }),
      `${ORIGIN}/x`,
      10,
    );
    expect(res.body).toBe("");
    expect(res.bytes.length).toBe(0);
  });
});

describe("runReferencedChecks", () => {
  function referenced(
    extra: Partial<ReferencedResourceCheck> = {},
  ): ReferencedResourceCheck {
    return {
      ...meta("bucket"),
      hosts: ["s3.amazonaws.com"],
      method: "GET",
      extract: (page) =>
        [...page.body.matchAll(/https?:\/\/[^"'\s<]+/g)].map((m) => m[0]),
      verify: (res) =>
        res.body.includes("<ListBucketResult")
          ? { evidence: "bucket lists its keys" }
          : null,
      ...extra,
    };
  }

  const page = (urls: string[]) =>
    buildPageContext(
      `${ORIGIN}/`,
      new Headers({ "content-type": "text/html" }),
      `<html><body>${urls.map((u) => `<img src="${u}">`).join("")}</body></html>`,
    );

  it("fetches only the named storage hosts, at most five URLs, confined to that host", async () => {
    const fetch = vi.fn(async (spec: { url: string }) =>
      response(spec.url, 200, "<ListBucketResult>"),
    );
    const urls = [
      "https://evil.example.test/a.png",
      "https://s3.amazonaws.com.evil.example.test/b.png",
      ...Array.from(
        { length: 7 },
        (_, i) => `https://bucket${i}.s3.amazonaws.com/x.png`,
      ),
    ];
    const result = await runReferencedChecks({
      page: page(urls),
      checks: [referenced()],
      fetch,
    });
    everyRequest.push(...result.requests);
    expect(result.requests).toHaveLength(5);
    for (const [spec] of fetch.mock.calls) {
      const host = new URL(spec.url).hostname;
      expect(host.endsWith(".s3.amazonaws.com")).toBe(true);
      expect(
        (spec as { allowedHostnames?: string[] }).allowedHostnames,
      ).toEqual([host]);
    }
    expect(result.stoppedBy).toBe("budget");
    expect(result.findings).toHaveLength(5);
  });

  it("ignores a check that names no real host", async () => {
    const fetch = vi.fn(async (spec: { url: string }) =>
      response(spec.url, 200),
    );
    await runReferencedChecks({
      page: page(["https://anything.example.test/x"]),
      checks: [referenced({ hosts: ["", "test"] })],
      fetch,
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("DNS packs", () => {
  const records: DnsRecords = {
    hostname: "shop.example.test",
    resolvedAt: "2026-12-14T00:00:00.000Z",
    a: [],
    aaaa: [],
    cname: ["shop.platform.example.net"],
    mx: [{ priority: 10, exchange: "mx.mail.example.org" }],
    ns: ["ns1.dns.example.com"],
    txt: ["v=spf1 -all"],
    caa: [],
    soa: null,
  };

  function lookupFrom(table: Record<string, unknown>) {
    const calls: string[] = [];
    const lookup = (async (name: string, type: string) => {
      calls.push(`${type} ${name}`);
      const key = `${type} ${name}`;
      if (!(key in table))
        throw Object.assign(new Error("nx"), { code: "ENOTFOUND" });
      return table[key];
    }) as Parameters<typeof packResolver>[2];
    return { lookup, calls };
  }

  it("walks the CNAME chain from the record already held, and stops on a loop", async () => {
    const { lookup, calls } = lookupFrom({
      "cname shop.platform.example.net": ["edge.cdn.example.net"],
      "cname edge.cdn.example.net": ["shop.platform.example.net"],
    });
    expect(await readCnameChain(records, lookup)).toEqual([
      "shop.platform.example.net",
      "edge.cdn.example.net",
    ]);
    expect(calls).not.toContain("cname shop.example.test");
  });

  it("answers the scanned host from its records without a lookup", async () => {
    const { lookup, calls } = lookupFrom({});
    const resolve = packResolver(records, [], lookup);
    expect(await resolve("SHOP.example.test.", "txt")).toEqual({
      records: ["v=spf1 -all"],
    });
    expect(calls).toEqual([]);
  });

  it("resolves only names the scan reached, within a budget of sixteen", async () => {
    const table: Record<string, unknown> = {};
    for (let i = 0; i < 18; i++)
      table[`txt s${i}._domainkey.example.test`] = [`k=${i}`];
    table["a edge.cdn.example.net"] = ["192.0.2.9"];
    const { lookup, calls } = lookupFrom(table);
    const resolve = packResolver(records, ["edge.cdn.example.net"], lookup);

    expect(await resolve("victim.example.org", "a")).toEqual({
      error: "failed",
    });
    expect(await resolve("edge.cdn.example.net", "a")).toEqual({
      records: ["192.0.2.9"],
    });
    expect(await resolve("edge.cdn.example.net", "a")).toEqual({
      records: ["192.0.2.9"],
    });
    expect(await resolve("missing.example.test", "a")).toEqual({
      error: "ENOTFOUND",
    });
    const answers = [];
    for (let i = 0; i < 18; i++)
      answers.push(await resolve(`s${i}._domainkey.example.test`, "txt"));
    expect(answers.filter((a) => "records" in a)).toHaveLength(14);
    expect(answers.slice(14)).toEqual(Array(4).fill({ error: "budget" }));
    expect(calls).toHaveLength(16);
    expect(calls).not.toContain("a victim.example.org");
  });

  it("reaches the nameservers and mail hosts a name in the zone names, once resolved", async () => {
    const { lookup, calls } = lookupFrom({
      "ns example.test": ["ns1.provider.example.net"],
      "mx example.test": [
        { priority: 10, exchange: "mx.provider.example.org" },
      ],
      "cname ns1.provider.example.net": [],
      "a mx.provider.example.org": ["192.0.2.25"],
      "ns edge.cdn.example.net": ["ns.cdn-owner.example"],
    });
    const resolve = packResolver(records, ["edge.cdn.example.net"], lookup);

    await resolve("edge.cdn.example.net", "ns");
    expect(await resolve("ns.cdn-owner.example", "a")).toEqual({
      error: "failed",
    });

    expect(await resolve("ns1.provider.example.net", "cname")).toEqual({
      error: "failed",
    });
    await resolve("example.test", "ns");
    await resolve("example.test", "mx");
    expect(await resolve("ns1.provider.example.net", "cname")).toEqual({
      records: [],
    });
    expect(await resolve("mx.provider.example.org", "a")).toEqual({
      records: ["192.0.2.25"],
    });
    expect(calls).toHaveLength(5);
  });

  it("does nothing, and fetches nothing, when no pack has a DNS check", async () => {
    const { lookup, calls } = lookupFrom({});
    const mainResponse = vi.fn(async () => null);
    const empty: CheckPack = {
      pageChecks: [],
      tlsChecks: [],
      dnsChecks: [],
      pathProbes: [],
      referenced: [],
    };
    expect(
      await runDnsPacks({
        records,
        url: "https://shop.example.test/",
        mainResponse,
        packs: [empty],
        lookup,
      }),
    ).toEqual([]);
    expect(calls).toEqual([]);
    expect(mainResponse).not.toHaveBeenCalled();
  });

  it("hands a check no main response when the site answered with a challenge", async () => {
    const { lookup } = lookupFrom({ "cname shop.platform.example.net": [] });
    let seen: DnsPackContext | null = null;
    await runDnsPacks({
      records,
      url: "https://shop.example.test/",
      mainResponse: async () => ({
        status: 403,
        headers: new Headers({ "cf-mitigated": "challenge" }),
        body: "<html>Just a moment...</html>",
      }),
      packs: [
        {
          pageChecks: [],
          tlsChecks: [],
          dnsChecks: [
            {
              ...meta("takeover"),
              run: async (ctx) => {
                seen = ctx;
                return null;
              },
            },
          ],
          pathProbes: [],
          referenced: [],
        },
      ],
      lookup,
    });
    expect(seen!.mainResponse).toBeNull();
  });

  it("says so when a check is stopped", async () => {
    const { lookup } = lookupFrom({ "cname shop.platform.example.net": [] });
    const onCutOff = vi.fn();
    const run = (check: () => void) =>
      runDnsPacks({
        records,
        url: "https://shop.example.test/",
        mainResponse: async () => ({
          status: 200,
          headers: new Headers(),
          body: "x".repeat(2000),
        }),
        packs: [
          {
            pageChecks: [],
            tlsChecks: [],
            dnsChecks: [
              { ...meta("sample"), run: async () => (check(), null) },
            ],
            pathProbes: [],
            referenced: [],
          },
        ],
        lookup,
        onCutOff,
      });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await run(() => {});
    expect(onCutOff).not.toHaveBeenCalled();
    await run(() => /^(a+)+$/.test(`${"a".repeat(60)}b`));
    expect(onCutOff).toHaveBeenCalledTimes(1);
  });

  it("hands each check the chain and the main response cut to 64 KB, and skips one that throws", async () => {
    const { lookup } = lookupFrom({
      "cname shop.platform.example.net": [],
    });
    let seen: DnsPackContext | null = null;
    const takeover: DnsPackCheck = {
      ...meta("takeover"),
      run: async (ctx) => {
        seen = ctx;
        return ctx.mainResponse?.body.includes("NoSuchBucket")
          ? {
              evidence: `${ctx.cnameChain.join(" -> ")} names a missing bucket`,
            }
          : null;
      },
    };
    const broken: DnsPackCheck = {
      ...meta("broken"),
      run: async () => {
        throw new Error("bad check");
      },
    };
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const findings = await runDnsPacks({
      records,
      url: "https://shop.example.test/",
      mainResponse: async () => ({
        status: 404,
        headers: new Headers(),
        body: "NoSuchBucket " + "x".repeat(100_000),
      }),
      packs: [
        {
          pageChecks: [],
          tlsChecks: [],
          dnsChecks: [broken, takeover],
          pathProbes: [],
          referenced: [],
        },
      ],
      lookup,
    });
    errors.mockRestore();
    expect(seen!.cnameChain).toEqual(["shop.platform.example.net"]);
    expect(seen!.mainResponse!.body.length).toBe(65_536);
    expect(findings.map((f) => f.title)).toEqual(["Sample takeover"]);
    expect(findings[0]!.detectionMethod).toBe("dns-record");
  });

  it("keeps a hit's id when a second hit appears, as the page and TLS kinds do", async () => {
    const { lookup } = lookupFrom({ "cname shop.platform.example.net": [] });
    const a = { evidence: "record a is dangling" };
    const b = { evidence: "record b is dangling" };
    const idsFor = async (result: unknown) => {
      const check: DnsPackCheck = {
        ...meta("dangling"),
        run: async () => result as never,
      };
      return (
        await runDnsPacks({
          records,
          url: "https://shop.example.test/",
          mainResponse: async () => null,
          packs: [
            {
              pageChecks: [],
              tlsChecks: [],
              dnsChecks: [check],
              pathProbes: [],
              referenced: [],
            },
          ],
          lookup,
        })
      ).map((f) => f.id);
    };
    const [onlyA] = await idsFor([a]);
    const both = await idsFor([a, b]);
    expect(both).toHaveLength(2);
    expect(both).toContain(onlyA);
    expect(new Set(both).size).toBe(2);
  });
});

describe("the live-fetch branch runs pack probes in the host half only", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 404 })),
    );
    hoisted.safeFetch.mockImplementation(
      async () => new Response("", { status: 404 }),
    );
    hoisted.samplePaths.push(
      probe("quick-sample", ["/quick-probe"]),
      probe("deep-sample", ["/deep-probe"], { scanTier: "deep" }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const packUrls = () =>
    hoisted.safeFetch.mock.calls
      .map(([url]) => String(url))
      .filter((u) => u.includes("-probe"));

  it("sends the pack probes only after the exposed-file table has finished", async () => {
    let inFlight = 0;
    const events: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: unknown) => {
        const path = new URL(String(u)).pathname;
        inFlight++;
        events.push(`table ${path}`);
        await new Promise((r) => setTimeout(r, 2));
        inFlight--;
        return new Response("", { status: 404 });
      }),
    );
    hoisted.safeFetch.mockImplementation(async (u: unknown) => {
      if (String(u).includes("-probe"))
        events.push(`pack in-flight-table=${inFlight}`);
      return new Response("", { status: 404 });
    });
    await checkLiveFetch(`${ORIGIN}/`, "all");
    const firstPack = events.findIndex((e) => e.startsWith("pack"));
    expect(firstPack).toBeGreaterThan(0);
    expect(events[firstPack]).toBe("pack in-flight-table=0");
    expect(events.slice(firstPack).some((e) => e.startsWith("table"))).toBe(
      false,
    );
  });

  it("sends no pack probe when the exposed-file table was answered with a 429", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: unknown) =>
        new URL(String(u)).pathname === "/.env"
          ? new Response("slow down", { status: 429 })
          : new Response("", { status: 404 }),
      ),
    );
    await checkLiveFetch(`${ORIGIN}/`, "all");
    expect(packUrls()).toEqual([]);
  });

  it("runs the quick tier on a single-URL scan", async () => {
    await checkLiveFetch(`${ORIGIN}/`, "all");
    expect(packUrls()).toEqual([`${ORIGIN}/quick-probe`]);
  });

  it("runs both tiers once in a crawl's host half", async () => {
    await checkLiveFetch(`${ORIGIN}/`, "host");
    expect(packUrls().sort()).toEqual([
      `${ORIGIN}/deep-probe`,
      `${ORIGIN}/quick-probe`,
    ]);
  });

  it("reports the area as not fully checked when a check on an answer was stopped", async () => {
    hoisted.safeFetch.mockImplementation(
      async () => new Response("x".repeat(2000), { status: 200 }),
    );
    hoisted.samplePaths.push(
      probe("test-never-ends", ["/slow-probe"], {
        verify: () => {
          /^(a+)+$/.test(`${"a".repeat(60)}b`);
          return null;
        },
      }),
    );
    const { incomplete } = await runAsyncChecksDetailed(
      `${ORIGIN}/`,
      ["configuration"],
      undefined,
      undefined,
      "host",
    );
    expect(incomplete).toEqual(["live-fetch"]);
  });

  it("runs none of them in a crawl's per-page half", async () => {
    await checkLiveFetch(`${ORIGIN}/a/page`, "page");
    expect(packUrls()).toEqual([]);
  });

  // A crawl plans 150 deep requests at three in flight. At 250 ms an answer
  // that is about 50 rounds, past the branch's 12 s ceiling, which used to
  // throw the whole branch away: the .git finding the table had already made,
  // robots.txt, security.txt and every pack result with it.
  it("keeps what it found and reports the branch incomplete when a slow site outlasts the pack probes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const slowly = (answer: () => Response) =>
        new Promise<Response>((resolve) =>
          setTimeout(() => resolve(answer()), 250),
        );
      vi.stubGlobal(
        "fetch",
        vi.fn((u: unknown) =>
          slowly(() =>
            new URL(String(u)).pathname === "/.git/config"
              ? new Response("[core]\n\trepositoryformatversion = 0\n", {
                  status: 200,
                })
              : new Response("", { status: 404 }),
          ),
        ),
      );
      hoisted.safeFetch.mockImplementation(() =>
        slowly(() => new Response("", { status: 404 })),
      );
      hoisted.samplePaths.push(
        probe("slow-sample", manyPaths(150, "/slow-probe"), {
          scanTier: "deep",
        }),
      );

      const started = Date.now();
      let settledAt: number | undefined;
      const run = runAsyncChecksDetailed(
        `${ORIGIN}/`,
        ["configuration"],
        undefined,
        undefined,
        "host",
      ).finally(() => {
        settledAt = Date.now();
      });
      await vi.advanceTimersByTimeAsync(20_000);
      const { findings, incomplete } = await run;

      expect(settledAt! - started).toBeLessThan(12_000);
      expect(findings.map((f) => f.title)).toContain(
        "Git Repository Config Exposed",
      );
      expect(incomplete).toEqual(["live-fetch"]);
      expect(packUrls().length).toBeGreaterThan(0);
      expect(packUrls().length).toBeLessThan(150);
    } finally {
      vi.useRealTimers();
    }
  });

  // A crawl hands the host half its own deadline, because the pages take
  // minutes beside it. Everything else keeps the branch ceiling above.
  describe("with the crawl's own deadline", () => {
    /** A host half on a site that takes `answerMs` for every answer. */
    async function slowCrawl(options: {
      answerMs: number;
      crawlMs: number;
      cancelAtMs?: number;
    }) {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      try {
        let packInFlight = 0;
        let maxPackInFlight = 0;
        const slowly = (init?: RequestInit) =>
          new Promise<Response>((resolve, reject) => {
            const timer = setTimeout(
              () => resolve(new Response("", { status: 404 })),
              options.answerMs,
            );
            const abort = () => {
              clearTimeout(timer);
              reject(new Error("aborted"));
            };
            if (init?.signal?.aborted) abort();
            init?.signal?.addEventListener("abort", abort);
          });
        vi.stubGlobal(
          "fetch",
          vi.fn((_u: unknown, init?: RequestInit) => slowly(init)),
        );
        hoisted.safeFetch.mockImplementation(
          async (u: unknown, init?: RequestInit) => {
            // The one read of the scanned page is not a probe.
            if (!String(u).includes("-probe")) return slowly(init);
            maxPackInFlight = Math.max(maxPackInFlight, ++packInFlight);
            try {
              return await slowly(init);
            } finally {
              packInFlight--;
            }
          },
        );
        hoisted.samplePaths.length = 0;
        hoisted.samplePaths.push(
          probe("slow-sample", manyPaths(150, "/slow-probe"), {
            scanTier: "deep",
          }),
        );
        const cancel = new AbortController();
        const started = Date.now();
        let settledAfter = Infinity;
        const run = runAsyncChecksDetailed(
          `${ORIGIN}/`,
          ["configuration"],
          undefined,
          cancel.signal,
          "host",
          undefined,
          started + options.crawlMs,
        ).finally(() => {
          settledAfter = Date.now() - started;
        });
        if (options.cancelAtMs !== undefined) {
          await vi.advanceTimersByTimeAsync(options.cancelAtMs);
          cancel.abort();
        }
        await vi.advanceTimersByTimeAsync(120_000);
        const { incomplete } = await run;
        return { incomplete, settledAfter, maxPackInFlight };
      } finally {
        vi.useRealTimers();
      }
    }

    it("sends every deep probe to a site that answers in 1.5 s, three at a time", async () => {
      const run = await slowCrawl({ answerMs: 1500, crawlMs: 735_000 });
      expect(packUrls()).toHaveLength(150);
      expect(run.incomplete).toEqual([]);
      expect(run.maxPackInFlight).toBe(3);
    });

    it("is still bounded, at eight times the branch setting, and says so", async () => {
      const run = await slowCrawl({ answerMs: 4000, crawlMs: 735_000 });
      expect(run.settledAfter).toBeGreaterThan(90_000);
      expect(run.settledAfter).toBeLessThan(96_000);
      expect(packUrls().length).toBeLessThan(150);
      expect(run.incomplete).toEqual(["live-fetch"]);
    });

    it("stops at the crawl's soft deadline when that comes first", async () => {
      const run = await slowCrawl({ answerMs: 1500, crawlMs: 30_000 });
      expect(run.settledAfter).toBeLessThan(30_000);
      expect(run.settledAfter).toBeGreaterThan(25_000);
      expect(run.incomplete).toEqual(["live-fetch"]);
    });

    it("keeps the ordinary ceiling when the crawl has no time left", async () => {
      const run = await slowCrawl({ answerMs: 1500, crawlMs: -5000 });
      expect(run.settledAfter).toBeLessThan(12_000);
      expect(run.settledAfter).toBeGreaterThan(9_000);
      expect(run.incomplete).toEqual(["live-fetch"]);
    });

    it.each([
      ["the exposed-file table", 2000],
      ["the pack probes", 30_000],
    ])("ends at once when cancelled during %s", async (_phase, cancelAtMs) => {
      const run = await slowCrawl({
        answerMs: 1500,
        crawlMs: 735_000,
        cancelAtMs,
      });
      // robots.txt and security.txt finish the answer they are waiting for.
      expect(run.settledAfter).toBeLessThanOrEqual(cancelAtMs + 1500);
    });
  });

  it("reads the soft-404 baseline once, through the pinned fetch the exposed-file table uses", async () => {
    await checkLiveFetch(`${ORIGIN}/`, "host");
    const pinnedUrls = vi
      .mocked(fetch)
      .mock.calls.map(([u]) => new URL(String(u)).pathname);
    const random = pinnedUrls.filter((p) => /^\/[0-9a-f]{16}$/.test(p));
    expect(random).toHaveLength(1);
  });
});
