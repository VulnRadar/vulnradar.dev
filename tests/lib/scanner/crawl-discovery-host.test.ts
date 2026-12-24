import { describe, it, expect, vi, beforeEach } from "vitest";

const mockSafeFetch = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", () => ({
  safeFetch: (...args: unknown[]) => mockSafeFetch(...args),
}));

import {
  normalizeHost,
  isSameHost,
  landedPageUrl,
  discoverPages,
  collectSitemapUrls,
} from "@/lib/scanner/crawl-discovery";
import { SCANNER_UA_PRODUCT } from "@/lib/scanner/user-agent";

/**
 * A response that reports `finalUrl` as where it landed. `Response.url` is a
 * prototype getter that is empty on a constructed Response, so it is defined
 * on the instance the way safeFetch's real responses carry it.
 */
function reply(body: string, finalUrl: string, init: ResponseInit = {}) {
  const response = new Response(body, {
    status: 200,
    headers: { "content-type": "text/html" },
    ...init,
  });
  Object.defineProperty(response, "url", { value: finalUrl });
  return response;
}

const SETTINGS = { maxPages: 10, fetchTimeoutMs: 1000, maxBodySize: 100_000 };

beforeEach(() => {
  mockSafeFetch.mockReset();
});

describe("normalizeHost", () => {
  it("lower-cases, and drops the root-label dot and IPv6 brackets", () => {
    expect(normalizeHost("EXAMPLE.com.")).toBe("example.com");
    expect(normalizeHost("[::1]")).toBe("::1");
    expect(normalizeHost("example.com")).toBe("example.com");
  });
});

describe("isSameHost", () => {
  it("compares by normalised host, so a trailing dot is still the same site", () => {
    expect(isSameHost("https://example.com./about", "example.com")).toBe(true);
    expect(isSameHost("https://example.com/about", "example.com.")).toBe(true);
  });

  it("does not fold www into the apex: those are different hosts to the crawl", () => {
    expect(isSameHost("https://www.example.com/", "example.com")).toBe(false);
  });

  it("is false for another host, a bare IP, or something that is not a URL", () => {
    expect(isSameHost("https://evil.test/", "example.com")).toBe(false);
    expect(isSameHost("http://93.184.216.34/", "example.com")).toBe(false);
    expect(isSameHost("not a url", "example.com")).toBe(false);
  });
});

describe("landedPageUrl", () => {
  it("says nothing when the fetch ended where it started", () => {
    expect(
      landedPageUrl("https://example.com/about", "https://example.com/about"),
    ).toBeUndefined();
  });

  it("does not call the same page spelled two ways a redirect", () => {
    expect(
      landedPageUrl("https://example.com", "https://example.com/"),
    ).toBeUndefined();
    expect(
      landedPageUrl("https://example.com/about", "https://example.com/about/"),
    ).toBeUndefined();
  });

  it("reports a same-host redirect to another page", () => {
    expect(
      landedPageUrl("https://example.com/old", "https://example.com/new"),
    ).toBe("https://example.com/new");
  });

  it("reports a www redirect, which is a real hop safeFetch allows", () => {
    expect(
      landedPageUrl("https://example.com/", "https://www.example.com/"),
    ).toBe("https://www.example.com/");
  });

  it("ignores the resolved IP a plain-http fetch is pinned to", () => {
    // safeFetch connects to the IP and names the host only in the Host header,
    // so the response can report http://<ip>/ for a request that named a host.
    expect(
      landedPageUrl("http://example.com/about", "http://93.184.216.34/about"),
    ).toBeUndefined();
    expect(
      landedPageUrl("http://example.com/", "http://[2606:2800:220:1::1]/"),
    ).toBeUndefined();
  });

  it("still reports a redirect when the request itself named an IP", () => {
    expect(landedPageUrl("http://10.0.0.1/a", "http://10.0.0.1/b")).toBe(
      "http://10.0.0.1/b",
    );
  });

  it("says nothing for an empty or unparseable landing", () => {
    expect(landedPageUrl("https://example.com/", "")).toBeUndefined();
    expect(landedPageUrl("https://example.com/", undefined)).toBeUndefined();
    expect(landedPageUrl("https://example.com/", "not a url")).toBeUndefined();
  });
});

