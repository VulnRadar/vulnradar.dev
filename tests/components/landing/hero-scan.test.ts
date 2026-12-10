/**
 * Where the hero's scan field sends a visitor. The field never starts a scan
 * (that spends quota); it carries the target to the page that can.
 */
import { describe, expect, it } from "vitest";
import {
  HERO_URL_MAX_LENGTH,
  heroScanHref,
} from "@/components/landing/hero-scan";
import { safeRedirect } from "@/lib/auth/safe-redirect";

const signedOut = { signedIn: false, demoMode: false };

describe("heroScanHref, demo mode on", () => {
  const ctx = { signedIn: false, demoMode: true };

  it("hands the target to the demo, which scans it at once", () => {
    expect(heroScanHref("example.com", ctx)).toBe("/demo?url=example.com");
  });

  it("encodes what was typed instead of splicing it into the query", () => {
    expect(heroScanHref("https://a.test/x?y=1&z=2", ctx)).toBe(
      "/demo?url=https%3A%2F%2Fa.test%2Fx%3Fy%3D1%26z%3D2",
    );
  });

  it("opens the plain demo for an empty field", () => {
    expect(heroScanHref("   ", ctx)).toBe("/demo");
  });
});

describe("heroScanHref, demo mode off", () => {
  it("sends a signed-out visitor to signup with the dashboard prefill as the redirect", () => {
    const href = heroScanHref("example.com", signedOut);
    expect(href.startsWith("/signup?redirect=")).toBe(true);
    const redirect = new URL(href, "https://x.test").searchParams.get(
      "redirect",
    );
    expect(redirect).toBe("/dashboard?scan=example.com");
    // The signup page runs this over the value before it uses it.
    expect(safeRedirect(redirect, "")).toBe("/dashboard?scan=example.com");
  });

  it("keeps a URL with its own query intact through both encodings", () => {
    const href = heroScanHref("https://a.test/x?y=1&z=2", signedOut);
    const redirect = new URL(href, "https://x.test").searchParams.get(
      "redirect",
    );
    const scan = new URL(redirect!, "https://x.test").searchParams.get("scan");
    expect(scan).toBe("https://a.test/x?y=1&z=2");
  });

  it("goes to plain signup for an empty field or a bare word", () => {
    // The dashboard reads a bare word as a saved scan's id, so it is dropped.
    expect(heroScanHref("", signedOut)).toBe("/signup");
    expect(heroScanHref("localhost", signedOut)).toBe("/signup");
  });
});

describe("heroScanHref, signed in", () => {
  const ctx = { signedIn: true, demoMode: true };

  it("is the dashboard, with the form prefilled, whatever demo mode says", () => {
    expect(heroScanHref("example.com", ctx)).toBe(
      "/dashboard?scan=example.com",
    );
  });

  it("is the plain dashboard for an empty field", () => {
    expect(heroScanHref("", ctx)).toBe("/dashboard");
  });
});

describe("a very long paste", () => {
  it("is cut to the field's limit", () => {
    const href = heroScanHref(
      `${"a".repeat(150)}.com${"b".repeat(5000)}`,
      signedOut,
    );
    const redirect = new URL(href, "https://x.test").searchParams.get(
      "redirect",
    );
    const scan = new URL(redirect!, "https://x.test").searchParams.get("scan");
    expect(scan).toHaveLength(HERO_URL_MAX_LENGTH);
    expect(safeRedirect(redirect, "")).toBe(redirect);
  });

  it("drops a target the signup page would refuse rather than sending it", () => {
    // Every "/" and "?" becomes three characters once encoded, which takes the
    // redirect past safeRedirect's 512-character ceiling.
    expect(heroScanHref("?".repeat(HERO_URL_MAX_LENGTH) + ".", signedOut)).toBe(
      "/signup",
    );
  });
});
