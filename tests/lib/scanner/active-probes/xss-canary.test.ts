/**
 * Tests for the active-probing (reflected-input canary) check.
 *
 * Mocks lib/scanner/safe-fetch.ts directly (same pattern as
 * tests/lib/scanner/execute-scan.test.ts) rather than global fetch, since
 * safeFetch itself does DNS resolution this check has no business
 * re-testing. findAllForms runs for real against realistic HTML fixtures.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mockSafeFetch = vi.fn();
const mockValidateScanTarget = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", () => ({
  safeFetch: (...args: unknown[]) => mockSafeFetch(...args),
  validateScanTarget: (...args: unknown[]) => mockValidateScanTarget(...args),
}));

import {
  checkActiveProbes,
  reflectsAsMarkup,
} from "@/lib/scanner/active-probes/xss-canary";

function htmlResponse(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/html" },
  });
}

const SEARCH_PAGE = `
<html><body>
<form action="/search" method="get">
  <input type="text" name="q">
  <button type="submit">Go</button>
</form>
</body></html>
`;

const CONTACT_PAGE = `
<html><body>
<form action="/contact" method="post">
  <input type="hidden" name="csrf" value="tok-123">
  <input type="text" name="name">
  <input type="email" name="email">
</form>
</body></html>
`;

const NO_FORM_PAGE = `<html><body><h1>Nothing here</h1></body></html>`;

// Two distinct forms (different field names) that happen to submit to the
// same action -- a header "quick search" widget and a body "advanced
// search" form both posting to /search is a common real-world pattern.
const TWO_SEARCH_FORMS_SAME_ACTION_PAGE = `
<html><body>
<form action="/search" method="get">
  <input type="text" name="q">
  <button type="submit">Go</button>
</form>
<form action="/search" method="get">
  <input type="text" name="query">
  <button type="submit">Search</button>
</form>
</body></html>
`;

beforeEach(() => {
  mockSafeFetch.mockReset();
  mockValidateScanTarget.mockReset();
  mockValidateScanTarget.mockResolvedValue({ safe: true });
});

describe("checkActiveProbes", () => {
  it("returns [] and never calls safeFetch when validateScanTarget says unsafe", async () => {
    mockValidateScanTarget.mockResolvedValue({
      safe: false,
      reason: "blocked",
    });
    const findings = await checkActiveProbes("https://example.com");
    expect(findings).toEqual([]);
    expect(mockSafeFetch).not.toHaveBeenCalled();
  });

  it("returns [] when the page has no forms", async () => {
    mockSafeFetch.mockResolvedValueOnce(htmlResponse(NO_FORM_PAGE));
    const findings = await checkActiveProbes("https://example.com");
    expect(findings).toEqual([]);
    // Only the page fetch happened, no probe submission since there's
    // nothing to submit to.
    expect(mockSafeFetch).toHaveBeenCalledTimes(1);
  });

  it("returns [] when the canary does not reflect (properly escaped)", async () => {
    mockSafeFetch
      .mockResolvedValueOnce(htmlResponse(SEARCH_PAGE))
      .mockResolvedValueOnce(
        htmlResponse("<p>No results for &lt;vr...xss&gt;</p>"),
      );
    const findings = await checkActiveProbes("https://example.com");
    expect(findings).toEqual([]);
  });

  it("flags a GET form whose canary reflects unescaped", async () => {
    mockSafeFetch
      .mockResolvedValueOnce(htmlResponse(SEARCH_PAGE))
      .mockImplementationOnce(async (_url: string, _init: RequestInit) => {
        // Echo the submitted query param back unescaped, like a naive
        // "Results for: <input>" page would.
        const submittedUrl = new URL(_url);
        const q = submittedUrl.searchParams.get("q") ?? "";
        return htmlResponse(`<p>Results for: ${q}</p>`);
      });

    const findings = await checkActiveProbes("https://example.com/search");
    expect(findings).toHaveLength(1);
    expect(findings[0].id).toMatch(/^reflected-input-xss--/);
    expect(findings[0].category).toBe("active-probes");
    expect(findings[0].severity).toBe("critical");
  });

  it("gives distinct finding ids to two different forms that share the same action", async () => {
    mockSafeFetch
      .mockResolvedValueOnce(htmlResponse(TWO_SEARCH_FORMS_SAME_ACTION_PAGE))
      .mockImplementationOnce(async (_url: string) => {
        const q = new URL(_url).searchParams.get("q") ?? "";
        return htmlResponse(`<p>Results for: ${q}</p>`);
      })
      .mockImplementationOnce(async (_url: string) => {
        const query = new URL(_url).searchParams.get("query") ?? "";
        return htmlResponse(`<p>Results for: ${query}</p>`);
      });

    const findings = await checkActiveProbes("https://example.com/search");
    expect(findings).toHaveLength(2);
    expect(findings[0].id).not.toBe(findings[1].id);
  });

  it("does not flag a JSON API response that echoes the marker in a string value", async () => {
    mockSafeFetch
      .mockResolvedValueOnce(htmlResponse(CONTACT_PAGE))
      .mockImplementationOnce(async (_url: string, init: RequestInit) => {
        const body = new URLSearchParams(init.body as string);
        return new Response(
          JSON.stringify({ error: `Invalid value: ${body.get("name")}` }),
          { status: 400, headers: { "content-type": "application/json" } },
        );
      });

    const findings = await checkActiveProbes("https://example.com/contact");
    expect(findings).toEqual([]);
  });

  it("does not flag a JSON API response that omits Content-Type entirely (real backend misconfiguration, not just a hypothetical)", async () => {
    mockSafeFetch
      .mockResolvedValueOnce(htmlResponse(CONTACT_PAGE))
      .mockImplementationOnce(async (_url: string, init: RequestInit) => {
        const body = new URLSearchParams(init.body as string);
        // Raw bytes, not a string body -- a string body makes the Response
        // constructor auto-fill Content-Type: text/plain per the Fetch
        // spec, which would exercise the OLD "non-HTML content-type
        // present" guard instead of the new no-Content-Type markup-shape
        // sniff this fixture is meant to test.
        return new Response(
          new TextEncoder().encode(
            JSON.stringify({
              error: `invalid value for field: ${body.get("name")}`,
            }),
          ),
          { status: 400 },
        );
      });

    const findings = await checkActiveProbes("https://example.com/contact");
    expect(findings).toEqual([]);
  });

  it("still flags a real reflected-XSS response with no Content-Type header (fails open toward HTML when the body is actually markup-shaped)", async () => {
    mockSafeFetch
      .mockResolvedValueOnce(htmlResponse(SEARCH_PAGE))
      .mockImplementationOnce(async (_url: string) => {
        const q = new URL(_url).searchParams.get("q") ?? "";
        // A string body makes the Response constructor auto-fill
        // Content-Type: text/plain per the Fetch spec, which would defeat
        // the point of this fixture -- pass raw bytes instead so no
        // Content-Type is set at all, the actual "misconfigured backend"
        // scenario this guard needs to still fail open on.
        return new Response(
          new TextEncoder().encode(`<p>Results for: ${q}</p>`),
          { status: 200 },
        );
      });

    const findings = await checkActiveProbes("https://example.com/search");
    expect(findings).toHaveLength(1);
  });

  it("submits a GET form as query params, not a body", async () => {
    mockSafeFetch
      .mockResolvedValueOnce(htmlResponse(SEARCH_PAGE))
      .mockResolvedValueOnce(htmlResponse("<p>no reflection</p>"));

    await checkActiveProbes("https://example.com/search");

    const [probeUrl, probeInit] = mockSafeFetch.mock.calls[1];
    expect(probeInit.method).toBe("GET");
    expect(probeInit.body).toBeUndefined();
    expect(new URL(probeUrl as string).searchParams.get("q")).toMatch(
      /^<vr[0-9a-f]+xss>$/,
    );
  });

  it("submits a POST form as a urlencoded body and carries the hidden CSRF field through", async () => {
    mockSafeFetch
      .mockResolvedValueOnce(htmlResponse(CONTACT_PAGE))
      .mockResolvedValueOnce(htmlResponse("<p>Thanks!</p>"));

    await checkActiveProbes("https://example.com/contact");

    const [probeUrl, probeInit] = mockSafeFetch.mock.calls[1];
    expect(probeUrl).toBe("https://example.com/contact");
    expect(probeInit.method).toBe("POST");
    const body = new URLSearchParams(probeInit.body as string);
    expect(body.get("csrf")).toBe("tok-123");
    expect(body.get("name")).toMatch(/^<vr[0-9a-f]+xss>$/);
    expect(body.get("email")).toMatch(/^<vr[0-9a-f]+xss>$/);
  });

  it("restricts every request to the scanned URL's own hostname", async () => {
    mockSafeFetch.mockResolvedValueOnce(htmlResponse(SEARCH_PAGE));
    await checkActiveProbes("https://example.com/search");
    for (const call of mockSafeFetch.mock.calls) {
      const allowedHostnames = call[2];
      expect(allowedHostnames).toEqual(["example.com"]);
    }
  });

  it("fails open (returns []) when the page fetch throws", async () => {
    mockSafeFetch.mockRejectedValueOnce(new Error("network error"));
    const findings = await checkActiveProbes("https://example.com");
    expect(findings).toEqual([]);
  });

  it("fails open on one form's probe error but still checks the next form", async () => {
    const TWO_FORMS_PAGE = `${SEARCH_PAGE}${CONTACT_PAGE}`;
    mockSafeFetch
      .mockResolvedValueOnce(htmlResponse(TWO_FORMS_PAGE))
      .mockRejectedValueOnce(new Error("first form's probe failed"))
      .mockImplementationOnce(async (_url: string, init: RequestInit) => {
        const body = new URLSearchParams(init.body as string);
        return htmlResponse(`<p>Hi ${body.get("name")}</p>`);
      });

    const findings = await checkActiveProbes("https://example.com");
    expect(findings).toHaveLength(1);
    expect(mockSafeFetch).toHaveBeenCalledTimes(3);
  });

  it("does not probe a form with zero testable fields", async () => {
    const BUTTON_ONLY_PAGE = `<form action="/ping" method="post"><button type="submit">Ping</button></form>`;
    mockSafeFetch.mockResolvedValueOnce(htmlResponse(BUTTON_ONLY_PAGE));
    const findings = await checkActiveProbes("https://example.com");
    expect(findings).toEqual([]);
    expect(mockSafeFetch).toHaveBeenCalledTimes(1);
  });

  it("caps the number of forms probed", async () => {
    const manyForms = Array.from(
      { length: 15 },
      (_, i) =>
        `<form action="/f${i}" method="get"><input type="text" name="q"></form>`,
    ).join("\n");
    mockSafeFetch.mockResolvedValueOnce(htmlResponse(manyForms));
    mockSafeFetch.mockResolvedValue(htmlResponse("<p>no reflection</p>"));

    await checkActiveProbes("https://example.com");
    // 1 page fetch + at most 10 probes (MAX_FORMS_TO_PROBE), not 15.
    expect(mockSafeFetch.mock.calls.length).toBeLessThanOrEqual(11);
  });
});

// A cancelled scan must stop sending real requests to the target
// immediately, not merely fail to start the next check category.
describe("cancellation", () => {
  it("never calls safeFetch when cancelSignal is already aborted before the check starts", async () => {
    const controller = new AbortController();
    controller.abort();
    const findings = await checkActiveProbes(
      "https://example.com",
      controller.signal,
    );
    expect(findings).toEqual([]);
    expect(mockSafeFetch).not.toHaveBeenCalled();
    expect(mockValidateScanTarget).not.toHaveBeenCalled();
  });
});

describe("reflectsAsMarkup", () => {
  const marker = "<vrdeadbeefxss>";

  it("counts a reflection into ordinary markup", () => {
    expect(reflectsAsMarkup(`<p>Results for: ${marker}</p>`, marker)).toBe(
      true,
    );
  });

  it.each([
    [
      "a textarea redisplaying what was typed",
      `<textarea name="q">${marker}</textarea>`,
    ],
    ["the page title", `<title>Search: ${marker}</title>`],
    ["an HTML comment", `<!-- query: ${marker} -->`],
    ["a quoted attribute value", `<input value="${marker}">`],
    ["a script string", `<script>var q = "${marker}";</script>`],
    ["inert template content", `<template>${marker}</template>`],
  ])("does not count %s", (_label, html) => {
    expect(reflectsAsMarkup(`<html><body>${html}</body></html>`, marker)).toBe(
      false,
    );
  });

  it("still counts markup when an inert copy comes first", () => {
    expect(
      reflectsAsMarkup(
        `<textarea>${marker}</textarea><div>${marker}</div>`,
        marker,
      ),
    ).toBe(true);
  });
});

describe("checkActiveProbes on a form with no input", () => {
  it("submits the canary in its textarea, with the select's value", async () => {
    mockSafeFetch.mockResolvedValueOnce(
      htmlResponse(`<form action="/comment" method="post">
        <select name="topic"><option value="general">General</option></select>
        <textarea name="comment"></textarea></form>`),
    );
    mockSafeFetch.mockResolvedValueOnce(htmlResponse("<p>ok</p>"));
    await checkActiveProbes("https://example.com");
    expect(mockSafeFetch).toHaveBeenCalledTimes(2);
    const init = mockSafeFetch.mock.calls[1][1] as RequestInit;
    const sent = new URLSearchParams(String(init.body));
    expect(sent.get("topic")).toBe("general");
    expect(sent.get("comment")).toMatch(/^<vr[0-9a-f]{8}xss>$/);
  });
});
