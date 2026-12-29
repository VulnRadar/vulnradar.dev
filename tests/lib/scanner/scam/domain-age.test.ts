import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const safeFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/scanner/safe-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scanner/safe-fetch")>()),
  safeFetch,
}));

import {
  __resetDomainAgeForTests,
  domainAge,
} from "@/lib/scanner/scam/domain-age";

const LIST = {
  services: [
    [["example"], ["https://rdap.registry.example/v1"]],
    [["uk"], ["https://rdap.uk-registry.example/"]],
    [["zip"], ["http://rdap.plain.example/"]],
    [["mov"], ["https://user:pass@rdap.odd.example/"]],
    [["de"], ["https://rdap.de-registry.example/"]],
    "not a service",
  ],
};
const REGISTERED = "2026-12-04T10:00:00Z";
const answer = (events: unknown, ldhName?: string) =>
  Response.json({ ldhName, events });
const registered = () =>
  answer([
    { eventAction: "expiration", eventDate: "2027-12-04T10:00:00Z" },
    { eventAction: "registration", eventDate: REGISTERED },
  ]);

let registry: (url: string) => Response | Promise<Response>;
let list: () => Response;
const asked = () => safeFetch.mock.calls.map(([url]) => String(url));

beforeEach(() => {
  __resetDomainAgeForTests();
  vi.useFakeTimers({ now: new Date("2026-12-29T00:00:00Z"), toFake: ["Date"] });
  list = () => Response.json(LIST);
  registry = registered;
  safeFetch
    .mockReset()
    .mockImplementation(async (url: string) =>
      url.startsWith("https://data.iana.org/") ? list() : registry(url),
    );
});
afterEach(() => vi.useRealTimers());

const FAILED = { notChecked: "ageFailed" };

describe("domainAge", () => {
  it("asks the registry about the registrable domain only, once", async () => {
    const age = { registeredAt: new Date(REGISTERED).toISOString() };
    expect(await domainAge("pay.shop.example")).toEqual(age);
    expect(await domainAge("shop.example.")).toEqual(age);
    expect(asked()).toEqual([
      "https://data.iana.org/rdap/dns.json",
      "https://rdap.registry.example/v1/domain/shop.example",
    ]);
    // Kept to the registry's own host, so a redirect elsewhere is refused.
    expect(safeFetch.mock.calls[1]![2]).toEqual(["rdap.registry.example"]);
  });

  it("asks nobody when the answer would mean nothing or is not allowed", async () => {
    expect(await domainAge("one-shop.vercel.app")).toEqual({
      notChecked: "ageSharedHost",
    });
    expect(await domainAge("bit.ly")).toEqual({ notChecked: "ageSharedHost" });
    expect(await domainAge("192.0.2.1")).toEqual({ notChecked: "ageNoDomain" });
    expect(await domainAge("shop.de")).toEqual({ notChecked: "ageNoRegistry" });
    expect(safeFetch).not.toHaveBeenCalled();
  });

  it("uses no registry address that is not plain https", async () => {
    for (const host of ["shop.zip", "shop.mov", "shop.nowhere"]) {
      expect(await domainAge(host)).toEqual({ notChecked: "ageNoRegistry" });
    }
    expect(asked()).toEqual(["https://data.iana.org/rdap/dns.json"]);
  });

  it.each<[string, () => Response | Promise<Response>]>([
    ["an error status", () => new Response("", { status: 500 })],
    ["not found", () => new Response("", { status: 404 })],
    ["a refused connection", () => Promise.reject(new Error("refused"))],
    ["something that is not JSON", () => new Response("<html>")],
    ["no events", () => answer(undefined)],
    ["no registration date", () => answer([{ eventAction: "expiration" }])],
    [
      "a date in the future",
      () => answer([{ eventAction: "registration", eventDate: "2099-01-01" }]),
    ],
    [
      "another domain's record",
      () =>
        answer(
          [{ eventAction: "registration", eventDate: REGISTERED }],
          "other.example",
        ),
    ],
    [
      "an answer that never ends",
      () => new Response(`{"x":"${"a".repeat(300 * 1024)}"}`),
    ],
  ])("says not checked for %s", async (_name, reply) => {
    registry = reply;
    expect(await domainAge("shop.example")).toEqual(FAILED);
  });

  it("says not checked when the list of registries cannot be read", async () => {
    list = () => new Response("", { status: 503 });
    expect(await domainAge("shop.example")).toEqual(FAILED);
    expect(asked()).toHaveLength(1);
  });

  it("stops asking a registry that said too many, for as long as it said", async () => {
    registry = () =>
      new Response("", { status: 429, headers: { "retry-after": "600" } });
    expect(await domainAge("a.example")).toEqual(FAILED);
    registry = registered;
    expect(await domainAge("b.example")).toEqual(FAILED);
    expect(asked()).toHaveLength(2);
    vi.setSystemTime(Date.now() + 601_000);
    expect(await domainAge("c.example")).toHaveProperty("registeredAt");
  });

  it("asks the UK registry at most once a second", async () => {
    expect(await domainAge("one.co.uk")).toHaveProperty("registeredAt");
    expect(await domainAge("two.co.uk")).toEqual(FAILED);
    vi.setSystemTime(Date.now() + 1_001);
    expect(await domainAge("three.co.uk")).toHaveProperty("registeredAt");
  });
});
