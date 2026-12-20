import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResearchableProduct } from "@/lib/check-research/products";
import { collectAdvisories } from "@/lib/check-research/sources";
import {
  body,
  type Call,
  expectAllowListed,
  fixture,
  json,
  params,
  stubFetch,
} from "./_fake-sources";

const PRODUCTS: ResearchableProduct[] = [
  {
    key: "apache http server",
    name: "Apache HTTP Server",
    kind: "inventory",
    versionFrom: ["Server header"],
    nvd: { vendor: "apache", product: "http_server" },
  },
  {
    key: "jquery",
    name: "jQuery",
    kind: "library",
    versionFrom: ["script URL"],
    osv: { ecosystem: "npm", package: "jquery" },
  },
];

const NOW = new Date("2026-12-20T00:00:00.000Z");
const SINCE = new Date("2026-12-01T00:00:00.000Z");
const noSleep = () => Promise.resolve();

function healthy(call: Call): Response {
  if (call.url.startsWith("https://www.cisa.gov/")) {
    return json(fixture("kev/catalog.json"));
  }
  if (call.url.startsWith("https://services.nvd.nist.gov/")) {
    return params(call).get("virtualMatchString") ===
      "cpe:2.3:a:apache:http_server"
      ? json(fixture("nvd/apache-http-server-CVE-2021-41773.json"))
      : json({ totalResults: 0, vulnerabilities: [] });
  }
  return (body(call).package as { name: string }).name === "jquery"
    ? json(fixture("osv/jquery.json"))
    : json({});
}

let calls: Call[] = [];

beforeEach(() => {
  vi.stubEnv("NVD_API_KEY", "");
});

afterEach(() => {
  expectAllowListed(calls);
  calls = [];
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("collectAdvisories", () => {
  it("reads all three sources and marks the KEV-listed advisories", async () => {
    calls = stubFetch(healthy);
    const res = await collectAdvisories({
      products: PRODUCTS,
      since: SINCE,
      now: NOW,
      sleep: noSleep,
    });
    expect(res.sources).toEqual({
      "CISA KEV": { status: "ok", count: 7 },
      NVD: { status: "ok", count: 1 },
      "OSV (incl. GitHub advisories)": { status: "ok", count: 0 },
    });

    const all = await collectAdvisories({
      products: PRODUCTS,
      since: null,
      now: NOW,
      sleep: noSleep,
    });
    const byId = new Map(all.advisories.map((a) => [a.id, a]));
    expect(byId.get("CVE-2021-41773")?.kev).toEqual({
      dateAdded: "2021-11-03",
      ransomware: true,
    });
    expect(byId.get("GHSA-jpcq-cgw6-v4j6")?.kev).toEqual({
      dateAdded: "2025-01-23",
      ransomware: false,
    });
    expect(byId.get("GHSA-gxr4-xjj5-5px2")?.kev).toBeNull();
  });

  it("leaves the other sources' results when one is down", async () => {
    calls = stubFetch((call) =>
      call.url.startsWith("https://api.osv.dev/")
        ? json({}, 503)
        : healthy(call),
    );
    const res = await collectAdvisories({
      products: PRODUCTS,
      since: SINCE,
      now: NOW,
      sleep: noSleep,
    });
    expect(res.sources["OSV (incl. GitHub advisories)"]).toEqual({
      status: "failed",
      count: 0,
      error: "HTTP 503",
    });
    expect(res.sources.NVD).toEqual({ status: "ok", count: 1 });
    expect(res.advisories.map((a) => a.id)).toEqual(["CVE-2021-41773"]);
    expect(res.advisories[0].kev).not.toBeNull();
  });

  it("goes on without KEV when the catalog cannot be read", async () => {
    calls = stubFetch((call) =>
      call.url.startsWith("https://www.cisa.gov/")
        ? json({}, 500)
        : healthy(call),
    );
    const res = await collectAdvisories({
      products: PRODUCTS,
      since: null,
      now: NOW,
      sleep: noSleep,
    });
    expect(res.sources["CISA KEV"]).toEqual({
      status: "failed",
      count: 0,
      error: "HTTP 500",
    });
    expect(res.advisories.length).toBeGreaterThan(0);
    expect(res.advisories.every((a) => a.kev === null)).toBe(true);
  });

  it("never throws, even with no outbound internet at all", async () => {
    calls = stubFetch(() => {
      throw new TypeError("fetch failed", {
        cause: new Error("connect ENETUNREACH"),
      });
    });
    const res = await collectAdvisories({
      products: PRODUCTS,
      since: null,
      now: NOW,
      sleep: noSleep,
    });
    expect(res.advisories).toEqual([]);
    for (const report of Object.values(res.sources)) {
      expect(report).toEqual({
        status: "failed",
        count: 0,
        error: "connect ENETUNREACH",
      });
    }
  });
});
