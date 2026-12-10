/**
 * What /dashboard does with ?scan= (app/dashboard/scan-param.ts).
 *
 * The page cannot be mounted here, so the decision it makes in an effect lives
 * in a function and is tested through the same grant the page passes in.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  scanAgainPayload,
  scanParamIsTarget,
  scanParamPrefill,
  scanParamToStart,
} from "@/app/dashboard/scan-param";
import { buildScanRequest } from "@/app/dashboard/scan-request";
import { armScanAgain, consumeScanAgain } from "@/lib/ui/scan-again";

function memoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("scanParamIsTarget", () => {
  it("reads hosts and URLs as targets", () => {
    for (const value of [
      "example.com",
      "https://example.com/path",
      "203.0.113.10",
      "localhost:3000",
    ]) {
      expect(scanParamIsTarget(value)).toBe(true);
    }
  });

  it("reads a saved scan's id as not a target", () => {
    expect(scanParamIsTarget("a1b2c3d4e5f60718")).toBe(false);
    expect(scanParamIsTarget("12345")).toBe(false);
  });
});

describe("a ?scan= target without a grant", () => {
  it("sends no scan", () => {
    // The whole point: a link from another site is not a click.
    vi.stubGlobal("sessionStorage", memoryStorage());
    const consume = vi.fn(consumeScanAgain);

    expect(
      scanParamToStart("https://victim-target.test/", false, consume),
    ).toBeNull();
  });

  it("still prefills the form with the target", () => {
    expect(scanParamPrefill("https://victim-target.test/")).toBe(
      "https://victim-target.test/",
    );
  });
});

describe("a ?scan= target the person armed", () => {
  it("starts exactly that scan, once", () => {
    vi.stubGlobal("sessionStorage", memoryStorage());
    armScanAgain("https://example.com/");

    expect(
      scanParamToStart("https://example.com/", false, consumeScanAgain),
    ).toEqual({ url: "https://example.com/", grant: {} });
    // The effect runs twice in development and again on every param change.
    expect(
      scanParamToStart("https://example.com/", false, consumeScanAgain),
    ).toBeNull();
  });

  it("is not started for a different target than the one armed", () => {
    vi.stubGlobal("sessionStorage", memoryStorage());
    armScanAgain("https://example.com/");

    expect(
      scanParamToStart("https://other.test/", false, consumeScanAgain),
    ).toBeNull();
  });

  it("does not spend the grant while a scan is already running", () => {
    vi.stubGlobal("sessionStorage", memoryStorage());
    armScanAgain("https://example.com/");

    expect(
      scanParamToStart("https://example.com/", true, consumeScanAgain),
    ).toBeNull();
    expect(
      scanParamToStart("https://example.com/", false, consumeScanAgain),
    ).toEqual({ url: "https://example.com/", grant: {} });
  });
});

describe("a ?scan= that is not a target", () => {
  it("never starts or prefills", () => {
    const consume = vi.fn(() => ({}));
    expect(scanParamToStart(null, false, consume)).toBeNull();
    expect(scanParamToStart("a1b2c3d4e5f60718", false, consume)).toBeNull();
    expect(consume).not.toHaveBeenCalled();

    expect(scanParamPrefill(null)).toBeUndefined();
    expect(scanParamPrefill("a1b2c3d4e5f60718")).toBeUndefined();
  });
});

describe("a scan started from a grant that carries the original's options", () => {
  it("hands the dashboard the options with the target", () => {
    vi.stubGlobal("sessionStorage", memoryStorage());
    armScanAgain("https://example.com/", {
      isPublic: false,
      mode: "deep",
      scanners: ["headers"],
    });

    expect(
      scanParamToStart("https://example.com/", false, consumeScanAgain),
    ).toEqual({
      url: "https://example.com/",
      grant: { isPublic: false, mode: "deep", scanners: ["headers"] },
    });
  });
});

describe("scanAgainPayload", () => {
  it("falls back to a quick scan with nothing else sent", () => {
    expect(scanAgainPayload("https://example.com/", {})).toEqual({
      url: "https://example.com/",
      mode: "quick",
    });
  });

  it("carries every option the grant names", () => {
    expect(
      scanAgainPayload("https://example.com/", {
        isPublic: false,
        mode: "deep",
        scanners: ["headers", "ssl"],
        portScan: true,
        captureScreenshot: true,
      }),
    ).toEqual({
      url: "https://example.com/",
      mode: "deep",
      scanners: ["headers", "ssl"],
      isPublic: false,
      portScan: true,
      captureScreenshot: true,
    });
  });

  it("posts isPublic false to the scan endpoint for a private original", () => {
    // The request the dashboard then makes: false must reach the body, since an
    // omitted isPublic means the account default, which may be public.
    const payload = scanAgainPayload("https://example.com/", {
      isPublic: false,
    });
    const request = buildScanRequest({ ...payload, crawlUrls: undefined });
    expect(request.payload).toMatchObject({ isPublic: false });

    const unspecified = buildScanRequest(
      scanAgainPayload("https://example.com/", {}),
    );
    expect(unspecified.payload).not.toHaveProperty("isPublic");
  });
});

describe("buildScanRequest targetType", () => {
  it("sends a picked type to the scan and crawl endpoints only", () => {
    expect(
      buildScanRequest({ url: "https://a.test/", targetType: "rest-api" })
        .payload,
    ).toMatchObject({ targetType: "rest-api" });
    expect(
      buildScanRequest({
        url: "https://a.test/",
        crawlUrls: ["https://a.test/"],
        targetType: "spa",
      }).payload,
    ).toMatchObject({ targetType: "spa" });
    expect(
      buildScanRequest({
        url: "https://a.test/",
        targetType: "rest-api",
        auth: {} as never,
      }).payload,
    ).not.toHaveProperty("targetType");
    expect(
      buildScanRequest({ url: "https://a.test/" }).payload,
    ).not.toHaveProperty("targetType");
  });
});
