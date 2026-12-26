/**
 * Tests for the software inventory + version-to-CVE correlation module
 * (lib/scanner/software-inventory.ts).
 *
 * Every external boundary is mocked at the network layer, never the DB:
 *   - global fetch  -> NVD's CPE-matched REST API.
 *   - queryOsv      -> OSV.dev lookups (mocked at the osv-lookup module).
 *   - runtime-config -> resolves the per-lookup timeout from the shipped
 *     registry default, so no real DB connection is attempted.
 *
 * The correlation cache is cleared before each test via the exported
 * test-only reset helper. The lookup rules themselves (eligibility, cache key,
 * distro cap, NVD paging) are tested in tests/lib/scanner/inventory/; these
 * tests hold the module's own contract: its signatures, the stored shape and
 * the `source` strings.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/config/runtime-config", async () => {
  const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
  return {
    getSetting: vi.fn(
      async (key: keyof typeof SETTINGS_REGISTRY) =>
        SETTINGS_REGISTRY[key].default,
    ),
  };
});

const mockQueryOsv = vi.fn();
vi.mock("@/lib/scanner/osv-lookup", () => ({
  queryOsv: (...args: unknown[]) => mockQueryOsv(...args),
}));

import {
  fingerprintSoftware,
  correlateSoftwareCves,
  analyzeSoftwareInventory,
  mergeSoftwareFingerprints,
  __resetSoftwareInventoryForTests,
  type SoftwareItem,
} from "@/lib/scanner/software-inventory";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** NVD "N CVEs for this exact version" response. */
function nvdVulnerable(
  cves: Array<{ id: string; score?: number }>,
  totalResults?: number,
): Response {
  return json({
    totalResults: totalResults ?? cves.length,
    vulnerabilities: cves.map((c) => ({
      cve: {
        id: c.id,
        metrics:
          c.score !== undefined
            ? {
                cvssMetricV31: [
                  {
                    cvssData: {
                      version: "3.1",
                      vectorString:
                        "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:N",
                      baseScore: c.score,
                    },
                  },
                ],
              }
            : {},
        configurations: [
          {
            nodes: [
              {
                cpeMatch: [
                  {
                    vulnerable: true,
                    criteria: "cpe:2.3:a:f5:nginx:*:*:*:*:*:*:*:*",
                    versionEndExcluding: "99.0",
                  },
                ],
              },
            ],
          },
        ],
      },
    })),
  });
}

