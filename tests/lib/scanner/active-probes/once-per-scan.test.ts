/**
 * A form repeated across the pages of one scan is sent once per form test, not
 * once per page. Runs the real branch wiring (async-checks) with one proof for
 * two pages, which is what a crawl does.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ProvenTarget } from "@/lib/domains/target-proof";

const mockSafeFetch = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scanner/safe-fetch")>()),
  safeFetch: (...args: unknown[]) => mockSafeFetch(...args),
  validateScanTarget: async () => ({ safe: true }),
}));
vi.mock("@/lib/domains/target-proof", () => ({
  onProvenTarget: (proof: unknown, _url: string, fn: (p: unknown) => unknown) =>
    fn(proof),
}));
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: async () => 30_000,
  getSettings: async () => ({}),
}));

const { runAsyncChecksDetailed } = await import("@/lib/scanner/async-checks");

const form = (action: string, field: string) =>
  `<form action="${action}" method="post"><input name="${field}"></form>`;

let pages: Record<string, string>;
let posts: string[];
let failPosts: number;

beforeEach(() => {
  posts = [];
  failPosts = 0;
  mockSafeFetch.mockReset();
  mockSafeFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method !== "POST")
      return new Response(pages[new URL(url).pathname], {
        headers: { "content-type": "text/html" },
      });
    posts.push(new URL(url).pathname);
    if (failPosts-- > 0) throw new Error("timed out");
    return new Response("<p>ok</p>");
  });
});

const newScan = () => ({ testedForms: new Set<string>() }) as ProvenTarget;

async function scanPage(path: string, proof: ProvenTarget, probes = ALL) {
  const result = await runAsyncChecksDetailed(
    `https://example.com${path}`,
    probes,
    undefined,
    undefined,
    "page",
    proof,
  );
  return result.incomplete;
}

const ALL = ["xss", "sqli", "ssti", "command-injection"].map(
  (id) => `active-probes:${id}`,
);

describe("form tests across the pages of one scan", () => {
  it("sends a form two pages share once for each form test", async () => {
    pages = {
      "/a": form("/contact?from=a", "message"),
      "/b": form("/contact?from=b", "message"),
    };
    const scan = newScan();
    await scanPage("/a", scan);
    await scanPage("/b", scan);
    expect(posts).toHaveLength(4);
  });

  it("still sends a different form a later page shows", async () => {
    pages = {
      "/a": form("/contact", "message"),
      "/b": form("/contact", "message") + form("/comment", "text"),
    };
    const scan = newScan();
    await scanPage("/a", scan, [ALL[0]]);
    await scanPage("/b", scan, [ALL[0]]);
    expect(posts).toEqual(["/contact", "/comment"]);
  });

  it("does not send an unanswered form again, since the message may have arrived", async () => {
    pages = {
      "/a": form("/contact", "message"),
      "/b": form("/contact", "message"),
    };
    const scan = newScan();
    failPosts = 1;
    expect(await scanPage("/a", scan, [ALL[0]])).toContain("active-probes");
    await scanPage("/b", scan, [ALL[0]]);
    expect(posts).toHaveLength(1);
  });

  it("does not send it twice from pages running side by side", async () => {
    pages = {
      "/a": form("/contact", "message"),
      "/b": form("/contact", "message"),
    };
    const scan = newScan();
    await Promise.all([
      scanPage("/a", scan, [ALL[0]]),
      scanPage("/b", scan, [ALL[0]]),
    ]);
    expect(posts).toHaveLength(1);
  });

  it("shares nothing between two scans", async () => {
    pages = { "/a": form("/contact", "message") };
    await scanPage("/a", newScan(), [ALL[0]]);
    await scanPage("/a", newScan(), [ALL[0]]);
    expect(posts).toHaveLength(2);
  });
});
