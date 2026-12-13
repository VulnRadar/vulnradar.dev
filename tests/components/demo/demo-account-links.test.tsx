// @vitest-environment jsdom
/**
 * The demo result is not stored, so what crosses sign-up is the target. The
 * links carry it as /dashboard?url=<target> inside signup's redirect,
 * and that redirect has to come out of safeRedirect unchanged, or the whole
 * trip quietly lands on the plain dashboard.
 */
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { render as renderBare, screen } from "@testing-library/react";
import { Intl } from "../../_helpers/intl";
import "../../_helpers/dom";

const render = (ui: React.ReactElement) => renderBare(<Intl>{ui}</Intl>);

let signedIn = false;
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({
    me: signedIn ? { userId: 7 } : null,
    isLoading: false,
  }),
}));

import { DemoCTA, DemoResultsHeader } from "@/components/demo";
import { demoAccountLinks } from "@/components/demo/demo-account-links";
import { safeRedirect } from "@/lib/auth/safe-redirect";
import { ROUTES } from "@/lib/config/client-constants";
import type { ScanResult } from "@/lib/scanner/types";

const SCANNED = "https://example.com/shop?a=1&b=2";

function redirectOf(signup: string): string | null {
  return new URL(signup, "https://app.test").searchParams.get("redirect");
}

describe("demoAccountLinks", () => {
  it("encodes the scanned URL into the dashboard link and into signup's redirect", () => {
    const links = demoAccountLinks(SCANNED)!;
    expect(links.host).toBe("example.com");
    expect(links.dashboard).toBe(
      `${ROUTES.DASHBOARD}?url=${encodeURIComponent(SCANNED)}`,
    );
    const redirect = redirectOf(links.signup);
    expect(redirect).toBe(links.dashboard);
    expect(safeRedirect(redirect, "")).toBe(links.dashboard);
    expect(links.signup.startsWith(`${ROUTES.SIGNUP}?redirect=`)).toBe(true);
  });

  it("keeps the redirect inside safeRedirect's length limit for a long address", () => {
    const links = demoAccountLinks(`https://example.com/${"a".repeat(1500)}`)!;
    const redirect = redirectOf(links.signup);
    expect(safeRedirect(redirect, "")).toBe(redirect);
    expect(links.dashboard).toContain(
      encodeURIComponent("https://example.com"),
    );
  });

  it("carries nothing for a target that is not http or https", () => {
    expect(demoAccountLinks("javascript:alert(1)")).toBeNull();
    expect(demoAccountLinks("not a url")).toBeNull();
    expect(demoAccountLinks(undefined)).toBeNull();
  });
});

describe("DemoCTA", () => {
  it("offers a signed-out visitor an account that comes back to the scanned site", () => {
    signedIn = false;
    render(<DemoCTA scanned={SCANNED} />);
    expect(
      screen.getByText(
        "Create a free account to keep this result and get an email when example.com changes.",
      ),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Create a free account" })
        .getAttribute("href"),
    ).toBe(demoAccountLinks(SCANNED)!.signup);
  });

  it("sends a signed-in visitor to the dashboard with the target filled in", () => {
    signedIn = true;
    render(<DemoCTA scanned={SCANNED} />);
    expect(
      screen
        .getByRole("link", { name: "Scan example.com from your dashboard" })
        .getAttribute("href"),
    ).toBe(demoAccountLinks(SCANNED)!.dashboard);
  });

  it("is the plain band when no result sits above it", () => {
    signedIn = false;
    render(<DemoCTA />);
    expect(
      screen
        .getByRole("link", { name: "Create a free account" })
        .getAttribute("href"),
    ).toBe(ROUTES.SIGNUP);
    expect(screen.queryByText(/get an email when/)).toBeNull();
  });
});

describe("DemoResultsHeader", () => {
  const result = { url: SCANNED, findings: [] } as unknown as ScanResult;

  it("links a signed-out visitor to sign-up with the scanned URL and says why", () => {
    signedIn = false;
    render(<DemoResultsHeader result={result} onScanAgain={() => {}} />);
    expect(
      screen
        .getByRole("link", { name: "Create a free account" })
        .getAttribute("href"),
    ).toBe(demoAccountLinks(SCANNED)!.signup);
    expect(screen.getByText(/get an email when/).textContent).toContain(
      "example.com",
    );
  });

  it("links a signed-in visitor to the dashboard with the target", () => {
    signedIn = true;
    render(<DemoResultsHeader result={result} onScanAgain={() => {}} />);
    expect(
      screen
        .getByRole("link", { name: "Scan example.com from your dashboard" })
        .getAttribute("href"),
    ).toBe(demoAccountLinks(SCANNED)!.dashboard);
    expect(screen.queryByText(/get an email when/)).toBeNull();
  });
});
