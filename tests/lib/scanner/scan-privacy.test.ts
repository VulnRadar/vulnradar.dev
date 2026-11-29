/**
 * Tests for lib/scanner/scan-privacy.ts's resolveScanIsPublic -- the shared
 * "is this new scan public?" decision used by app/api/v3/scan/route.ts,
 * app/api/v3/scan/crawl/route.ts, and lib/scanner/scheduled-scans-worker.ts.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const { isBrowserExtensionRequest, resolveScanIsPublic } =
  await import("@/lib/scanner/scan-privacy");

beforeEach(() => {
  mockQuery.mockReset();
});

describe("resolveScanIsPublic", () => {
  it("returns the explicit request value without touching the database, when isPublic is true", async () => {
    const result = await resolveScanIsPublic(42, true);
    expect(result).toBe(true);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("returns the explicit request value without touching the database, when isPublic is false", async () => {
    const result = await resolveScanIsPublic(42, false);
    expect(result).toBe(false);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("falls back to the account default (public) when the request says nothing and the account hasn't opted into private-by-default", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: false }],
    });

    const result = await resolveScanIsPublic(42, undefined);

    expect(result).toBe(true);
    expect(mockQuery).toHaveBeenCalledWith(
      "SELECT scans_private_by_default FROM users WHERE id = $1",
      [42],
    );
  });

  it("falls back to the account default (private) when the request says nothing and the account opted into private-by-default", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ scans_private_by_default: true }],
    });

    const result = await resolveScanIsPublic(42, undefined);

    expect(result).toBe(false);
  });

  it("treats a missing user row as no preference set (public)", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const result = await resolveScanIsPublic(42, undefined);

    expect(result).toBe(true);
  });

  it("fails closed to private when the lookup itself throws", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    mockQuery.mockRejectedValueOnce(new Error("connection terminated"));

    const result = await resolveScanIsPublic(42, undefined);

    expect(result).toBe(false);
    consoleErrorSpy.mockRestore();
  });

  it("keeps a scan nobody chose a visibility for private, without reading the account default", async () => {
    mockQuery.mockResolvedValue({
      rows: [{ scans_private_by_default: false }],
    });

    const result = await resolveScanIsPublic(42, undefined, {
      privateUnlessAsked: true,
    });

    expect(result).toBe(false);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("still honours an explicit isPublic: true on a scan nobody else chose for", async () => {
    const result = await resolveScanIsPublic(42, true, {
      privateUnlessAsked: true,
    });

    expect(result).toBe(true);
  });
});

describe("isBrowserExtensionRequest", () => {
  const headers = (h: Record<string, string>) => new Headers(h);

  it.each([
    "chrome-extension://bmoimimemejnjnoindjpdlldneedjkio",
    "moz-extension://fd392e14-b4b3-4878-b372-5998e6413fc1",
    "safari-web-extension://3C0B6A4E-0000-4000-8000-000000000000",
    "Chrome-Extension://UPPERCASE",
  ])("recognises the extension Origin %s", (origin) => {
    expect(isBrowserExtensionRequest(headers({ origin }), true)).toBe(true);
    expect(isBrowserExtensionRequest(headers({ origin }), false)).toBe(true);
  });

  it.each(["none", "same-origin"])(
    "recognises an API-key request made by a browser even without an Origin (Sec-Fetch-Site: %s)",
    (site) => {
      expect(
        isBrowserExtensionRequest(
          headers({ "sec-fetch-site": site, "sec-fetch-mode": "cors" }),
          true,
        ),
      ).toBe(true);
    },
  );

  // Node's built-in fetch (undici) adds Sec-Fetch-Mode but not Sec-Fetch-Site,
  // which is what the CLI and most scripts send.
  it("does not treat a Node fetch API-key request as one", () => {
    expect(
      isBrowserExtensionRequest(
        headers({
          "sec-fetch-mode": "cors",
          "user-agent": "node",
          accept: "*/*",
          "accept-language": "*",
        }),
        true,
      ),
    ).toBe(false);
  });

  it("does not treat the web app's own session-cookie request as one", () => {
    expect(
      isBrowserExtensionRequest(
        headers({
          origin: "https://vulnradar.dev",
          "sec-fetch-mode": "cors",
          "sec-fetch-site": "same-origin",
        }),
        false,
      ),
    ).toBe(false);
  });

  it("does not treat a CLI or script API-key request as one", () => {
    expect(
      isBrowserExtensionRequest(
        headers({ "user-agent": "vulnradar-cli/1.4.0" }),
        true,
      ),
    ).toBe(false);
    expect(isBrowserExtensionRequest(headers({}), true)).toBe(false);
  });

  it("does not match a web origin that merely contains the word extension", () => {
    expect(
      isBrowserExtensionRequest(
        headers({ origin: "https://chrome-extension.example.com" }),
        false,
      ),
    ).toBe(false);
  });
});
