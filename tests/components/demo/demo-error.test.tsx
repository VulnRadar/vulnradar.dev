// @vitest-environment jsdom
/**
 * The demo error screen said "The scan did not finish" for a limit, a typo and
 * a dead network alike, and its only button said "Run scan again" while it
 * only went back to the form. It now branches on the response's status and
 * code, never on the sentence.
 */
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";

let signedIn = false;
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({
    me: signedIn ? { userId: 7 } : null,
    isLoading: false,
  }),
}));

import { DemoError, retriesScan } from "@/components/demo";
import { ROUTES } from "@/lib/config/client-constants";

describe("DemoError", () => {
  it("names a spent demo limit, offers an account and no retry", () => {
    signedIn = false;
    const onRetry = vi.fn();
    render(
      <DemoError
        error="Demo limit reached (5 scans per 12 hours). Try again in ~3 hours."
        statusCode={429}
        code="RATE_LIMITED"
        remaining={0}
        onRetry={onRetry}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Demo limit reached" }),
    ).toBeTruthy();
    expect(screen.getByText(/Try again in ~3 hours/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(
      screen
        .getByRole("link", { name: "Create a free account" })
        .getAttribute("href"),
    ).toBe(ROUTES.SIGNUP);
  });

  it("sends a signed-in visitor to the dashboard instead of signup", () => {
    signedIn = true;
    render(
      <DemoError
        error="Limit."
        statusCode={429}
        remaining={0}
        onRetry={vi.fn()}
      />,
    );
    expect(
      screen
        .getByRole("link", { name: "Go to Dashboard" })
        .getAttribute("href"),
    ).toBe(ROUTES.DASHBOARD);
  });

  it("keeps the way back open when a per-site limit refused the scan", () => {
    signedIn = false;
    const onRetry = vi.fn();
    render(
      <DemoError
        error="example.com has had too many demo scans in the last hour."
        statusCode={429}
        code="TARGET_RATE_LIMIT"
        remaining={null}
        onRetry={onRetry}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Back to the form" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("heading", {
        name: "This site has had too many demo scans",
      }),
    ).toBeTruthy();
    expect(screen.queryByText("Demo limit reached")).toBeNull();
  });

  it("tells a 400 to check the address and labels the button for it", () => {
    signedIn = false;
    const onRetry = vi.fn();
    render(
      <DemoError error="Invalid URL." statusCode={400} onRetry={onRetry} />,
    );
    expect(
      screen.getByRole("heading", { name: "Check the address" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit the address" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("says the scanner could not be reached when no answer came", () => {
    signedIn = false;
    render(
      <DemoError
        error="Check your connection and try again."
        statusCode={null}
        onRetry={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Could not reach the scanner" }),
    ).toBeTruthy();
    expect(
      screen.getByText("Check your connection and try again."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("keys the refused-target screen on the code, not on the sentence", () => {
    signedIn = false;
    render(
      <DemoError
        error="Some other wording entirely."
        statusCode={403}
        code="BLOCKED"
        onRetry={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "That target is off limits" }),
    ).toBeTruthy();
  });

  it("does not mistake the old sentence for a refusal without the code", () => {
    signedIn = false;
    render(
      <DemoError
        error="This target cannot be scanned."
        statusCode={500}
        onRetry={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "The scan did not finish" }),
    ).toBeTruthy();
  });

  it("retries the scan only for a network failure or a server error", () => {
    expect(retriesScan(null)).toBe(true);
    expect(retriesScan(502)).toBe(true);
    expect(retriesScan(400)).toBe(false);
    expect(retriesScan(429)).toBe(false);
  });
});
