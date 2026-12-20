import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchKev, parseKevCatalog } from "@/lib/check-research/sources/kev";
import {
  type Call,
  expectAllowListed,
  fixture,
  json,
  stubFetch,
} from "./_fake-sources";

let calls: Call[] = [];

afterEach(() => {
  expectAllowListed(calls);
  vi.unstubAllGlobals();
});

describe("parseKevCatalog", () => {
  it("reads the recorded catalog into the fields research uses", () => {
    const entries = parseKevCatalog(fixture("kev/catalog.json"));
    expect(entries?.size).toBe(7);
    expect(entries?.get("CVE-2021-41773")).toEqual({
      cveId: "CVE-2021-41773",
      vendorProject: "Apache",
      product: "HTTP Server",
      dateAdded: "2021-11-03",
      ransomware: true,
      cwes: ["CWE-22"],
    });
    expect(entries?.get("CVE-2020-11023")?.ransomware).toBe(false);
  });

  it("drops a malformed entry and keeps the rest", () => {
    const entries = parseKevCatalog({
      vulnerabilities: [
        { cveID: "CVE-2024-4577", vendorProject: "PHP Group", product: "PHP" },
        {
          cveID: "not-a-cve",
          vendorProject: "x",
          product: "y",
          dateAdded: "2024-06-12",
          knownRansomwareCampaignUse: "Known",
        },
        {
          cveID: "CVE-2014-0160",
          vendorProject: "OpenSSL",
          product: "Open\u202eSSL\u{e0041}",
          dateAdded: "2022-05-04",
          knownRansomwareCampaignUse: "Unknown",
          cwes: ["CWE-125", "<b>"],
        },
      ],
    });
    expect([...(entries?.keys() ?? [])]).toEqual(["CVE-2014-0160"]);
    expect(entries?.get("CVE-2014-0160")).toMatchObject({
      product: "OpenSSL",
      cwes: ["CWE-125"],
    });
  });

  it("refuses a body that is not a catalog", () => {
    expect(parseKevCatalog({ vulns: [] })).toBeNull();
    expect(parseKevCatalog(null)).toBeNull();
  });
});

describe("fetchKev", () => {
  it("is ok with the catalog", async () => {
    calls = stubFetch(() => json(fixture("kev/catalog.json")));
    const res = await fetchKev();
    expect(res.status).toBe("ok");
    expect(res.data.size).toBe(7);
  });

  it("fails with the reason when the feed is unreachable or malformed", async () => {
    calls = stubFetch(() => json({}, 503));
    expect(await fetchKev()).toEqual({
      status: "failed",
      error: "HTTP 503",
      data: new Map(),
    });
    calls = stubFetch(() => json({ title: "x" }));
    expect(await fetchKev()).toMatchObject({
      status: "failed",
      error: "catalog did not match its schema",
    });
  });
});
