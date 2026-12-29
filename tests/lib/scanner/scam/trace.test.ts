import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const lookup = vi.hoisted(() => vi.fn());
vi.mock("dns/promises", () => ({ lookup }));

import {
  MAX_HOPS,
  followable,
  traceLink,
  type Trace,
} from "@/lib/scanner/scam/trace";

const PUBLIC = "93.184.216.34";
/** Names that resolve inward, whatever they are called. */
const INWARD: Record<string, string> = {
  "inward.example": "10.0.0.5",
  "metadata.example": "169.254.169.254",
  "loop6.example": "::1",
};

let chain: Record<string, Response | (() => Response)>;
const fetched = vi.fn();
const everywhere = async () => true;
const to = (location: string, status = 302) =>
  new Response(null, { status, headers: { location } });
const run = (url: string, allowed = everywhere): Promise<Trace> =>
  traceLink(new URL(url), allowed);

beforeEach(() => {
  chain = {};
  fetched.mockReset();
  lookup
    .mockReset()
    .mockImplementation(async (host: string) => [
      { address: INWARD[host] ?? PUBLIC, family: 4 },
    ]);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    fetched(url, init);
    const reply = chain[url];
    if (!reply) throw new TypeError("fetch failed");
    return typeof reply === "function" ? reply() : reply;
  });
});
afterEach(() => vi.unstubAllGlobals());
const urls = () => fetched.mock.calls.map(([url]) => url);

describe("traceLink", () => {
  it("follows a link across sites with one plain GET each", async () => {
    chain["https://short.example/x"] = to("https://track.example/c?t=1", 301);
    chain["https://track.example/c?t=1"] = to("/next");
    chain["https://track.example/next"] = to("http://shop.example/", 307);
    chain["http://shop.example/"] = new Response("<p>Hello</p>");
    const trace = await run("https://short.example/x");
    expect(trace.stopped).toBeNull();
    expect(trace.page?.body).toBe("<p>Hello</p>");
    expect(trace.hops.map((h) => [h.url.href, h.status])).toEqual([
      ["https://short.example/x", 301],
      ["https://track.example/c?t=1", 302],
      ["https://track.example/next", 307],
      ["http://shop.example/", 200],
    ]);
    for (const [, init] of fetched.mock.calls) {
      expect(init).toMatchObject({ method: "GET", redirect: "manual" });
      expect(init.body).toBeUndefined();
      // Pinned: the socket goes to the address that was approved.
      expect(init.dispatcher).toBeDefined();
    }
  });

  const REFUSED = [
    "http://127.0.0.1/",
    "http://[::1]/",
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.8/",
    "http://2130706433/",
    "http://localhost/",
    "http://intranet/",
    "https://inward.example/",
    "https://metadata.example/",
    "https://loop6.example/",
    "https://user:secret@shop.example/",
    "https://shop.example:8443/",
    "ftp://shop.example/",
    "file:///etc/passwd",
    "javascript:alert(1)",
  ];

  it.each(REFUSED)("never fetches %s as the first hop", async (url) => {
    const trace = await run(url);
    expect(trace).toMatchObject({ stopped: "refused", page: null });
    expect(fetched).not.toHaveBeenCalled();
  });

  it.each(REFUSED)("never fetches %s as a later hop", async (url) => {
    chain["https://a.example/"] = to("https://b.example/");
    chain["https://b.example/"] = to(url);
    const trace = await run("https://a.example/");
    expect(trace).toMatchObject({ stopped: "refused", page: null });
    expect(urls()).toEqual(["https://a.example/", "https://b.example/"]);
  });

  it("asks the block lists about every hop", async () => {
    chain["https://a.example/"] = to("https://blocked.example/");
    const trace = await run(
      "https://a.example/",
      (async (u: URL) =>
        u.hostname !== "blocked.example") as () => Promise<boolean>,
    );
    expect(trace.stopped).toBe("refused");
    expect(urls()).toEqual(["https://a.example/"]);
  });

  it("gives up on a chain that never ends", async () => {
    let n = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      fetched(url);
      return to(`https://a.example/${++n}`);
    });
    expect((await run("https://a.example/")).stopped).toBe("tooManyRedirects");
    expect(fetched).toHaveBeenCalledTimes(MAX_HOPS);
  });

  it("says unreachable when nothing answers", async () => {
    lookup.mockRejectedValue(new Error("ENOTFOUND"));
    expect((await run("https://gone.example/")).stopped).toBe("unreachable");
    expect(fetched).not.toHaveBeenCalled();
  });

  it("reads no more than its share of a huge page", async () => {
    chain["https://big.example/"] = new Response("a".repeat(2 * 1024 * 1024));
    const { page } = await run("https://big.example/");
    expect(page?.cut).toBe(true);
    expect(page!.body.length).toBeLessThan(700 * 1024);
  });

  it("refuses an address longer than any real link", () => {
    expect(followable(new URL(`https://a.example/${"x".repeat(5000)}`))).toBe(
      false,
    );
  });
});
