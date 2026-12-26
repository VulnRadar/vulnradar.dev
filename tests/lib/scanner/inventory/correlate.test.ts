/**
 * Version-to-CVE correlation for engine detections
 * (lib/scanner/inventory/correlate.ts).
 *
 * The NVD and OSV answers are recorded responses from
 * tests/fixtures/inventory/{nvd,osv}, served by a stubbed fetch and a mocked
 * queryOsv. Nothing here reaches the network.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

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
  __resetCorrelationCacheForTests,
  correlateDetections,
  lookupFor,
} from "@/lib/scanner/inventory/correlate";
import type { Detection } from "@/lib/scanner/inventory/types";

const FIXTURES = path.resolve(__dirname, "../../../fixtures/inventory");

function recorded(relative: string): unknown {
  return JSON.parse(readFileSync(path.join(FIXTURES, relative), "utf8"));
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Serve queued responses to the NVD URL in order; any other URL throws. */
function stubNvd(...responses: Array<() => Response>) {
  const queue = [...responses];
  const fn = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const u = String(input);
    if (new URL(u).hostname !== "services.nvd.nist.gov") {
      throw new Error(`unexpected fetch: ${u}`);
    }
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (!next) throw new Error("network error");
    return next();
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

function detection(partial: Partial<Detection> & { name: string }): Detection {
  return {
    category: "server",
    confidence: 99,
    version: "1.18.0",
    versionKind: "exact",
    evidence: ["header server"],
    ...partial,
  };
}

/** Every version of the products these tests ask about, unless bounds say less. */
function affects(bounds: Record<string, string>, version = "*") {
  return {
    nodes: [
      {
        cpeMatch: ["f5:nginx", "php:php", "apache:http_server"].map((p) => ({
          vulnerable: true,
          criteria: `cpe:2.3:a:${p}:${version}:*:*:*:*:*:*:*`,
          ...bounds,
        })),
      },
    ],
  };
}

function cvss(baseScore: number) {
  return {
    type: "Primary",
    cvssData: {
      version: "3.1",
      vectorString: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H",
      baseScore,
    },
  };
}

function nvdPage(
  count: number,
  total: number,
  score = 7.5,
): Record<string, unknown> {
  return {
    totalResults: total,
    vulnerabilities: Array.from({ length: count }, (_, i) => ({
      cve: {
        id: `CVE-2020-${String(1000 + i)}`,
        metrics: { cvssMetricV31: [cvss(score)] },
        configurations: [affects({ versionEndExcluding: "99.0" })],
      },
    })),
  };
}

beforeEach(() => {
  __resetCorrelationCacheForTests();
  mockQueryOsv.mockReset();
  mockQueryOsv.mockResolvedValue([]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("which detections are looked up", () => {
  it("never sends a major-only version: Drupal 10 is listed and no request is made", async () => {
    const fetchMock = stubNvd(() => json(recorded("nvd/drupal-10.json")));
    const result = await correlateDetections("https://example.com", [
      detection({
        name: "Drupal",
        category: "cms",
        version: "10",
        versionKind: "major",
      }),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result!.findings).toEqual([]);
    expect(result!.inventory.items[0]).toMatchObject({
      name: "Drupal",
      version: "10",
    });
    expect(result!.inventory.items[0].cveStatus).toBeUndefined();
  });

  it.each(["partial", "prerelease"] as const)(
    "does not look up a %s version",
    (versionKind) => {
      expect(
        lookupFor(detection({ name: "nginx", versionKind })),
      ).toBeUndefined();
    },
  );

  it("does not look up a detection below the confidence a lookup needs", () => {
    expect(
      lookupFor(detection({ name: "nginx", confidence: 89 })),
    ).toBeUndefined();
    expect(
      lookupFor(detection({ name: "nginx", confidence: 90 })),
    ).toBeDefined();
  });

  it("does not look up a versionless detection", () => {
    expect(
      lookupFor(detection({ name: "nginx", version: undefined })),
    ).toBeUndefined();
  });

  it("does not look up a client-side library (osv-check owns those)", async () => {
    const fetchMock = stubNvd(() => json(nvdPage(1, 1)));
    await correlateDetections("https://example.com", [
      detection({ name: "jQuery", category: "library", version: "1.8.2" }),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockQueryOsv).not.toHaveBeenCalled();
  });

  it("does not look up IIS: NVD files its advisories under Windows, so the answer is always empty", async () => {
    const fetchMock = stubNvd(() => json(recorded("nvd/iis-10.0.json")));
    const result = await correlateDetections("https://example.com", [
      detection({ name: "Microsoft IIS", version: "10.0.0" }),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result!.inventory.items[0].cveStatus).toBeUndefined();
  });
});

describe("NVD", () => {
  it("raises one finding for nginx 1.18.0 and lists the six recorded CVEs", async () => {
    const fetchMock = stubNvd(() => json(recorded("nvd/nginx-f5-1.18.0.json")));
    const result = await correlateDetections("https://example.com", [
      detection({ name: "nginx" }),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    const query = new URL(String(url)).searchParams;
    expect(query.get("virtualMatchString")).toBe("cpe:2.3:a:f5:nginx");
    expect(query.get("versionStart")).toBe("1.18.0");
    expect(query.get("versionEnd")).toBe("1.18.0");
    expect(query.get("versionStartType")).toBe("including");
    expect(query.get("versionEndType")).toBe("including");
    expect(query.has("noRejected")).toBe(true);
    expect(new Headers(init?.headers).get("User-Agent")).toBe(
      "VulnRadar/1.0 (Software Inventory CVE Lookup)",
    );

    expect(result!.findings).toHaveLength(1);
    const finding = result!.findings[0];
    expect(finding.severity).toBe("high");
    expect(finding.confidence).toBe(80);
    expect(finding.category).toBe("supply-chain");
    expect(finding.cveIds).toContain("CVE-2021-23017");
    expect(finding.evidence).toContain("6 known CVE(s)");
    // The finding names the source the way the inventory panel does, not the engine's raw label.
    expect(finding.description).toContain("detected via Server header.");
    expect(finding.evidence).not.toContain("header server");
    const entry = result!.inventory.items[0];
    expect(entry.cveStatus).toBe("vulnerable");
    expect(entry.cve).toMatchObject({ count: 6, source: "NVD" });
    expect(result!.inventory.vulnerableCount).toBe(1);
  });

  it("sends the NVD key when one is set", async () => {
    vi.stubEnv("NVD_API_KEY", "test-key");
    const fetchMock = stubNvd(() => json(nvdPage(0, 0)));
    await correlateDetections("https://example.com", [
      detection({ name: "nginx" }),
    ]);
    const init = fetchMock.mock.calls[0][1];
    expect(new Headers(init?.headers).get("apiKey")).toBe("test-key");
    vi.unstubAllEnvs();
  });

  it("marks a reached-but-empty answer clean", async () => {
    stubNvd(() => json(nvdPage(0, 0)));
    const result = await correlateDetections("https://example.com", [
      detection({ name: "nginx" }),
    ]);
    expect(result!.findings).toEqual([]);
    expect(result!.inventory.items[0].cveStatus).toBe("clean");
  });

  it("treats an NVD error as unknown, never clean", async () => {
    stubNvd(() => new Response("rate limited", { status: 503 }));
    const result = await correlateDetections("https://example.com", [
      detection({ name: "nginx" }),
    ]);
    expect(result!.findings).toEqual([]);
    expect(result!.inventory.items[0].cveStatus).toBe("unknown");
  });

  it("treats a body that is not JSON as unknown", async () => {
    stubNvd(() => new Response("<html>gateway error</html>", { status: 200 }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await correlateDetections("https://example.com", [
      detection({ name: "nginx" }),
    ]);
    expect(result!.inventory.items[0].cveStatus).toBe("unknown");
  });

  it("never throws when the request rejects", async () => {
    stubNvd(() => {
      throw new Error("boom");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await correlateDetections("https://example.com", [
      detection({ name: "nginx" }),
    ]);
    expect(result!.inventory.items[0].cveStatus).toBe("unknown");
  });

  it("refuses a version outside the safe charset without a request", async () => {
    const fetchMock = stubNvd(() => json(nvdPage(1, 1)));
    const result = await correlateDetections("https://example.com", [
      detection({ name: "nginx", version: "1.0.0&x=1" }),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result!.inventory.items[0].cveStatus).toBe("unknown");
  });

  // What NVD answered on 2026-12-26 for WordPress 6.9 when the version was part
  // of the match string: 389 records, starting with WordPress 1.2 in 2004.
  it("counts nothing from an answer that ignored the version", async () => {
    stubNvd(() => json(recorded("nvd/wordpress-6.9-version-ignored.json")));
    const result = await correlateDetections("https://example.com", [
      detection({ name: "WordPress", category: "cms", version: "6.9" }),
    ]);
    expect(result!.findings).toEqual([]);
    // There were more records than the page held, so it is not "clean" either.
    expect(result!.inventory.items[0].cveStatus).toBe("unknown");
  });

  it("counts only the records whose range holds the version", async () => {
    const record = (id: string, configurations: unknown[]) => ({
      cve: { id, metrics: { cvssMetricV31: [cvss(9.8)] }, configurations },
    });
    stubNvd(() =>
      json({
        totalResults: 6,
        vulnerabilities: [
          record("CVE-2020-0001", [affects({ versionEndExcluding: "1.18.0" })]),
          record("CVE-2020-0002", [
            affects({
              versionStartIncluding: "1.18.0",
              versionEndExcluding: "1.18.1",
            }),
          ]),
          record("CVE-2020-0003", [affects({}, "1.18.0")]),
          record("CVE-2020-0004", [affects({}, "1.2")]),
          // Names no version at all.
          record("CVE-2020-0005", [affects({})]),
          // Only when it runs on Windows, which a banner does not say.
          record("CVE-2020-0006", [
            {
              nodes: [
                ...affects({ versionEndExcluding: "2.0" }).nodes,
                {
                  cpeMatch: [
                    {
                      vulnerable: false,
                      criteria: "cpe:2.3:o:microsoft:windows:-:*:*:*:*:*:*:*",
                    },
                  ],
                },
              ],
            },
          ]),
        ],
      }),
    );
    const result = await correlateDetections("https://example.com", [
      detection({ name: "nginx" }),
    ]);
    expect(result!.findings[0].cveIds).toEqual([
      "CVE-2020-0002",
      "CVE-2020-0003",
    ]);
    expect(result!.inventory.items[0].cve?.count).toBe(2);
  });

  it("is unknown, not clean, when no record can be read", async () => {
    stubNvd(() => json({ totalResults: 1, vulnerabilities: [{ cve: {} }] }));
    const result = await correlateDetections("https://example.com", [
      detection({ name: "nginx" }),
    ]);
    expect(result!.inventory.items[0].cveStatus).toBe("unknown");
  });

  it("takes the severity from the worst record that applies", async () => {
    const fetchMock = stubNvd(() => json(nvdPage(120, 120, 9.8)));
    const result = await correlateDetections("https://example.com", [
      detection({ name: "PHP", category: "language", version: "5.6.40" }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result!.findings[0].severity).toBe("critical");
    expect(result!.inventory.items[0].cve?.count).toBe(120);
  });
});

describe("OSV", () => {
  it("looks a packaged product up on OSV.dev and raises a finding from the recorded advisories", async () => {
    const fetchMock = stubNvd(() => json(nvdPage(0, 0)));
    const raw = recorded("osv/werkzeug-2.0.0.json") as {
      vulns: Array<Record<string, unknown>>;
    };
    mockQueryOsv.mockResolvedValueOnce(
      raw.vulns.map((v) => ({ ...v, affected: [] })),
    );
    const result = await correlateDetections("https://example.com", [
      detection({ name: "Werkzeug", category: "framework", version: "2.0.0" }),
    ]);
    expect(mockQueryOsv).toHaveBeenCalledWith("PyPI", "werkzeug", "2.0.0");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result!.findings).toHaveLength(1);
    expect(result!.findings[0].detectionMethod).toContain("OSV.dev");
    expect(result!.findings[0].cveIds).toContain("CVE-2024-34069");
    expect(result!.inventory.items[0].cve?.source).toBe("OSV.dev");
  });

  it("marks an OSV answer with no advisories clean", async () => {
    mockQueryOsv.mockResolvedValue([]);
    const result = await correlateDetections("https://example.com", [
      detection({ name: "Werkzeug", category: "framework", version: "9.9.9" }),
    ]);
    expect(result!.inventory.items[0].cveStatus).toBe("clean");
  });

  it("marks a failed OSV lookup unknown and does not cache it", async () => {
    mockQueryOsv.mockResolvedValue(null);
    const run = () =>
      correlateDetections("https://example.com", [
        detection({
          name: "Werkzeug",
          category: "framework",
          version: "9.9.8",
        }),
      ]);
    const first = await run();
    expect(first!.inventory.items[0].cveStatus).toBe("unknown");
    await run();
    expect(mockQueryOsv).toHaveBeenCalledTimes(2);
  });
});

describe("the verdict cache", () => {
  it("is reused across hosts: one lookup answers nginx 1.18.0 for every site", async () => {
    const fetchMock = stubNvd(() => json(recorded("nvd/nginx-f5-1.18.0.json")));
    const a = await correlateDetections("https://one.example.com", [
      detection({ name: "nginx" }),
    ]);
    const b = await correlateDetections("https://two.example.org", [
      detection({ name: "nginx" }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(b!.findings).toHaveLength(1);
    // The finding is still keyed by host, so each site keeps its own id.
    expect(b!.findings[0].id).not.toBe(a!.findings[0].id);
  });

  it("is reused within a host for the same finding id across paths", async () => {
    stubNvd(() => json(recorded("nvd/nginx-f5-1.18.0.json")));
    const a = await correlateDetections("https://example.com/a", [
      detection({ name: "nginx" }),
    ]);
    const b = await correlateDetections("https://example.com/b", [
      detection({ name: "nginx" }),
    ]);
    expect(a!.findings[0].id).toBe(b!.findings[0].id);
  });

  it("does not share an entry between versions of one product", async () => {
    const fetchMock = stubNvd(() => json(nvdPage(0, 0)));
    await correlateDetections("https://example.com", [
      detection({ name: "nginx", version: "1.18.0" }),
    ]);
    await correlateDetections("https://example.com", [
      detection({ name: "nginx", version: "1.20.0" }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not cache an unknown, so the next scan asks again", async () => {
    const fetchMock = stubNvd(() => new Response("no", { status: 503 }));
    await correlateDetections("https://example.com", [
      detection({ name: "nginx" }),
    ]);
    await correlateDetections("https://example.com", [
      detection({ name: "nginx" }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("a distro-patched banner", () => {
  it("keeps the CVE ids but caps severity at medium and confidence at 50", async () => {
    stubNvd(() => json(nvdPage(3, 3, 9.8)));
    const result = await correlateDetections("https://example.com", [
      detection({
        name: "Apache HTTP Server",
        version: "2.4.41",
        patchedBy: "Ubuntu",
      }),
    ]);
    const finding = result!.findings[0];
    expect(finding.severity).toBe("medium");
    expect(finding.confidence).toBe(50);
    expect(finding.cveIds).toEqual([
      "CVE-2020-1000",
      "CVE-2020-1001",
      "CVE-2020-1002",
    ]);
    expect(finding.title).toContain("Ubuntu");
    expect(finding.explanation).toContain("security tracker");
    expect(result!.inventory.items[0].cve?.severity).toBe("medium");
  });

  it("leaves a lower severity alone", async () => {
    stubNvd(() => json(nvdPage(1, 1, 2.0)));
    const result = await correlateDetections("https://example.com", [
      detection({ name: "nginx", patchedBy: "Debian" }),
    ]);
    expect(result!.findings[0].severity).toBe("low");
  });

  it("does not cap a plain banner: nginx 1.18.0 with no distro tag keeps full severity and confidence", async () => {
    stubNvd(() => json(nvdPage(2, 2, 9.8)));
    const result = await correlateDetections("https://example.com", [
      detection({ name: "nginx" }),
    ]);
    expect(result!.findings[0].severity).toBe("critical");
    expect(result!.findings[0].confidence).toBe(80);
  });

  it("serves the cached upstream answer capped for one host and full for another", async () => {
    const fetchMock = stubNvd(() => json(nvdPage(2, 2, 9.8)));
    const patched = await correlateDetections("https://one.example.com", [
      detection({ name: "nginx", patchedBy: "Ubuntu" }),
    ]);
    const plain = await correlateDetections("https://two.example.org", [
      detection({ name: "nginx" }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(patched!.findings[0].severity).toBe("medium");
    expect(plain!.findings[0].severity).toBe("critical");
  });
});

describe("the lookup cap", () => {
  it("makes eight lookups, lists the ninth as unknown and logs the cap", async () => {
    const fetchMock = stubNvd(() => json(nvdPage(0, 0)));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await correlateDetections("https://example.com", [
      detection({ name: "nginx", version: "1.0.0" }),
      detection({ name: "Apache HTTP Server", version: "2.4.0" }),
      detection({ name: "Apache Tomcat", version: "9.0.0" }),
      detection({ name: "OpenSSL", version: "1.1.1" }),
      detection({ name: "PHP", version: "8.0.0" }),
      detection({ name: "TYPO3", version: "9.5.0" }),
      detection({ name: "WordPress", version: "6.0.0" }),
      detection({ name: "Drupal", version: "9.0.0" }),
      detection({ name: "gunicorn", version: "20.0.0" }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(8);
    expect(mockQueryOsv).not.toHaveBeenCalled();
    const unknown = result!.inventory.items.filter(
      (e) => e.cveStatus === "unknown",
    );
    expect(unknown.map((e) => e.name)).toEqual(["gunicorn"]);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining("lookup cap"),
    );
  });
});

describe("the host guard", () => {
  it("skips the lookups for a raw IP but still lists the inventory", async () => {
    const fetchMock = stubNvd(() => json(nvdPage(1, 1)));
    const result = await correlateDetections("https://93.184.216.34/", [
      detection({ name: "nginx" }),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result!.findings).toEqual([]);
    expect(result!.inventory.items[0]).toMatchObject({
      name: "nginx",
      version: "1.18.0",
    });
    expect(result!.inventory.items[0].cveStatus).toBeUndefined();
  });

  it("skips the lookups for a private hostname", async () => {
    const fetchMock = stubNvd(() => json(nvdPage(1, 1)));
    const result = await correlateDetections("http://localhost/", [
      detection({ name: "nginx" }),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result!.findings).toEqual([]);
  });

  it("marks everything unknown when the scan was cancelled, without a request", async () => {
    const fetchMock = stubNvd(() => json(nvdPage(1, 1)));
    const controller = new AbortController();
    controller.abort();
    const result = await correlateDetections(
      "https://example.com",
      [detection({ name: "nginx" })],
      controller.signal,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result!.inventory.items[0].cveStatus).toBe("unknown");
  });

  it("returns null for an empty inventory", async () => {
    expect(await correlateDetections("https://example.com", [])).toBeNull();
  });
});