/** Install a fetch mock that dispatches NVD by URL. */
function stubFetch(nvd?: () => Response) {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const u = String(input);
    if (u.includes("services.nvd.nist.gov")) {
      if (nvd) return nvd();
      throw new Error("network error");
    }
    throw new Error(`unexpected fetch: ${u}`);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

/** An item as the engine reports one it is sure of: confident, with an exact version when it has one. */
function item(partial: Partial<SoftwareItem> & { name: string }): SoftwareItem {
  return {
    category: "server",
    source: "Server header",
    confidence: 99,
    evidence: ["header server"],
    ...(partial.version ? { versionKind: "exact" as const } : {}),
    ...partial,
  };
}

beforeEach(() => {
  __resetSoftwareInventoryForTests();
  mockQueryOsv.mockReset();
  mockQueryOsv.mockResolvedValue([]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ── Fingerprint parsing (pure, no network) ──────────────────────────────────

describe("fingerprintSoftware", () => {
  it("reads a server product + version out of the Server header", () => {
    const h = new Headers({ Server: "nginx/1.18.0" });
    const items = fingerprintSoftware(h, "", "https://example.com");
    expect(items.find((i) => i.name === "nginx")).toMatchObject({
      version: "1.18.0",
      versionKind: "exact",
      category: "server",
      source: "Server header",
      evidence: ["header server"],
    });
  });

  it("parses multiple products out of one Server header", () => {
    const h = new Headers({ Server: "Apache/2.4.41 (Ubuntu) OpenSSL/1.1.1f" });
    const items = fingerprintSoftware(h, "", "https://example.com");
    const byName = Object.fromEntries(items.map((i) => [i.name, i]));
    expect(byName["Apache HTTP Server"]).toMatchObject({ version: "2.4.41" });
    expect(byName["OpenSSL"]).toMatchObject({
      version: "1.1.1f",
      category: "runtime",
    });
  });

  it("reads a language + version out of X-Powered-By", () => {
    const h = new Headers({ "X-Powered-By": "PHP/8.1.2" });
    const items = fingerprintSoftware(h, "", "https://example.com");
    expect(items.find((i) => i.name === "PHP")).toMatchObject({
      version: "8.1.2",
      category: "language",
      source: "X-Powered-By header",
    });
  });

  it("names a header the way stored rows already spell it", () => {
    const h = new Headers({ "X-AspNet-Version": "4.0.30319" });
    const items = fingerprintSoftware(h, "", "https://example.com");
    expect(items.find((i) => i.name === "ASP.NET")).toMatchObject({
      version: "4.0.30319",
      source: "X-AspNet-Version header",
    });
  });

  it("lists a recognized but versionless X-Powered-By product (no version)", () => {
    const h = new Headers({ "X-Powered-By": "Express" });
    const items = fingerprintSoftware(h, "", "https://example.com");
    const express = items.find((i) => i.name === "Express");
    expect(express).toBeDefined();
    expect(express?.version).toBeUndefined();
    expect(express?.category).toBe("framework");
  });

  it("reads a CMS + version out of a generator meta tag", () => {
    const body = `<html><head><meta name="generator" content="WordPress 6.1" /></head></html>`;
    const items = fingerprintSoftware(
      new Headers(),
      body,
      "https://example.com",
    );
    expect(items.find((i) => i.name === "WordPress")).toMatchObject({
      version: "6.1",
      category: "cms",
      source: "meta generator",
    });
  });

  it("returns [] when nothing recognizable is present", () => {
    const h = new Headers({ Server: "cloud-proxy-internal" });
    const items = fingerprintSoftware(
      h,
      "<html></html>",
      "https://example.com",
    );
    expect(items).toEqual([]);
  });

  it("detects Next.js from __NEXT_DATA__ in the markup", () => {
    const body = `<div id="__next"></div><script id="__NEXT_DATA__">{}</script>`;
    const items = fingerprintSoftware(
      new Headers(),
      body,
      "https://example.com",
    );
    expect(items.find((i) => i.name === "Next.js")).toMatchObject({
      category: "framework",
      source: "page markup",
    });
  });

  it("detects Angular AND its version from ng-version", () => {
    const body = `<app-root ng-version="17.1.2"></app-root>`;
    const items = fingerprintSoftware(
      new Headers(),
      body,
      "https://example.com",
    );
    expect(items.find((i) => i.name === "Angular")).toMatchObject({
      version: "17.1.2",
      category: "framework",
    });
  });

  it("detects Vue, React, and Tailwind from their markers", () => {
    const vue = fingerprintSoftware(
      new Headers(),
      `<div data-v-app></div>`,
      "https://example.com",
    );
    expect(vue.some((i) => i.name === "Vue.js")).toBe(true);

    const react = fingerprintSoftware(
      new Headers(),
      `<div data-reactroot></div>`,
      "https://example.com",
    );
    expect(react.some((i) => i.name === "React")).toBe(true);

    const tw = fingerprintSoftware(
      new Headers(),
      `<script src="https://cdn.tailwindcss.com"></script>`,
      "https://example.com",
    );
    expect(tw.find((i) => i.name === "Tailwind CSS")?.category).toBe("library");
  });

  it("lists multiple frameworks on one page (Next.js + React)", () => {
    const body = `<div id="__next"></div><script id="__NEXT_DATA__">{}</script><div data-reactroot></div>`;
    const names = fingerprintSoftware(
      new Headers(),
      body,
      "https://example.com",
    ).map((i) => i.name);
    expect(names).toContain("Next.js");
    expect(names).toContain("React");
  });

  it("detects Alpine.js and htmx from their directives", () => {
    const alpine = fingerprintSoftware(
      new Headers(),
      `<div x-data="{open:false}"></div>`,
      "https://example.com",
    );
    expect(alpine.some((i) => i.name === "Alpine.js")).toBe(true);
    const htmx = fingerprintSoftware(
      new Headers(),
      `<button hx-post="/x">go</button>`,
      "https://example.com",
    );
    expect(htmx.some((i) => i.name === "htmx")).toBe(true);
  });

  it("detects Cloudflare Web Analytics and Turnstile from injected script hosts", () => {
    const analytics = fingerprintSoftware(
      new Headers(),
      `<script defer src="https://static.cloudflareinsights.com/beacon.min.js"></script>`,
      "https://example.com",
    );
    expect(
      analytics.find((i) => i.name === "Cloudflare Web Analytics")?.category,
    ).toBe("library");

    const turnstile = fingerprintSoftware(
      new Headers(),
      `<script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script>`,
      "https://example.com",
    );
    expect(turnstile.some((i) => i.name === "Cloudflare Turnstile")).toBe(true);
  });

  it("detects analytics, monitoring, and CAPTCHA vendors from their hosts", () => {
    const items = fingerprintSoftware(
      new Headers(),
      `<script defer src="https://plausible.io/js/script.js"></script>
       <script src="https://browser.sentry-cdn.com/7.0.0/bundle.min.js"></script>
       <script src="https://www.google.com/recaptcha/api.js"></script>`,
      "https://example.com",
    );
    const names = items.map((i) => i.name);
    expect(names).toContain("Plausible");
    expect(names).toContain("Sentry");
    expect(names).toContain("Google reCAPTCHA");
  });

  it("implies React when only Next.js is detected (no separate React marker)", () => {
    const items = fingerprintSoftware(
      new Headers(),
      `<script id="__NEXT_DATA__">{}</script>`,
      "https://example.com",
    );
    const react = items.find((i) => i.name === "React");
    expect(react).toBeDefined();
    expect(react?.source).toBe("implied by Next.js");
    // Next.js itself is still listed alongside its implied base library.
    expect(items.some((i) => i.name === "Next.js")).toBe(true);
  });

  it("detects a hosting platform from a response header", () => {
    const items = fingerprintSoftware(
      new Headers({ "x-vercel-id": "iad1::abc" }),
      "",
      "https://example.com",
    );
    expect(items.find((i) => i.name === "Vercel")).toMatchObject({
      category: "cdn",
    });
  });

  it("detects GitHub Pages from the Server header value", () => {
    const items = fingerprintSoftware(
      new Headers({ Server: "GitHub.com" }),
      "",
      "https://example.com",
    );
    expect(items.some((i) => i.name === "GitHub Pages")).toBe(true);
  });

  it("reports the distro that built a Server banner", () => {
    const items = fingerprintSoftware(
      new Headers({ Server: "Apache/2.4.41 (Ubuntu)" }),
      "",
      "https://example.com",
    );
    expect(items.find((i) => i.name === "Apache HTTP Server")).toMatchObject({
      version: "2.4.41",
      patchedBy: "Ubuntu",
    });
  });

  it("lists a script osv-check recognizes once, with its version and both kinds of evidence", () => {
    const items = fingerprintSoftware(
      new Headers(),
      `<script src="/js/jquery-3.4.1.min.js"></script>`,
      "https://example.com/",
    );
    const jquery = items.filter((i) => i.name === "jQuery");
    expect(jquery).toHaveLength(1);
    expect(jquery[0]).toMatchObject({
      version: "3.4.1",
      versionKind: "exact",
      category: "library",
      source: "script src",
    });
    expect(jquery[0].evidence).toEqual(
      expect.arrayContaining(["script src", "asset /js/jquery-3.4.1.min.js"]),
    );
  });

  it("never carries a cookie value in an item", () => {
    const value = "eyJpdiI6" + "q".repeat(56);
    const items = fingerprintSoftware(
      new Headers({ "Set-Cookie": `laravel_session=${value}; path=/` }),
      "",
      "https://example.com",
    );
    expect(items.some((i) => i.name === "Laravel")).toBe(true);
    expect(JSON.stringify(items)).not.toContain(value);
  });

  it("puts what runs the site before what loads on it", () => {
    const items = fingerprintSoftware(
      new Headers({ Server: "nginx/1.18.0" }),
      `<meta name="generator" content="WordPress 6.4.2">
       <script src="https://cdn.usefathom.com/script.js"></script>`,
      "https://example.com/",
    );
    const names = items.map((i) => i.name);
    expect(names.indexOf("WordPress")).toBeLessThan(names.indexOf("nginx"));
    expect(names.indexOf("nginx")).toBeLessThan(
      names.indexOf("Fathom Analytics"),
    );
  });

  it("detects a backend framework from a Set-Cookie name", () => {
    const laravel = fingerprintSoftware(
      new Headers({ "Set-Cookie": "laravel_session=abc; path=/; httponly" }),
      "",
      "https://example.com",
    );
    expect(laravel.find((i) => i.name === "Laravel")).toMatchObject({
      category: "framework",
      source: "Set-Cookie",
    });
    const django = fingerprintSoftware(
      new Headers({ "Set-Cookie": "csrftoken=xyz; path=/" }),
      "",
      "https://example.com",
    );
    expect(django.some((i) => i.name === "Django")).toBe(true);
  });
});

// ── CVE correlation: NVD path ───────────────────────────────────────────────

describe("correlateSoftwareCves: NVD", () => {
  it("raises ONE aggregated finding for a version with known CVEs, listing the CVEs", async () => {
    const fetchMock = stubFetch(() =>
      nvdVulnerable([
        { id: "CVE-2021-23017", score: 9.4 },
        { id: "CVE-2019-9511", score: 7.5 },
      ]),
    );
    const result = await correlateSoftwareCves("https://example.com", [
      item({ name: "nginx", version: "1.18.0" }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).not.toBeNull();
    expect(result!.findings).toHaveLength(1);
    const f = result!.findings[0];
    expect(f.severity).toBe("critical"); // max of the two CVE scores
    expect(f.category).toBe("supply-chain");
    expect(f.evidence).toContain("CVE-2021-23017");
    expect(f.evidence).toContain("CVE-2019-9511");
    expect(f.cveIds).toContain("CVE-2021-23017");
    // Inventory entry reflects the vulnerable verdict.
    const entry = result!.inventory.items.find((e) => e.name === "nginx");
    expect(entry?.cveStatus).toBe("vulnerable");
    expect(entry?.cve?.count).toBe(2);
    expect(result!.inventory.vulnerableCount).toBe(1);
  });

  it("keeps the finding id stable across two hosts-paths of the same host+software", async () => {
    stubFetch(() => nvdVulnerable([{ id: "CVE-2021-23017", score: 9.4 }]));
    const a = await correlateSoftwareCves("https://example.com/a", [
      item({ name: "nginx", version: "1.18.0" }),
    ]);
    __resetSoftwareInventoryForTests();
    stubFetch(() => nvdVulnerable([{ id: "CVE-2021-23017", score: 9.4 }]));
    const b = await correlateSoftwareCves("https://example.com/b", [
      item({ name: "nginx", version: "1.18.0" }),
    ]);
    expect(a!.findings[0].id).toBe(b!.findings[0].id);
  });

  it("marks a reached-but-empty result clean (no finding)", async () => {
    stubFetch(() => nvdVulnerable([], 0));
    const result = await correlateSoftwareCves("https://example.com", [
      item({ name: "nginx", version: "1.18.0" }),
    ]);
    expect(result!.findings).toEqual([]);
    const entry = result!.inventory.items.find((e) => e.name === "nginx");
    expect(entry?.cveStatus).toBe("clean");
  });

  it("treats an NVD error as unknown, NOT clean (unavailable != safe)", async () => {
    stubFetch(() => new Response("rate limited", { status: 503 }));
    const result = await correlateSoftwareCves("https://example.com", [
      item({ name: "nginx", version: "1.18.0" }),
    ]);
    expect(result!.findings).toEqual([]);
    const entry = result!.inventory.items.find((e) => e.name === "nginx");
    expect(entry?.cveStatus).toBe("unknown");
  });

  it("never throws even when the NVD call rejects at the network boundary", async () => {
    stubFetch(() => {
      throw new Error("boom");
    });
    await expect(
      correlateSoftwareCves("https://example.com", [
        item({ name: "nginx", version: "1.18.0" }),
      ]),
    ).resolves.not.toBeNull();
  });

  it("does not correlate a versionless item (listed only)", async () => {
    const fetchMock = stubFetch(() => nvdVulnerable([{ id: "CVE-x" }]));
    const result = await correlateSoftwareCves("https://example.com", [
      item({ name: "nginx" }),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result!.inventory.items[0].cveStatus).toBeUndefined();
  });

  it("does not correlate client-side libraries (osv-check owns those)", async () => {
    const fetchMock = stubFetch(() => nvdVulnerable([{ id: "CVE-x" }]));
    const result = await correlateSoftwareCves("https://example.com", [
      item({
        name: "jQuery",
        version: "1.8.2",
        category: "library",
        source: "script src",
      }),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockQueryOsv).not.toHaveBeenCalled();
    expect(result!.findings).toEqual([]);
  });
});

describe("correlateSoftwareCves: what the engine is unsure of is listed, not looked up", () => {
  it("an item with no confidence, as a stored row from before the engine has", async () => {
    const fetchMock = stubFetch(() => nvdVulnerable([{ id: "CVE-x" }]));
    const result = await correlateSoftwareCves("https://example.com", [
      {
        name: "nginx",
        version: "1.18.0",
        category: "server",
        source: "Server header",
      },
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result!.inventory.items[0]).toMatchObject({
      name: "nginx",
      source: "Server header",
    });
    expect(result!.inventory.items[0].cveStatus).toBeUndefined();
  });

  it("a likely detection, or a version that is not exact", async () => {
    const fetchMock = stubFetch(() => nvdVulnerable([{ id: "CVE-x" }]));
    const result = await correlateSoftwareCves("https://example.com", [
      item({ name: "nginx", version: "1.18.0", confidence: 75 }),
      item({
        name: "Drupal",
        version: "10",
        versionKind: "major",
        category: "cms",
        source: "meta generator",
      }),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result!.inventory.items.map((e) => e.source)).toEqual([
      "Server header",
      "meta generator",
    ]);
  });
});

// ── CVE correlation: OSV path ───────────────────────────────────────────────

describe("correlateSoftwareCves: OSV", () => {
  it("uses OSV.dev for a packaged-ecosystem item and raises a finding", async () => {
    stubFetch();
    mockQueryOsv.mockResolvedValueOnce([
      {
        id: "GHSA-2mjm-x38v-jh2r",
        aliases: ["CVE-2023-25577"],
        summary: "Werkzeug DoS",
        severity: [
          {
            type: "CVSS_V3",
            score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H",
          },
        ],
      },
    ]);
    const result = await correlateSoftwareCves("https://example.com", [
      item({ name: "Werkzeug", version: "2.0.0", category: "framework" }),
    ]);
    expect(mockQueryOsv).toHaveBeenCalledWith("PyPI", "werkzeug", "2.0.0");
    expect(result!.findings).toHaveLength(1);
    expect(result!.findings[0].evidence).toContain("CVE-2023-25577");
    expect(result!.findings[0].detectionMethod).toContain("OSV.dev");
    expect(result!.inventory.items[0].cve?.source).toBe("OSV.dev");
  });

  it("marks an OSV item with no advisory clean", async () => {
    stubFetch();
    mockQueryOsv.mockResolvedValue([]);
    const result = await correlateSoftwareCves("https://example.com", [
      item({ name: "Werkzeug", version: "9.9.9", category: "framework" }),
    ]);
    expect(result!.findings).toEqual([]);
    expect(result!.inventory.items[0].cveStatus).toBe("clean");
  });

  it("marks an OSV item unknown, NOT clean, when the lookup failed", async () => {
    stubFetch();
    mockQueryOsv.mockResolvedValue(null);
    const result = await correlateSoftwareCves("https://example.com", [
      item({ name: "Werkzeug", version: "9.9.8", category: "framework" }),
    ]);
    expect(result!.findings).toEqual([]);
    expect(result!.inventory.items[0].cveStatus).toBe("unknown");

    // Not cached: the next scan asks again instead of holding the outage
    // against this host for the cache lifetime.
    await correlateSoftwareCves("https://example.com", [
      item({ name: "Werkzeug", version: "9.9.8", category: "framework" }),
    ]);
    expect(mockQueryOsv).toHaveBeenCalledTimes(2);
  });
});

// ── Cache reuse ─────────────────────────────────────────────────────────────

describe("correlateSoftwareCves: cache", () => {
  it("caches per product and version: a second host on the same release makes no new network call", async () => {
    const fetchMock = stubFetch(() =>
      nvdVulnerable([{ id: "CVE-2021-23017", score: 9.4 }]),
    );
    await correlateSoftwareCves("https://example.com", [
      item({ name: "nginx", version: "1.18.0" }),
    ]);
    await correlateSoftwareCves("https://example.org", [
      item({ name: "nginx", version: "1.18.0" }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not share a cache entry across different versions of the same software", async () => {
    const fetchMock = stubFetch(() => nvdVulnerable([], 0));
    await correlateSoftwareCves("https://example.com", [
      item({ name: "nginx", version: "1.18.0" }),
    ]);
    await correlateSoftwareCves("https://example.com", [
      item({ name: "nginx", version: "1.20.0" }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

// ── External-lookup cap ─────────────────────────────────────────────────────

describe("correlateSoftwareCves: lookup cap", () => {
  it("caps external lookups per scan and lists the overflow as unknown, logging the cap", async () => {
    const fetchMock = stubFetch(() => nvdVulnerable([], 0)); // all clean
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    // Nine version-bearing, catalogued NVD items: eight fit the cap, the
    // ninth is listed as "unknown" without a lookup.
    const items: SoftwareItem[] = [
      item({ name: "nginx", version: "1.0.0" }),
      item({ name: "Apache HTTP Server", version: "2.4.0" }),
      item({ name: "Apache Tomcat", version: "9.0.0" }),
      item({ name: "OpenSSL", version: "1.1.1", category: "runtime" }),
      item({ name: "PHP", version: "8.0.0", category: "language" }),
      item({ name: "TYPO3", version: "9.5.0", category: "cms" }),
      item({ name: "WordPress", version: "6.0", category: "cms" }),
      item({ name: "Drupal", version: "9.5.0", category: "cms" }),
      item({ name: "gunicorn", version: "20.0.0" }), // 9th (OSV) - over the cap
    ];
    const result = await correlateSoftwareCves("https://example.com", items);

    // Exactly eight external lookups (all NVD); the 9th never reached OSV.
    expect(fetchMock).toHaveBeenCalledTimes(8);
    expect(mockQueryOsv).not.toHaveBeenCalled();
    const unknown = result!.inventory.items.filter(
      (e) => e.cveStatus === "unknown",
    );
    expect(unknown).toHaveLength(1);
    expect(unknown[0].name).toBe("gunicorn");
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining("lookup cap"),
    );
  });
});

// ── SSRF / raw-IP + private host guard ──────────────────────────────────────

describe("correlateSoftwareCves: host guard", () => {
  it("skips external lookups for a raw IP target but still lists the inventory", async () => {
    const fetchMock = stubFetch(() =>
      nvdVulnerable([{ id: "CVE-x", score: 9 }]),
    );
    const result = await correlateSoftwareCves("https://93.184.216.34/", [
      item({ name: "nginx", version: "1.18.0" }),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result!.findings).toEqual([]);
    // Still surfaced in the inventory, just not CVE-correlated.
    expect(result!.inventory.items[0]).toMatchObject({
      name: "nginx",
      version: "1.18.0",
    });
    expect(result!.inventory.items[0].cveStatus).toBeUndefined();
  });

  it("skips external lookups for a private/internal hostname", async () => {
    const fetchMock = stubFetch(() =>
      nvdVulnerable([{ id: "CVE-x", score: 9 }]),
    );
    const result = await correlateSoftwareCves("http://localhost/", [
      item({ name: "nginx", version: "1.18.0" }),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result!.findings).toEqual([]);
  });
});

// ── analyzeSoftwareInventory (correlate what the caller fingerprinted) ──────

describe("analyzeSoftwareInventory", () => {
  it("correlates the items the caller fingerprinted", async () => {
    stubFetch(() => nvdVulnerable([{ id: "CVE-2021-23017", score: 9.4 }]));
    const headers = new Headers({ Server: "nginx/1.18.0" });
    const result = await analyzeSoftwareInventory(
      "https://example.com",
      fingerprintSoftware(headers, "", "https://example.com"),
    );
    expect(result!.findings).toHaveLength(1);
    const entry = result!.inventory.items.find((e) => e.name === "nginx");
    expect(entry?.cveStatus).toBe("vulnerable");
  });

  it("returns null when nothing is detected (clean host renders no panel)", async () => {
    const result = await analyzeSoftwareInventory(
      "https://example.com",
      fingerprintSoftware(
        new Headers(),
        "<html></html>",
        "https://example.com",
      ),
    );
    expect(result).toBeNull();
  });
});

// ── Merging page fingerprints (crawl path) ──────────────────────────────────

describe("mergeSoftwareFingerprints", () => {
  it("merges fingerprints from several pages of one crawl", () => {
    const merged = mergeSoftwareFingerprints([
      [item({ name: "nginx", version: "1.18.0" })],
      [
        item({
          name: "PHP",
          version: "8.1.2",
          category: "language",
          source: "X-Powered-By header",
        }),
      ],
    ]);
    expect(merged.map((i) => i.name).sort()).toEqual(["PHP", "nginx"]);
  });

  it("prefers a versioned entry over a versionless one for the same software", () => {
    const merged = mergeSoftwareFingerprints([
      [
        item({
          name: "WordPress",
          category: "cms",
          source: "wp-content markup",
        }),
      ],
      [
        item({
          name: "WordPress",
          version: "6.1",
          category: "cms",
          source: "meta generator",
        }),
      ],
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].version).toBe("6.1");
  });

  it("keeps the higher confidence and every page's evidence", () => {
    const merged = mergeSoftwareFingerprints([
      [
        item({
          name: "Laravel",
          category: "framework",
          source: "Set-Cookie",
          confidence: 40,
          evidence: ["cookie XSRF-TOKEN"],
        }),
      ],
      [
        item({
          name: "Laravel",
          category: "framework",
          source: "Set-Cookie",
          confidence: 95,
          evidence: ["cookie laravel_session"],
        }),
      ],
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].confidence).toBe(95);
    expect(merged[0].evidence).toEqual([
      "cookie laravel_session",
      "cookie XSRF-TOKEN",
    ]);
  });

  it("drops the least important rows first when a crawl finds more than the cap", () => {
    const libraries = Array.from({ length: 45 }, (_, i) =>
      item({
        name: `lib-${String(i).padStart(2, "0")}`,
        category: "library",
        source: "page markup",
      }),
    );
    const merged = mergeSoftwareFingerprints([
      libraries,
      [item({ name: "WordPress", category: "cms", source: "meta generator" })],
    ]);
    expect(merged).toHaveLength(40);
    expect(merged[0].name).toBe("WordPress");
  });

  it("returns nothing for a crawl whose pages detected nothing", () => {
    expect(mergeSoftwareFingerprints([[], []])).toEqual([]);
  });
});
