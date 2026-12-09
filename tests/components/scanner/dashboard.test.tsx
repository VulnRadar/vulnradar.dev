// @vitest-environment jsdom
/**
 * The dashboard widgets under the scan form.
 *
 * Their headings were translated and everything under them was not: "2h ago",
 * "Clean", "3 findings", "12 total", "Retry" and the severity names stayed
 * English in every language, and the plural was an if on === 1 that a language
 * with another plural shape cannot use. The 14-day bars were a hover tooltip on
 * spans nobody can focus.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import React, { type ComponentProps } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { Dashboard } from "@/components/scanner/dashboard";
import { getMessages } from "@/lib/i18n/messages";
import type { Locale } from "@/lib/i18n/config";

// The checklist and the watched-sites panel read the account; a signed-out
// reader gets neither, which keeps these tests about the widgets they name.
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: null, isLoading: false }),
  refreshAuthCache: vi.fn(),
}));

const HOURS_AGO = (n: number) =>
  new Date(Date.now() - n * 3_600_000).toISOString();

function dayOffset(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

const DATA = {
  totalScans: 9,
  uniqueSites: 3,
  recentScans: [
    {
      public_id: "a1",
      url: "https://alpha.example.test/",
      summary: { critical: 1, high: 2, total: 3 },
      findings_count: 3,
      duration: 800,
      scanned_at: HOURS_AGO(2),
      source: "web",
      status: "completed",
    },
    {
      public_id: "a2",
      url: "https://bravo.example.test/",
      summary: { low: 1, total: 1 },
      findings_count: 1,
      duration: 800,
      scanned_at: HOURS_AGO(5),
      source: "api",
      status: "completed",
    },
    {
      public_id: "a3",
      url: "https://charlie.example.test/",
      summary: {},
      findings_count: 0,
      duration: 800,
      scanned_at: HOURS_AGO(30),
      source: "web",
      status: "completed",
    },
  ],
  severityBreakdown: { critical: 1, high: 2, medium: 0, low: 1, info: 0 },
  topVulnerabilities: [{ title: "Missing CSP", severity: "high", count: 2 }],
  dailyActivity: Array.from({ length: 14 }, (_, i) => ({
    day: dayOffset(13 - i),
    scans: i % 3,
    issues: i,
  })),
  sourceBreakdown: [{ source: "api", count: 1 }],
};

function stubDashboard(ok = true) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok,
      status: ok ? 200 : 500,
      json: async () => (ok ? DATA : {}),
    })),
  );
}

async function renderDashboard(locale: Locale) {
  const props = {
    locale,
    messages: await getMessages(locale),
    timeZone: "UTC",
  } as unknown as ComponentProps<typeof NextIntlClientProvider>;
  return render(
    <NextIntlClientProvider {...props}>
      <Dashboard />
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the dashboard widgets in Japanese", () => {
  it("keeps no English row state, plural, total or severity name on screen", async () => {
    stubDashboard();
    await renderDashboard("ja");
    await screen.findByText("alpha.example.test");

    const text = document.body.textContent ?? "";
    for (const english of [
      "ago",
      "Clean",
      "findings",
      "finding",
      "total",
      "Retry",
      "Critical",
      "High",
      "Medium",
      "Low",
      "Info",
    ]) {
      expect(text, english).not.toContain(english);
    }
    expect(text).toContain("3 件の検出");
    expect(text).toContain("合計 4 件");
  });

  it("offers the translated retry when the summary cannot load", async () => {
    stubDashboard(false);
    await renderDashboard("ja");

    expect(await screen.findByRole("button", { name: "再試行" })).toBeTruthy();
    expect(document.body.textContent).not.toContain("Retry");
  });
});

describe("the dashboard widgets in English", () => {
  it("reads one finding as singular and the rest as plural", async () => {
    stubDashboard();
    await renderDashboard("en");
    await screen.findByText("alpha.example.test");

    expect(screen.getByText("1 finding")).toBeTruthy();
    expect(screen.getByText("3 findings")).toBeTruthy();
    expect(screen.getByText("Clean")).toBeTruthy();
    expect(screen.getByText("4 total")).toBeTruthy();
  });
});

describe("the Recent scans rows", () => {
  it("link to the scan by the public id the route sends", async () => {
    stubDashboard();
    await renderDashboard("en");
    await screen.findByText("alpha.example.test");

    const hrefs = screen
      .getAllByRole("link")
      .map((a) => a.getAttribute("href") ?? "");
    for (const id of ["a1", "a2", "a3"]) {
      expect(hrefs.some((href) => href.endsWith("?scan=" + id))).toBe(true);
    }
    expect(hrefs.some((href) => href.endsWith("?scan=undefined"))).toBe(false);
  });
});

describe("the 14-day activity bars", () => {
  it("are hidden from assistive technology and backed by a table with a row per day", async () => {
    stubDashboard();
    await renderDashboard("en");
    await screen.findByText("alpha.example.test");

    const table = await waitFor(() => {
      const found = document.querySelector(".sr-only > table");
      if (!found) throw new Error("no table yet");
      return found as HTMLElement;
    });
    const body = table.querySelector("tbody") as HTMLElement;
    expect(within(body).getAllByRole("row")).toHaveLength(14);
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((c) => c.textContent),
    ).toEqual(["Date", "Scans", "Issues"]);
    expect(table.querySelector("caption")?.textContent).toContain(
      "Scan activity from",
    );

    // No role=img with the data buried in an aria-label.
    expect(document.querySelector('[role="img"]')).toBeNull();
    expect(document.querySelector('[aria-hidden="true"].items-end')).not.toBe(
      null,
    );
  });
});
