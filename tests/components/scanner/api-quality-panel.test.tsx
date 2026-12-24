// @vitest-environment jsdom
/**
 * The API quality panel: one row per item with its state as an icon and a
 * word, the evidence as text, the fix behind a disclosure, and a reason on
 * every item that was not checked. On the result it is a tab beside Findings
 * and Host, after the findings.
 */
import "../../_helpers/dom";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { Intl } from "../../_helpers/intl";
import type { ScanResult } from "@/lib/scanner/types";
import { ApiQualityPanel } from "@/components/scanner/api-quality-panel";
import { readApiQuality } from "@/components/scanner/api-quality";
import { apiQuality, ITEMS } from "./_api-quality";

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/components/scanner/scan-summary", () => ({
  ScanSummary: () => <i data-summary />,
}));
vi.mock("@/components/scanner/results-list", () => ({
  ResultsList: () => <p>the findings list</p>,
}));

const { ScanResultDetail } =
  await import("@/components/scanner/scan-result-detail");

const rowOf = (container: HTMLElement, id: string) =>
  container.querySelector<HTMLElement>(`[data-api-item="${id}"]`)!;

function panel(items: readonly unknown[] = ITEMS) {
  return render(
    <Intl>
      <ApiQualityPanel
        report={readApiQuality({ apiQuality: apiQuality({ items }) })!}
      />
    </Intl>,
  );
}

describe("ApiQualityPanel", () => {
  it("has one row per item, with a word for every state", () => {
    const { container } = panel();
    expect(container.querySelectorAll("[data-api-item]").length).toBe(
      ITEMS.length,
    );
    const word = (id: string) =>
      rowOf(container, id).querySelector("[data-api-item-state]")!.textContent;
    expect(word("api-quality-error-format")).toBe("Pass");
    expect(word("api-quality-rate-limits")).toBe("Warning");
    expect(word("api-quality-cors")).toBe("Fail");
    expect(word("api-quality-methods")).toBe("Not checked");
    expect(word("api-quality-graphql-depth")).toBe("Not applicable");
    // An icon alongside the word, drawn for the eye only.
    for (const row of container.querySelectorAll("[data-api-item]")) {
      const state = row.querySelector("[data-api-item-state]")!;
      expect(state.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
        "true",
      );
    }
  });

  it("says it is not findings and counts what was checked", () => {
    const { container } = panel();
    const text = container.textContent ?? "";
    expect(text).toContain("do not count toward the security grade");
    expect(text).toContain("11 of 14 items checked.");
  });

  it("renders evidence as text, never markup", () => {
    const hostile = [
      {
        ...ITEMS[0],
        evidence: ['<img src=x onerror="alert(1)"> Server: <b>nginx</b>'],
      },
    ];
    const { container } = panel(hostile);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    const line = container.querySelector("[data-api-item-evidence] li")!;
    expect(line.textContent).toBe(
      '<img src=x onerror="alert(1)"> Server: <b>nginx</b>',
    );
  });

  it("puts the fix steps behind a disclosure on a warning or a fail only", () => {
    const { container } = panel();
    const cors = ITEMS.find((i) => i.id === "api-quality-cors")!;
    const fix = rowOf(
      container,
      "api-quality-cors",
    ).querySelector<HTMLDetailsElement>("[data-api-item-fix]")!;
    expect(fix.open).toBe(false);
    expect(within(fix).getByText("How to fix")).toBeTruthy();
    expect(fix.querySelectorAll("ol li").length).toBe(cors.fixSteps.length);
    expect(fix.textContent).toContain(cors.fixSteps[0]);
    // Nothing to fix on a pass, and nothing to say on a warning with no steps.
    expect(
      rowOf(container, "api-quality-error-format").querySelector("details"),
    ).toBeNull();
    const { container: bare } = panel([
      { id: "x", title: "Pagination", status: "warn", evidence: [] },
    ]);
    expect(rowOf(bare, "x").querySelector("details")).toBeNull();
  });

  it("says why an item was not checked, and links the one a person can fix", () => {
    // A probe that could not run, as the pass words it.
    const { container } = panel(
      ITEMS.map((i) =>
        i.id === "api-quality-error-format"
          ? {
              ...i,
              status: "not_checked",
              evidence: [],
              why: "The random path the scan asked for did not answer, or the probe runner was stopped.",
            }
          : i,
      ),
    );
    const probes = rowOf(container, "api-quality-methods");
    expect(probes.textContent).toContain(
      "Needs active probes on a verified domain",
    );
    const link = within(probes).getByRole("link", { name: "Verify a domain" });
    expect(link.getAttribute("href")).toBe("/attack-surface");

    const stopped = rowOf(container, "api-quality-error-format");
    expect(stopped.textContent).toContain("probe runner was stopped");
    expect(stopped.querySelector("a")).toBeNull();

    expect(
      rowOf(container, "api-quality-graphql-introspection").textContent,
    ).toContain("Only a GraphQL API has introspection.");
  });

  it("opens the scan form with the item's probe named, beside verifying a domain", () => {
    const { container } = render(
      <Intl>
        <ApiQualityPanel
          url="https://api.example.test/v1/"
          report={readApiQuality({
            apiQuality: apiQuality({
              items: [
                {
                  id: "api-quality-methods",
                  title: "Allowed methods",
                  status: "not_checked",
                  evidence: [],
                  why: "Needs active probes on a verified domain",
                },
              ],
            }),
          })!}
        />
      </Intl>,
    );
    const row = rowOf(container, "api-quality-methods");
    const scan = within(row).getByRole("link", {
      name: "Scan again with this probe",
    });
    const href = new URL(scan.getAttribute("href")!, "https://x.test");
    expect(href.pathname).toBe("/dashboard");
    expect(href.searchParams.get("active_probes")).toBe("api-methods");
    expect(href.searchParams.get("url")).toBe("https://api.example.test/v1/");
    expect(
      within(row).getByRole("link", { name: "Verify a domain" }),
    ).toBeTruthy();
  });

  it("gives an unexplained not-checked item a sentence rather than a blank", () => {
    const { container } = panel([
      { id: "x", title: "Pagination", status: "not_checked", evidence: [] },
    ]);
    expect(rowOf(container, "x").textContent).toContain(
      "This item was not checked in this scan.",
    );
  });
});