describe("discoverPages: the host a response reports", () => {
  it("follows a page's links when the response spells the entry host with a trailing dot", async () => {
    mockSafeFetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/robots.txt") || url.endsWith("/sitemap.xml")) {
        return reply("", url, { status: 404 });
      }
      return reply(
        '<a href="https://example.com/about">About</a>',
        url.replace("example.com", "example.com."),
      );
    });

    const pages = await discoverPages("https://example.com/", SETTINGS);

    expect(pages).toContain("https://example.com/about");
    // The spelling the response used never becomes a page of its own.
    expect(pages.some((p) => p.includes("example.com."))).toBe(false);
  });

  it("resolves a relative link against the entry host, not the response's spelling", async () => {
    mockSafeFetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/robots.txt") || url.endsWith("/sitemap.xml")) {
        return reply("", url, { status: 404 });
      }
      return reply(
        '<a href="/pricing">Pricing</a>',
        url.replace("example.com", "example.com."),
      );
    });

    const pages = await discoverPages("https://example.com/", SETTINGS);

    expect(pages).toContain("https://example.com/pricing");
  });

  it("still refuses a response that landed on another host", async () => {
    mockSafeFetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/robots.txt") || url.endsWith("/sitemap.xml")) {
        return reply("", url, { status: 404 });
      }
      return reply(
        '<a href="https://example.com/about">About</a>',
        "https://evil.test/",
      );
    });

    const pages = await discoverPages("https://example.com/", SETTINGS);

    expect(pages).toEqual(["https://example.com/"]);
  });
});

describe("collectSitemapUrls: the host a response reports", () => {
  it("reads a sitemap whose response spells the entry host with a trailing dot", async () => {
    mockSafeFetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/sitemap.xml")) {
        return reply(
          "<urlset><url><loc>/pricing</loc></url><url><loc>https://example.com/docs</loc></url></urlset>",
          "https://example.com./sitemap.xml",
          { headers: { "content-type": "application/xml" } },
        );
      }
      return reply("", url, { status: 404 });
    });

    const urls = await collectSitemapUrls("https://example.com/", SETTINGS);

    // A relative <loc> resolves against the entry host as well.
    expect(urls).toEqual([
      "https://example.com/pricing",
      "https://example.com/docs",
    ]);
  });
});

describe("discoverPages: the start page's spelling", () => {
  it.each([
    [
      "a trailing slash",
      "https://example.com/blog/",
      "https://example.com/blog",
    ],
    ["a fragment", "https://example.com/blog#top", "https://example.com/blog"],
    ["a bare root", "https://example.com", "https://example.com/"],
  ])("lists a start URL with %s once", async (_label, start, canonical) => {
    // A link back to the start page is canonicalised on the way in, so the raw
    // start spelling listed beside it was the same page twice: scanned,
    // charged and saved twice.
    mockSafeFetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/robots.txt") || url.endsWith("/sitemap.xml")) {
        return reply("", url, { status: 404 });
      }
      return reply(
        '<a href="/blog/">Blog</a><a href="/blog">Blog</a><a href="/blog#x">Blog</a><a href="/about">About</a>',
        url,
      );
    });

    const pages = await discoverPages(start, SETTINGS);

    expect(pages[0]).toBe(canonical);
    expect(new Set(pages).size).toBe(pages.length);
    expect(pages).toContain("https://example.com/about");
  });

  it("sends the crawler User-Agent built from the scanner's product token", async () => {
    mockSafeFetch.mockImplementation(async (url: string) =>
      reply("", url, { status: 404 }),
    );
    await discoverPages("https://example.com/", SETTINGS);
    const sent = mockSafeFetch.mock.calls.map(
      ([, init]) =>
        new Headers((init as RequestInit).headers).get("user-agent") ?? "",
    );
    expect(sent.length).toBeGreaterThan(0);
    for (const ua of sent) expect(ua).toBe(`${SCANNER_UA_PRODUCT} (Crawler)`);
  });
});

