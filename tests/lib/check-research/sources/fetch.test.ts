import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchSource,
  OSV_ID_PATTERN,
} from "@/lib/check-research/sources/fetch";
import { type Call, expectAllowListed, json, stubFetch } from "./_fake-sources";

let calls: Call[] = [];

beforeEach(() => {
  vi.stubEnv("NVD_API_KEY", "");
  calls = stubFetch(() => json({}));
});

afterEach(() => {
  expectAllowListed(calls);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("fetchSource URLs", () => {
  it("reads the KEV feed from its fixed address", async () => {
    await fetchSource({ source: "kev" });
    expect(calls[0].url).toBe(
      "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json",
    );
    expect(calls[0].init.method).toBe("GET");
  });

  it("keeps hostile NVD parameters inside the query string of the fixed URL", async () => {
    await fetchSource({
      source: "nvd",
      params: { virtualMatchString: "x&apiKey=1#@attacker.example/path" },
    });
    const url = new URL(calls[0].url);
    expect(url.origin).toBe("https://services.nvd.nist.gov");
    expect(url.pathname).toBe("/rest/json/cves/2.0");
    expect([...url.searchParams.keys()]).toEqual(["virtualMatchString"]);
    expect(url.searchParams.get("virtualMatchString")).toBe(
      "x&apiKey=1#@attacker.example/path",
    );
  });

  it("sends the NVD key as a header only when one is set", async () => {
    await fetchSource({ source: "nvd", params: {} });
    expect(calls[0].init.headers).not.toHaveProperty("apiKey");
    vi.stubEnv("NVD_API_KEY", "test-key");
    await fetchSource({ source: "nvd", params: {} });
    expect(calls[1].init.headers).toHaveProperty("apiKey", "test-key");
    // The OSV and KEV requests never carry it.
    await fetchSource({
      source: "osv-query",
      body: { package: { name: "jquery", ecosystem: "npm" } },
    });
    expect(calls[2].init.headers).not.toHaveProperty("apiKey");
  });

  it("posts an OSV query as a JSON body to the fixed query URL", async () => {
    await fetchSource({
      source: "osv-query",
      body: { package: { name: "jquery", ecosystem: "npm" }, page_token: "t" },
    });
    expect(calls[0].url).toBe("https://api.osv.dev/v1/query");
    expect(calls[0].init.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      package: { name: "jquery", ecosystem: "npm" },
      page_token: "t",
    });
  });

  it("names the scanner in its User-Agent and refuses redirects on every source", async () => {
    await fetchSource({ source: "kev" });
    await fetchSource({ source: "nvd", params: {} });
    await fetchSource({
      source: "osv-query",
      body: { package: { name: "a", ecosystem: "npm" } },
    });
    await fetchSource({ source: "osv-vuln", id: "GHSA-vxmc-5x29-h64v" });
    expect(calls).toHaveLength(4);
    for (const call of calls) {
      expect(call.init.redirect).toBe("error");
      expect(call.init.headers).toHaveProperty(
        "User-Agent",
        "VulnRadar/1.0 (Check Research)",
      );
    }
  });
});

describe("OSV advisory ids in a path", () => {
  it.each(["GHSA-vxmc-5x29-h64v", "PYSEC-2022-203", "CVE-2021-23017"])(
    "fetches %s under /v1/vulns/",
    async (id) => {
      await fetchSource({ source: "osv-vuln", id });
      expect(calls[0].url).toBe(`https://api.osv.dev/v1/vulns/${id}`);
    },
  );

  it.each([
    "../../v1/query",
    "GHSA-x/../../admin",
    "ghsa-vxmc-5x29-h64v",
    "https://attacker.example/",
    "GHSA-1",
    "GHSA-vxmc-5x29-h64v?x=1",
    `GHSA-${"a".repeat(61)}`,
    "",
  ])("refuses %j without a request", async (id) => {
    expect(OSV_ID_PATTERN.test(id)).toBe(false);
    const res = await fetchSource({ source: "osv-vuln", id });
    expect(res).toEqual({ ok: false, error: "advisory id refused" });
    expect(calls).toHaveLength(0);
  });
});

describe("fetchSource failures", () => {
  it("fails a redirect instead of following it", async () => {
    calls = stubFetch((call) => {
      if (call.init.redirect === "error") {
        throw new TypeError("fetch failed", {
          cause: new Error("unexpected redirect"),
        });
      }
      return new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/" },
      });
    });
    const res = await fetchSource({ source: "kev" });
    expect(res).toEqual({ ok: false, error: "unexpected redirect" });
    expect(calls).toHaveLength(1);
  });

  it("reports a 429 as rate limited", async () => {
    calls = stubFetch(() => json({}, 429));
    expect(await fetchSource({ source: "nvd", params: {} })).toEqual({
      ok: false,
      error: "HTTP 429 (rate limited)",
    });
  });

  it("refuses an answer that is not JSON", async () => {
    calls = stubFetch(
      () =>
        new Response("<html>maintenance</html>", {
          headers: { "content-type": "text/html" },
        }),
    );
    expect(await fetchSource({ source: "kev" })).toEqual({
      ok: false,
      error: "answer was not JSON",
    });
  });

  it("refuses a body over the source's bound", async () => {
    calls = stubFetch(
      () =>
        new Response(`"${"a".repeat(4 * 1024 * 1024)}"`, {
          headers: { "content-type": "application/json" },
        }),
    );
    const res = await fetchSource({
      source: "osv-query",
      body: { package: { name: "a", ecosystem: "npm" } },
    });
    expect(res).toEqual({ ok: false, error: "answer cut short or over 4 MB" });
  });

  it("turns a timeout or an unreachable host into a reason, never a throw", async () => {
    calls = stubFetch(() => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    expect(await fetchSource({ source: "kev" })).toEqual({
      ok: false,
      error: "timed out",
    });
    calls = stubFetch(() => {
      throw new TypeError("fetch failed", {
        cause: new Error("getaddrinfo ENOTFOUND www.cisa.gov"),
      });
    });
    expect(await fetchSource({ source: "kev" })).toEqual({
      ok: false,
      error: "getaddrinfo ENOTFOUND www.cisa.gov",
    });
  });

  it("refuses malformed JSON without throwing", async () => {
    calls = stubFetch(
      () =>
        new Response("{not json", {
          headers: { "content-type": "application/json" },
        }),
    );
    const res = await fetchSource({ source: "kev" });
    expect(res.ok).toBe(false);
  });
});