describe("the API quality tab", () => {
  const result = {
    url: "https://api.example.test/",
    scannedAt: "2026-10-01T00:00:00.000Z",
    duration: 1,
    findings: [{ id: "a", title: "a", severity: "low" }],
    summary: { critical: 0, high: 0, medium: 0, low: 1, info: 0, total: 1 },
    target: { type: "rest-api", confidence: 95, source: "detected" },
    apiQuality: apiQuality(),
  } as unknown as ScanResult;

  const panelOf = (name: RegExp) =>
    document.getElementById(
      screen.getByRole("tab", { name }).getAttribute("aria-controls") ?? "",
    )!;

  it("sits after Findings and before Host", () => {
    render(
      <Intl>
        <ScanResultDetail result={result} onSelectIssue={() => {}} />
      </Intl>,
    );
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Findings1",
      "API quality",
      "Host",
    ]);
    expect(panelOf(/Findings/).getAttribute("data-state")).toBe("active");
    expect(panelOf(/API quality/).getAttribute("data-state")).toBe("inactive");
  });

  it("opens from the grade's link and from the tab, with findings still mounted", () => {
    render(
      <Intl>
        <ScanResultDetail result={result} onSelectIssue={() => {}} />
      </Intl>,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /See the 14 API checks/ }),
    );
    expect(panelOf(/API quality/).getAttribute("data-state")).toBe("active");
    expect(
      panelOf(/API quality/).querySelector("[data-api-quality-panel]"),
    ).toBeTruthy();
    expect(screen.getByText("the findings list")).toBeTruthy();

    fireEvent.mouseDown(screen.getByRole("tab", { name: /Findings/ }), {
      button: 0,
    });
    expect(panelOf(/Findings/).getAttribute("data-state")).toBe("active");
    fireEvent.mouseDown(screen.getByRole("tab", { name: "API quality" }), {
      button: 0,
    });
    expect(panelOf(/API quality/).getAttribute("data-state")).toBe("active");
  });
});