describe("discoverPages: one page per page", () => {
  const site = (pages: Record<string, () => Response>) =>
    mockSafeFetch.mockImplementation(async (url: string) => {
      const { pathname } = new URL(url);
      return (
        pages[pathname]?.() ?? new Response("", { status: 404, headers: {} })
      );
    });

  it("lists a login page once, whatever address it sends people back to", async () => {
    site({
      "/": () =>
        reply(
          `<a href="/login?redirect=%2Fcompare">a</a>
           <a href="/login?redirect=/history">b</a>
           <a href="/login?returnTo=https%3A%2F%2Fexample.com%2Fdocs">c</a>
           <a href="/blog?next=2">page two</a>
           <a href="/blog?page=3">page three</a>`,
          "https://example.com/",
        ),
    });
    expect(await discoverPages("https://example.com/", SETTINGS)).toEqual([
      "https://example.com/",
      "https://example.com/login",
      "https://example.com/blog?next=2",
      "https://example.com/blog?page=3",
    ]);
  });

  it("lists where a page redirects to, not the address that only redirects", async () => {
    const login = () =>
      reply("<p>Sign in</p>", "https://example.com/login?redirect=%2Fx");
    site({
      "/": () =>
        reply(
          '<a href="/dashboard">a</a><a href="/history">b</a><a href="/docs">c</a>',
          "https://example.com/",
        ),
      "/dashboard": login,
      "/history": login,
      "/docs": () => reply("<p>Docs</p>", "https://example.com/docs"),
    });
    expect(
      (await discoverPages("https://example.com/", SETTINGS)).sort(),
    ).toEqual([
      "https://example.com/",
      "https://example.com/docs",
      "https://example.com/login",
    ]);
  });

  it("keeps the start page when it redirects", async () => {
    site({ "/": () => reply("<p>Hi</p>", "https://example.com/en") });
    expect(await discoverPages("https://example.com/", SETTINGS)).toEqual([
      "https://example.com/",
      "https://example.com/en",
    ]);
  });
});

describe("discoverPages: what a link's address means", () => {
  /** A site whose home page is `body` and whose sitemap lists `locs`. */
  function site(body: string, locs: string[] = []) {
    mockSafeFetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/robots.txt")) return reply("", url, { status: 404 });
      if (url.endsWith("/sitemap.xml")) {
        return reply(
          `<urlset>${locs.map((l) => `<url><loc>${l}</loc></url>`).join("")}</urlset>`,
          url,
        );
      }
      return reply(url === "https://example.com/" ? body : "", url);
    });
    return discoverPages("https://example.com/", SETTINGS);
  }

  it.each(["&amp;", "&#38;", "&#038;", "&#x26;", "&#X26;", "&"])(
    "reads %s in an href as an ampersand",
    async (amp) => {
      const pages = await site(
        `<a href="/register?tier=budget${amp}plan=X">Buy</a>`,
      );
      expect(pages).toEqual([
        "https://example.com/",
        "https://example.com/register?tier=budget&plan=X",
      ]);
    },
  );

  it("decodes once, so an escaped entity stays part of the address", async () => {
    const pages = await site('<a href="/s?q=a&amp;amp;b">Search</a>');
    expect(pages).toContain("https://example.com/s?q=a&amp;b");
  });

  it("decodes a numeric ampersand in a sitemap too", async () => {
    const pages = await site("", ["https://example.com/p?a=1&#38;b=2"]);
    expect(pages).toContain("https://example.com/p?a=1&b=2");
  });

  it("does not follow a script link hidden behind an entity", async () => {
    const pages = await site('<a href="javascript&#58;alert(1)">x</a>');
    expect(pages).toEqual(["https://example.com/"]);
  });

  it("leaves Cloudflare's own /cdn-cgi/ paths out, linked, listed or redirected to", async () => {
    const pages = await site(
      '<a href="/cdn-cgi/l/email-protection">[email&nbsp;protected]</a>' +
        '<a href="/about">About</a><a href="/blog/cdn-cgi/notes">Post</a>',
      ["https://example.com/cdn-cgi/l/email-protection"],
    );
    expect(pages).toEqual([
      "https://example.com/",
      "https://example.com/about",
      "https://example.com/blog/cdn-cgi/notes",
    ]);

    mockSafeFetch.mockImplementation(async (url: string) => {
      if (/robots|sitemap/.test(url)) return reply("", url, { status: 404 });
      return url === "https://example.com/"
        ? reply('<a href="/members">Members</a>', url)
        : reply("", "https://example.com/cdn-cgi/access/login");
    });
    expect(await discoverPages("https://example.com/", SETTINGS)).toEqual([
      "https://example.com/",
    ]);
  });
});
