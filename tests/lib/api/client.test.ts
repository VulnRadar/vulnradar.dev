/**
 * Tests for lib/api/client.ts's fetch wrapper -- specifically that apiPost
 * threads an AbortSignal through to the underlying fetch call, since that's
 * the plumbing the "Verify with AI" modal's close (X) button relies on to
 * actually cancel the in-flight request rather than just hiding the UI
 * while it keeps running in the background.
 *
 * Mocks global fetch, same pattern as tests/lib/scanner/cve-enrichment.test.ts.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  apiClient,
  apiPost,
  ApiError,
  SESSION_EXPIRED_MESSAGE,
} from "@/lib/api/client";
import { API } from "@/lib/config/client-constants";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

beforeEach(() => {
  mockFetch.mockReset();
});

function okResponse(body: unknown) {
  return {
    ok: true,
    text: async () => JSON.stringify(body),
  };
}

describe("apiPost", () => {
  it("forwards a signal passed in options to the underlying fetch call", async () => {
    mockFetch.mockResolvedValue(okResponse({ ok: true }));
    const controller = new AbortController();

    await apiPost(
      API.SCAN_VERIFY,
      { scanId: "a".repeat(32) },
      {
        signal: controller.signal,
      },
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, init] = mockFetch.mock.calls[0];
    expect(init.signal).toBe(controller.signal);
  });

  it("still works with no third argument (existing call sites)", async () => {
    mockFetch.mockResolvedValue(okResponse({ ok: true }));

    await apiPost(API.SCAN_VERIFY, { scanId: "a".repeat(32) });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, init] = mockFetch.mock.calls[0];
    expect(init.signal).toBeUndefined();
  });

  it("rejects with an AbortError, not an ApiError, when the request is aborted", async () => {
    const controller = new AbortController();
    const abortError = new DOMException(
      "The user aborted a request.",
      "AbortError",
    );
    mockFetch.mockImplementation(() => Promise.reject(abortError));

    const promise = apiPost(
      API.SCAN_VERIFY,
      { scanId: "a".repeat(32) },
      {
        signal: controller.signal,
      },
    );

    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    await expect(promise).rejects.not.toBeInstanceOf(ApiError);
  });
});

describe("apiClient", () => {
  it("passes signal through when supplied directly", async () => {
    mockFetch.mockResolvedValue(okResponse({ ok: true }));
    const controller = new AbortController();

    await apiClient(API.SCAN_VERIFY, { signal: controller.signal });

    const [, init] = mockFetch.mock.calls[0];
    expect(init.signal).toBe(controller.signal);
  });
});

function errorResponse(status: number, body: unknown) {
  return {
    ok: false,
    status,
    json: async () => body,
  };
}

describe("ApiError", () => {
  it("carries the code and request id the v4 envelope names", async () => {
    mockFetch.mockResolvedValue(
      errorResponse(429, {
        error: "Daily scan limit reached.",
        code: "DAILY_LIMIT",
        requestId: "req_123",
        details: { limit: 150, used: 150, remaining: 0 },
      }),
    );

    const error = await apiClient(API.SCAN).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      message: "Daily scan limit reached.",
      status: 429,
      code: "DAILY_LIMIT",
      requestId: "req_123",
    });
  });

  it("leaves code and requestId unset on a body that keeps its own shape", async () => {
    mockFetch.mockResolvedValue(
      errorResponse(403, { error: "Two-factor required", code: 2 }),
    );

    const error = (await apiClient(API.SCAN).catch(
      (e: unknown) => e,
    )) as ApiError;

    expect(error.message).toBe("Two-factor required");
    expect(error.code).toBeUndefined();
    expect(error.requestId).toBeUndefined();
  });

  it("falls back to the status when the body is not JSON", async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError("Unexpected token <");
      },
    });

    const error = (await apiClient(API.SCAN).catch(
      (e: unknown) => e,
    )) as ApiError;

    expect(error.message).toBe("API error: 502");
    expect(error.status).toBe(502);
  });
});

describe("a 401 from any call", () => {
  function onPage(pathname: string, search = "") {
    vi.stubGlobal("window", { location: { pathname, search } });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal("fetch", mockFetch);
  });

  it("reads as an expired session, never as the raw 'Unauthorized'", async () => {
    onPage("/history", "?scan=" + "a".repeat(32));
    mockFetch.mockResolvedValue(
      errorResponse(401, { error: "Unauthorized", code: "UNAUTHENTICATED" }),
    );

    const error = (await apiClient(API.HISTORY).catch(
      (e: unknown) => e,
    )) as ApiError;

    expect(error.message).toBe(SESSION_EXPIRED_MESSAGE);
    expect(error.message).toBe("Your session expired. Sign in again.");
    expect(error.status).toBe(401);
    expect(error.code).toBe("UNAUTHENTICATED");
  });

  it("links to sign-in with the current path and query as ?redirect=", async () => {
    onPage("/history", "?scan=abc&page=2");
    mockFetch.mockResolvedValue(errorResponse(401, { error: "Unauthorized" }));

    const error = (await apiClient(API.HISTORY).catch(
      (e: unknown) => e,
    )) as ApiError;

    expect(error.signInHref).toBe(
      "/login?redirect=" + encodeURIComponent("/history?scan=abc&page=2"),
    );
  });

  it("does not send the sign-in page back to itself", async () => {
    onPage("/login");
    mockFetch.mockResolvedValue(errorResponse(401, { error: "Unauthorized" }));

    const error = (await apiClient(API.HISTORY).catch(
      (e: unknown) => e,
    )) as ApiError;

    expect(error.signInHref).toBe("/login");
  });

  it("still answers a sign-in link with no window (server render)", async () => {
    mockFetch.mockResolvedValue(errorResponse(401, { error: "Unauthorized" }));

    const error = (await apiClient(API.HISTORY).catch(
      (e: unknown) => e,
    )) as ApiError;

    expect(error.signInHref).toBe("/login");
  });

  it("leaves every other status alone", async () => {
    mockFetch.mockResolvedValue(errorResponse(403, { error: "Forbidden" }));

    const error = (await apiClient(API.HISTORY).catch(
      (e: unknown) => e,
    )) as ApiError;

    expect(error.message).toBe("Forbidden");
    expect(error.signInHref).toBeUndefined();
  });
});
