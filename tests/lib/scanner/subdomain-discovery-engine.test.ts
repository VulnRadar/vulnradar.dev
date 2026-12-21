/**
 * The subdomain discovery pipeline: passive sources, a DNS brute force, a DNS
 * filter and an HTTP reachability probe. Only the network edges are faked (the
 * global fetch the passive sources use, dns/promises, safeFetch and the
 * database), so the pipeline's own decisions run for real.
 *
 * What is pinned here is what the outside world sees. The passive sources are
 * third parties and get the discovery User-Agent; the reachability probe goes
 * to the scanned domain's own subdomains and names the scanner like every
 * other request to a scan target.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("dns/promises", () => {
  const resolve4 = vi.fn();
  const resolve6 = vi.fn();
  const resolveCname = vi.fn();
  return {
    default: { resolve4, resolve6, resolveCname },
    resolve4,
    resolve6,
    resolveCname,
  };
});

vi.mock("@/lib/database/db", () => ({
  default: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) },
}));

vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: vi.fn(async (key: string) =>
    key === "SUBDOMAIN_DISCOVERY_HTTP_CONCURRENCY" ? 5 : 24,
  ),
}));

vi.mock("@/lib/scanner/safe-fetch", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/scanner/safe-fetch")>();
  return {
    safeFetch: vi.fn(),
    validateScanTarget: vi.fn(async () => ({
      safe: true,
      resolvedIp: "93.184.216.34",
    })),
    pinToResolvedIp: actual.pinToResolvedIp,
    PinnedDispatcher: actual.PinnedDispatcher,
  };
});

// The blocklist, asked per discovered name. Allows everything unless a test
// says otherwise.
const mockCheckAccessRules = vi.fn();
vi.mock("@/lib/scanner/access-rules", () => ({
  checkAccessRules: (...args: unknown[]) => mockCheckAccessRules(...args),
}));

import dns from "dns/promises";
import { PinnedDispatcher, safeFetch } from "@/lib/scanner/safe-fetch";
import { discoverSubdomainsForRoot } from "@/lib/scanner/subdomain-discovery-engine";
import {
  SCANNER_UA,
  SCANNER_UA_DISCOVERY,
  SCANNER_UA_PRODUCT,
} from "@/lib/scanner/user-agent";
import { userAgentOf } from "./_user-agent-of";

const dnsMock = vi.mocked(dns);
const safeFetchMock = vi.mocked(safeFetch);
const fetchMock = vi.fn();

const RESOLVABLE = new Set(["api.example.com", "www.example.com"]);

function noRecord() {
  return Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
}

beforeEach(() => {
  mockCheckAccessRules.mockReset();
  mockCheckAccessRules.mockResolvedValue({ allowed: true });
  fetchMock.mockReset();
  safeFetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);

  // crt.sh knows api.example.com; every other passive source has nothing.
  fetchMock.mockImplementation(async (url: string) =>
    String(url).startsWith("https://crt.sh/")
      ? new Response(
          JSON.stringify([
            { common_name: "api.example.com", name_value: "api.example.com" },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      : new Response("", { status: 404 }),
  );

  dnsMock.resolve4.mockReset();
  dnsMock.resolve4.mockImplementation((async (name: string) => {
    if (RESOLVABLE.has(name)) return ["93.184.216.34"];
    throw noRecord();
  }) as never);
  dnsMock.resolve6.mockReset();
  dnsMock.resolve6.mockRejectedValue(noRecord());
  dnsMock.resolveCname.mockReset();
  dnsMock.resolveCname.mockRejectedValue(noRecord());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("discoverSubdomainsForRoot", () => {
  it("probes each subdomain that has DNS over https, falling back to http", async () => {
    safeFetchMock.mockImplementation((async (url: string) => {
      // api answers on https; www only on plain http.
      if (url === "https://api.example.com")
        return new Response(null, { status: 200 });
      if (url === "http://www.example.com")
        return new Response(null, { status: 301 });
      throw new Error("connection refused");
    }) as never);

    const result = await discoverSubdomainsForRoot("example.com");

    const probed = safeFetchMock.mock.calls.map(([url]) => String(url));
    expect(probed).toEqual(
      expect.arrayContaining([
        "https://api.example.com",
        "https://www.example.com",
        "http://www.example.com",
      ]),
    );
    expect(probed).not.toContain("http://api.example.com");

    const byName = Object.fromEntries(
      result.subdomains.map((s) => [s.subdomain, s]),
    );
    expect(byName["api.example.com"]).toMatchObject({
      reachable: true,
      statusCode: 200,
    });
    expect(byName["www.example.com"]).toMatchObject({
      reachable: true,
      statusCode: 301,
    });
    expect(result.sources?.["crt.sh"]).toBe(1);
  });

  it("names the scanner in the User-Agent of every reachability request", async () => {
    safeFetchMock.mockImplementation((async (url: string) => {
      if (url.startsWith("https://")) throw new Error("tls handshake failed");
      return new Response(null, { status: 200 });
    }) as never);

    await discoverSubdomainsForRoot("example.com");

    // Both the https attempt and the http fallback, for both subdomains.
    expect(safeFetchMock).toHaveBeenCalledTimes(4);
    for (const [, init] of safeFetchMock.mock.calls) {
      expect(init?.method).toBe("HEAD");
      expect(userAgentOf(init)).toBe(SCANNER_UA);
    }
    expect(SCANNER_UA).toContain(SCANNER_UA_PRODUCT);
  });

  it("asks the passive sources as the discovery client, not as the scan", async () => {
    safeFetchMock.mockResolvedValue(new Response(null, { status: 200 }));

    await discoverSubdomainsForRoot("example.com");

    expect(fetchMock).toHaveBeenCalled();
    for (const [, init] of fetchMock.mock.calls) {
      expect(userAgentOf(init)).toBe(SCANNER_UA_DISCOVERY);
    }
    expect(SCANNER_UA_DISCOVERY).toContain(SCANNER_UA_PRODUCT);
  });

  it("connects each passive source to the address its check approved", async () => {
    safeFetchMock.mockResolvedValue(new Response(null, { status: 200 }));

    await discoverSubdomainsForRoot("example.com");

    expect(fetchMock).toHaveBeenCalled();
    for (const [url, init] of fetchMock.mock.calls) {
      const dispatcher = (init as { dispatcher?: unknown }).dispatcher;
      expect(dispatcher).toBeInstanceOf(PinnedDispatcher);
      expect((dispatcher as PinnedDispatcher).address).toBe("93.184.216.34");
      expect((dispatcher as PinnedDispatcher).hostname).toBe(
        new URL(String(url)).hostname,
      );
    }
  });

  it("does not probe a name that has no DNS record", async () => {
    safeFetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    await discoverSubdomainsForRoot("example.com");

    const probedHosts = safeFetchMock.mock.calls.map(
      ([url]) => new URL(String(url)).hostname,
    );
    for (const host of probedHosts) expect(RESOLVABLE.has(host)).toBe(true);
  });

  it("sends one probe, not one per label, to the server behind a wildcard record", async () => {
    // `*.wild.example A <someone's server>` makes every brute-force prefix
    // resolve. Each one used to get its own HEAD, several hundred requests at
    // a server the zone's owner need have nothing to do with.
    const WILDCARD_IP = "93.184.216.40";
    fetchMock.mockImplementation(async (url: string) =>
      String(url).startsWith("https://crt.sh/")
        ? new Response(
            JSON.stringify([
              { name_value: "api.wild.example" },
              { name_value: "shop.wild.example" },
              { name_value: "real.wild.example" },
            ]),
            { status: 200, headers: { "content-type": "application/json" } },
          )
        : new Response("", { status: 404 }),
    );
    dnsMock.resolve4.mockImplementation((async (name: string) =>
      name === "real.wild.example"
        ? ["93.184.216.41"]
        : [WILDCARD_IP]) as never);
    safeFetchMock.mockResolvedValue(new Response(null, { status: 200 }));

    const result = await discoverSubdomainsForRoot("wild.example");

    const probedHosts = new Set(
      safeFetchMock.mock.calls.map(([url]) => new URL(String(url)).hostname),
    );
    // The wildcard's server once, and the name with its own server.
    expect(probedHosts.size).toBe(2);
    expect(probedHosts).toContain("real.wild.example");
    expect(safeFetchMock.mock.calls.length).toBeLessThanOrEqual(4);
    // A prefix that only found the wildcard is not a finding.
    const names = result.subdomains.map((s) => s.subdomain);
    expect(names).not.toContain("www.wild.example");
    expect(names).not.toContain("staging.wild.example");
    expect(result.sources?.["brute-force"]).toBe(0);
    // The names the passive sources did report stay listed, with the shared
    // probe's answer.
    const byName = Object.fromEntries(
      result.subdomains.map((s) => [s.subdomain, s]),
    );
    expect(byName["api.wild.example"].reachable).toBe(true);
    expect(byName["shop.wild.example"].reachable).toBe(true);
  });

  it("does not probe a discovered subdomain the blocklist covers", async () => {
    // The owner of www.example.com blocked it. Someone discovering
    // example.com must not send it requests anyway.
    mockCheckAccessRules.mockImplementation(async (url: string) =>
      new URL(url).hostname === "www.example.com"
        ? { allowed: false, refusal: "BLOCKED_BY_OWNER" }
        : { allowed: true },
    );
    safeFetchMock.mockResolvedValue(new Response(null, { status: 200 }));

    const result = await discoverSubdomainsForRoot("example.com");

    const probedHosts = safeFetchMock.mock.calls.map(
      ([url]) => new URL(String(url)).hostname,
    );
    expect(probedHosts).toContain("api.example.com");
    expect(probedHosts).not.toContain("www.example.com");
    const www = result.subdomains.find(
      (s) => s.subdomain === "www.example.com",
    );
    expect(www?.reachable).toBe(false);
    // Checked with the addresses discovery already resolved, not a new lookup.
    expect(mockCheckAccessRules).toHaveBeenCalledWith(
      "https://www.example.com",
      {
        resolvedAddresses: ["93.184.216.34"],
      },
    );
  });
});
