// @vitest-environment jsdom
/**
 * The demo as mocked (demo.html, demo-scanning.html, demo-error.html,
 * demo-result.html): one hero for the idle, scanning and failed states, and a
 * result that is the shared ScanResultDetail under a header, a keep-this-report
 * panel and the closing panel.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import {
  cleanup,
  fireEvent,
  render as renderBare,
  screen,
} from "@testing-library/react";
import { Intl } from "../../_helpers/intl";
import { readFileSync } from "node:fs";
import path from "node:path";
import "../../_helpers/dom";

const render = (ui: React.ReactElement) => renderBare(<Intl>{ui}</Intl>);

let signedIn = false;
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({
    me: signedIn ? { userId: 7 } : null,
    isLoading: false,
  }),
}));

import {
  DemoHero,
  DemoScanning,
  DemoKeepReport,
  DemoCTA,
} from "@/components/demo";
import { ROUTES } from "@/lib/config/client-constants";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

afterEach(cleanup);

describe("DemoHero", () => {
  it("shows the Run scan button in the idle state and the own-site form", () => {
    render(<DemoHero scansRemaining={5} onScan={() => {}} />);
    expect(screen.getByRole("button", { name: "Run scan" })).toBeTruthy();
    expect(screen.getByLabelText("Your website address")).toBeTruthy();
    expect(screen.getByText(/5 of 5 demo scans left/)).toBeTruthy();
  });

  it("puts a panel where the button was and can hide the form", () => {
    render(
      <DemoHero
        scansRemaining={5}
        onScan={() => {}}
        panel={<p>Scanning panel</p>}
        hideForm
      />,
    );
    expect(screen.getByText("Scanning panel")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Run scan" })).toBeNull();
    expect(screen.queryByLabelText("Your website address")).toBeNull();
    // The title and the Target, Checks, Account panel never move.
    expect(
      screen.getByRole("heading", { name: "Point it at us first." }),
    ).toBeTruthy();
    expect(screen.getByText("Target")).toBeTruthy();
  });

  it("does not offer a scan the limiter will refuse once the connection is spent", () => {
    render(<DemoHero scansRemaining={0} onScan={() => {}} />);
    expect(
      (screen.getByRole("button", { name: "Run scan" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});

describe("DemoScanning", () => {
  it("names the target, runs a real clock and cancels", () => {
    const onCancel = vi.fn();
    render(<DemoScanning target="example.com" onCancel={onCancel} />);
    expect(screen.getByText("example.com")).toBeTruthy();
    expect(screen.getByText("0 s")).toBeTruthy();
    expect(screen.getByRole("progressbar")).toBeTruthy();
    // Indeterminate: no value is claimed for a scan that reports nothing.
    expect(
      screen.getByRole("progressbar").getAttribute("aria-valuenow"),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe("DemoKeepReport", () => {
  it("offers a signed-out visitor an account that comes back to the scanned site", () => {
    signedIn = false;
    render(<DemoKeepReport scanned="https://example.com" scansRemaining={4} />);
    expect(
      screen.getByRole("heading", { name: "Keep this report" }),
    ).toBeTruthy();
    expect(screen.getByText(/Demo scans left: 4 of 5/)).toBeTruthy();
    const link = screen.getByRole("link", { name: "Create a free account" });
    expect(link.getAttribute("href")).toContain(ROUTES.SIGNUP);
    expect(decodeURIComponent(link.getAttribute("href")!)).toContain(
      "example.com",
    );
  });

  it("is not shown to someone who is signed in", () => {
    signedIn = true;
    const { container } = render(
      <DemoKeepReport scanned="https://example.com" scansRemaining={4} />,
    );
    expect(container.innerHTML).toBe("");
  });
});

describe("DemoCTA", () => {
  it("puts Run scan again beside the account button when it is given", () => {
    signedIn = false;
    const again = vi.fn();
    render(<DemoCTA scanned="https://example.com" onScanAgain={again} />);
    fireEvent.click(screen.getByRole("button", { name: "Run scan again" }));
    expect(again).toHaveBeenCalledTimes(1);
  });
});

describe("the result is the shared renderer, not a fork", () => {
  const page = read("app/demo/page.tsx");

  it("draws the report with ScanResultDetail and the verdict from it", () => {
    expect(page).toContain("<ScanResultDetail");
    // No severity strip or verdict of its own: ledger items 1 and 2 belong to
    // the shared pieces.
    expect(page).not.toMatch(/severity-(critical|high|medium|low|info)/);
    expect(page).not.toMatch(/\bgrade\b/i);
  });

  it("keeps the scanned URL going to signup through the keep-report panel and the closing panel", () => {
    expect(page).toContain("<DemoKeepReport");
    expect(page).toContain("scanned={result.url}");
    expect(page).toContain("<DemoCTA");
  });

  it("shares one hero between idle, scanning and failed", () => {
    expect(page.match(/<DemoHero\b/g)).toHaveLength(1);
    expect(page).toContain("panel={");
  });
});
