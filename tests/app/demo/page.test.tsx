// @vitest-environment jsdom
/**
 * /demo hands the response's status and code to the error screen, and the
 * screen's button either goes back to the form or runs the same scan again.
 * These drive the real page against a fake fetch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({ featureDemoMode: true, loaded: true }),
}));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: null, isLoading: false }),
}));

import DemoPage from "@/app/demo/page";

const fetchMock = vi.fn();

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function runScan() {
  fireEvent.click(screen.getByRole("button", { name: "Run scan" }));
  return screen.findByRole("alert");
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("/demo error states", () => {
  it("shows the limit screen with no retry once the connection is spent", async () => {
    fetchMock.mockResolvedValue(
      json(429, {
        error:
          "Demo limit reached (5 scans per 12 hours). Try again in ~3 hours.",
        code: "RATE_LIMITED",
        remaining: 0,
        limit: 5,
      }),
    );
    render(<DemoPage />);
    await runScan();
    expect(
      screen.getByRole("heading", { name: "Demo limit reached" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /again|form/i })).toBeNull();
  });

  it("branches on the 400 status, whatever the sentence says", async () => {
    fetchMock.mockResolvedValue(json(400, { error: "Not a thing." }));
    render(<DemoPage />);
    await runScan();
    expect(
      screen.getByRole("heading", { name: "Check the address" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit the address" }));
    expect(screen.getByRole("button", { name: "Run scan" })).toBeTruthy();
  });

  it("says the scanner could not be reached on a network failure and runs the scan again", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<DemoPage />);
    await runScan();
    expect(
      screen.getByRole("heading", { name: "Could not reach the scanner" }),
    ).toBeTruthy();

    fetchMock.mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
