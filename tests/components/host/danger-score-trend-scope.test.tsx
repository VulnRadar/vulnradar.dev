// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { API } from "@/lib/config/client-constants";

const { DangerScoreTrend } =
  await import("@/components/host/danger-score-trend");

const fetchMock = vi.fn<(url: string) => Promise<Response>>();

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

function answer(points: object[]) {
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ points })));
  vi.stubGlobal("fetch", fetchMock);
}

describe("HOST_TREND", () => {
  it("adds the owner scope only when asked", () => {
    expect(API.HOST_TREND("example.com")).not.toContain("scope");
    expect(API.HOST_TREND("example.com", "mine")).toMatch(
      /\/host\/example\.com\/trend\?scope=mine$/,
    );
  });
});

describe("DangerScoreTrend scope", () => {
  it("asks for the owner's series and describes it as the owner's scans", async () => {
    answer([{ scanId: 1, scannedAt: "2026-01-01T00:00:00Z", dangerScore: 3 }]);
    render(<DangerScoreTrend hostname="example.com" scope="mine" />);
    await waitFor(() =>
      expect(screen.getByText(/scan of yours of this host/)).toBeTruthy(),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      API.HOST_TREND("example.com", "mine"),
    );
    expect(screen.queryByText(/keep the result public/)).toBeNull();
  });

  it("keeps the public wording and the public series without a scope", async () => {
    answer([{ scanId: 1, scannedAt: "2026-01-01T00:00:00Z", dangerScore: 3 }]);
    render(<DangerScoreTrend hostname="example.com" />);
    await waitFor(() =>
      expect(
        screen.getByText(/Only one public scan of this host/),
      ).toBeTruthy(),
    );
    expect(fetchMock).toHaveBeenCalledWith(API.HOST_TREND("example.com"));
  });
});
