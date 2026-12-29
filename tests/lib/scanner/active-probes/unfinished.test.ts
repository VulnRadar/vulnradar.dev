/**
 * A probe that got no answer is not a clean result. Every older probe reports
 * a refusal, a timeout and an unreadable page as unfinished, and a page with
 * nothing to probe as finished.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockSafeFetch = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/scanner/safe-fetch")>()),
  safeFetch: (...args: unknown[]) => mockSafeFetch(...args),
  validateScanTarget: async () => ({ safe: true, resolvedIp: "93.184.216.34" }),
  validateAndPinOrigin: async () => ({
    safe: true,
    resolvedIp: "93.184.216.34",
  }),
}));

import {
  checkActiveProbes,
  checkCommandInjectionProbe,
  checkOpenRedirectProbe,
  checkSqlInjectionProbe,
  checkSstiProbe,
} from "@/lib/scanner/active-probes";
import {
  checkActiveCORS,
  checkActiveHttpMethods,
  checkGraphQLIntrospection,
  checkXForwardedHostInjection,
} from "@/lib/scanner/async/active-web";

const URL_ = "https://example.com/";
const PAGE = `<form action="/search"><input name="q"></form>
  <form action="/two"><input name="q"></form><a href="/go?next=/home">Go</a>`;
const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { "content-type": "text/html" } });

const formProbes = {
  xss: checkActiveProbes,
  sqli: checkSqlInjectionProbe,
  ssti: checkSstiProbe,
  "command-injection": checkCommandInjectionProbe,
};
const plainProbes = {
  "open-redirect": checkOpenRedirectProbe,
  cors: checkActiveCORS,
  "http-methods": checkActiveHttpMethods,
  "x-forwarded-host": checkXForwardedHostInjection,
  graphql: (url: string, signal?: AbortSignal, onIncomplete?: () => void) =>
    checkGraphQLIntrospection(url, url, signal, onIncomplete),
};

const mockFetch = vi.fn();
beforeEach(() => {
  mockSafeFetch.mockReset();
  mockFetch.mockReset();
  vi.stubGlobal("fetch", mockFetch);
});
afterEach(() => vi.unstubAllGlobals());

describe.each(Object.entries(formProbes))("the %s form probe", (_id, probe) => {
  it("is unfinished, and stops, when the site answers 429", async () => {
    mockSafeFetch
      .mockResolvedValueOnce(html(PAGE))
      .mockImplementation(async () => html("slow down", 429));
    const unfinished = vi.fn();
    expect(await probe(URL_, undefined, unfinished)).toEqual([]);
    expect(unfinished).toHaveBeenCalled();
    expect(mockSafeFetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["the page cannot be read", 0],
    ["a submission gets no answer", 1],
  ])("is unfinished when %s", async (_name, answered) => {
    if (answered) mockSafeFetch.mockResolvedValueOnce(html(PAGE));
    mockSafeFetch.mockRejectedValue(new Error("timed out"));
    const unfinished = vi.fn();
    await probe(URL_, undefined, unfinished);
    expect(unfinished).toHaveBeenCalled();
  });

  it.each([
    ["has no form", "<p>Hello</p>"],
    [
      "posts its form to another site",
      '<form action="https://pay.example.net/"><input name="q"></form>',
    ],
    ["answers normally", PAGE],
  ])("is finished when the page %s", async (_name, page) => {
    mockSafeFetch.mockImplementation(async (url: string) =>
      html(url === URL_ ? page : "<p>No results</p>"),
    );
    const unfinished = vi.fn();
    await probe(URL_, undefined, unfinished);
    expect(unfinished).not.toHaveBeenCalled();
  });
});

describe.each(Object.entries(plainProbes))("the %s probe", (_id, probe) => {
  it.each([
    ["answers 429", async () => html("slow down", 429)],
    ["does not answer", async () => Promise.reject(new Error("timed out"))],
  ])("is unfinished when the site %s", async (_name, answer) => {
    mockFetch.mockImplementation(answer);
    const unfinished = vi.fn();
    expect(await probe(URL_, undefined, unfinished)).toEqual([]);
    expect(unfinished).toHaveBeenCalled();
  });

  it("is finished when the site answers normally", async () => {
    mockFetch.mockImplementation(async () => html(PAGE));
    const unfinished = vi.fn();
    await probe(URL_, undefined, unfinished);
    expect(unfinished).not.toHaveBeenCalled();
  });

  it("is finished when the site answers with a redirect", async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url.includes("next=") || _id !== "open-redirect"
        ? new Response(null, { status: 301, headers: { location: "/en" } })
        : html(PAGE),
    );
    const unfinished = vi.fn();
    expect(await probe(URL_, undefined, unfinished)).toEqual([]);
    expect(unfinished).not.toHaveBeenCalled();
    for (const [, init] of mockFetch.mock.calls)
      if (_id !== "open-redirect") expect(init.redirect).toBe("manual");
  });
});

it("finds a forwarded host in a redirect", async () => {
  mockFetch.mockImplementation(
    async (_url: string, init: RequestInit) =>
      new Response(null, {
        status: 302,
        headers: {
          location: `https://${new Headers(init.headers).get("x-forwarded-host")}/en`,
        },
      }),
  );
  const found = await checkXForwardedHostInjection(URL_);
  expect(found).toHaveLength(1);
  expect(found[0].evidence).toContain("Location header");
});
