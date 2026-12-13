// @vitest-environment jsdom
/**
 * What a finished scan offers next (components/scanner/result-next-steps.tsx):
 * the badge and share line after a good grade, and the benchmark and
 * grade-change lines under the grade.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import React, { type ComponentProps } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { API } from "@/lib/config/client-constants";
import { formatDate } from "@/lib/ui/format-date";
import { getMessages } from "@/lib/i18n/messages";
import type { ScanResult } from "@/lib/scanner/types";
import {
  ResultNextSteps,
  ResultProgressLines,
  offersBadge,
} from "@/components/scanner/result-next-steps";
import { OPEN_SHARE_EVENT } from "@/components/scanner/share-request";

vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: null, isLoading: false, isStaff: false }),
}));

vi.mock("@/lib/hooks/use-client-config", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/hooks/use-client-config")>();
  return {
    ...actual,
    useClientConfig: () => ({ ...actual.DEFAULT_CLIENT_CONFIG, loaded: true }),
  };
});

function scan(over: Record<string, unknown> = {}): ScanResult {
  return {
    url: "https://www.example.com/",
    findings: [],
    duration: 1200,
    siteGrade: "B",
    ...over,
  } as unknown as ScanResult;
}

let benchmark: unknown = { available: false };
let benchmarkOk = true;
let fetchMock: ReturnType<typeof vi.fn>;

async function view(node: React.ReactNode) {
  const props = {
    locale: "en",
    messages: await getMessages("en"),
    timeZone: "UTC",
  } as unknown as ComponentProps<typeof NextIntlClientProvider>;
  return render(
    <NextIntlClientProvider {...props}>{node}</NextIntlClientProvider>,
  );
}

beforeEach(() => {
  benchmark = { available: false };
  benchmarkOk = true;
  fetchMock = vi.fn(async () => ({
    ok: benchmarkOk,
    status: benchmarkOk ? 200 : 404,
    json: async () => benchmark,
  }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("offersBadge", () => {
  it("is true for A+, A and B on a whole-site scan", () => {
    for (const siteGrade of ["A+", "A", "B"]) {
      expect(offersBadge(scan({ siteGrade }))).toBe(true);
    }
  });

  it("is false for C and below, and with no grade", () => {
    for (const siteGrade of ["C", "D", "F"]) {
      expect(offersBadge(scan({ siteGrade }))).toBe(false);
    }
    expect(offersBadge(scan({ siteGrade: undefined }))).toBe(false);
  });

  it("is false when the scan did not cover the whole site or was signed in", () => {
    expect(offersBadge(scan({ incomplete: ["dns"] }))).toBe(false);
    expect(offersBadge(scan({ scanners: ["headers"] }))).toBe(false);
    expect(offersBadge(scan({ authenticated: true }))).toBe(false);
  });
});

describe("the badge and share line", () => {
  it("links the badge page with the host and opens the share modal through the menu", async () => {
    await view(<ResultNextSteps result={scan()} scanId="abc123" />);
    expect(screen.getByText("A grade of B is worth showing.")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Get the badge" }).getAttribute("href"),
    ).toBe("/badge?host=example.com");

    const heard = vi.fn();
    window.addEventListener(OPEN_SHARE_EVENT, heard);
    fireEvent.click(screen.getByRole("button", { name: "Share this result" }));
    window.removeEventListener(OPEN_SHARE_EVENT, heard);
    expect(heard).toHaveBeenCalledTimes(1);
    expect((heard.mock.calls[0][0] as CustomEvent).detail).toEqual({
      scanId: "abc123",
    });
  });

  it("shows nothing for a C", async () => {
    await view(
      <ResultNextSteps result={scan({ siteGrade: "C" })} scanId="abc123" />,
    );
    expect(screen.queryByText(/worth showing/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Get the badge" })).toBeNull();
  });

  it("shows nothing for a result that was not saved", async () => {
    await view(<ResultNextSteps result={scan()} scanId={null} />);
    expect(screen.queryByText(/worth showing/)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("the benchmark line", () => {
  it("states the share of sites this one is safer than", async () => {
    benchmark = { available: true, betterThan: 82, sample: 150 };
    await view(<ResultProgressLines result={scan()} scanId="abc123" />);
    expect(
      await screen.findByText(
        "Safer than 82% of sites scanned here in the last 90 days.",
      ),
    ).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe(API.HISTORY_BENCHMARK("abc123"));
  });

  it("renders nothing when the benchmark is not available", async () => {
    const { container } = await view(
      <ResultProgressLines result={scan()} scanId="abc123" />,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });

  it("renders nothing when the request fails", async () => {
    benchmarkOk = false;
    const { container } = await view(
      <ResultProgressLines result={scan()} scanId="abc123" />,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});

describe("the grade-change line", () => {
  const previousScannedAt = "2026-11-12T10:00:00.000Z";

  it("names both grades and the date of the previous scan", async () => {
    await view(
      <ResultProgressLines
        result={scan({
          previousGrade: "C",
          diffAgainst: { newIds: [], fixedIds: [], previousScannedAt },
        })}
        scanId="abc123"
      />,
    );
    expect(
      screen.getByText(`Grade C to B since ${formatDate(previousScannedAt)}.`),
    ).toBeTruthy();
  });

  it("falls back to the previous scan when its date is unknown", async () => {
    await view(
      <ResultProgressLines
        result={scan({ previousGrade: "C" })}
        scanId="abc123"
      />,
    );
    expect(
      screen.getByText("Grade C to B since the previous scan."),
    ).toBeTruthy();
  });

  it("says the grade held when it did not change", async () => {
    await view(
      <ResultProgressLines
        result={scan({
          previousGrade: "B",
          diffAgainst: { newIds: [], fixedIds: [], previousScannedAt },
        })}
        scanId="abc123"
      />,
    );
    expect(
      screen.getByText(`Still grade B since ${formatDate(previousScannedAt)}.`),
    ).toBeTruthy();
  });

  it("is absent on a first scan", async () => {
    const { container } = await view(
      <ResultProgressLines result={scan()} scanId={null} />,
    );
    expect(container.textContent).toBe("");
  });
});

describe("where these surfaces are mounted", () => {
  const source = (file: string) => readFileSync(file, "utf8");

  it("puts the next steps under the verdict on the dashboard result, not on shared or public pages", () => {
    expect(source("components/scanner/dashboard-results.tsx")).toMatch(
      /afterSummary=\{\s*<ResultNextSteps/,
    );
    for (const file of [
      "app/shared/[token]/page.tsx",
      "app/host/[hostname]/page.tsx",
    ]) {
      expect(source(file)).not.toMatch(/ResultNextSteps|ResultProgressLines/);
    }
  });

  it("puts the progress lines on history detail", () => {
    expect(source("components/history/history-detail-header.tsx")).toContain(
      "<ResultProgressLines",
    );
  });

  it("mounts the checklist and the watched sites on the dashboard", () => {
    const dashboard = source("components/scanner/dashboard.tsx");
    expect(dashboard).toContain("<GettingStarted />");
    expect(dashboard).toContain("<WatchedSitesPanel");
  });
});
