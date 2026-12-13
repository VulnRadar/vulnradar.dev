// @vitest-environment jsdom
/**
 * The result's tabs, driven the way a reader drives them. The tablist is the
 * same element at every width (no breakpoint class hides it or a panel, which
 * scan-result-detail.test.tsx checks in the markup), so a desktop reader
 * switches between Findings, Host and Notes exactly as a phone reader does.
 */
import "../../_helpers/dom";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "@/lib/i18n/messages";
import type { ScanResult } from "@/lib/scanner/types";

vi.mock("next/dynamic", () => ({
  default: () => () => null,
}));
vi.mock("@/components/scanner/scan-summary", () => ({
  ScanSummary: () => <i data-summary />,
}));
vi.mock("@/components/scanner/results-list", () => ({
  ResultsList: () => <p>the findings list</p>,
}));

const MESSAGES = await getMessages("en");
const { ScanResultDetail } =
  await import("@/components/scanner/scan-result-detail");

const RESULT = {
  url: "https://example.com/",
  scannedAt: "2026-10-01T00:00:00.000Z",
  duration: 1,
  findings: [{ id: "a", title: "a", severity: "low" }],
  summary: { critical: 0, high: 0, medium: 0, low: 1, info: 0, total: 1 },
} as unknown as ScanResult;

function mount(extra: Partial<ComponentProps<typeof ScanResultDetail>> = {}) {
  // A desktop window: nothing here depends on the width any more.
  Object.assign(window, { innerWidth: 1440 });
  return render(
    <NextIntlClientProvider
      {...({
        locale: "en",
        messages: MESSAGES,
        timeZone: "UTC",
      } as unknown as ComponentProps<typeof NextIntlClientProvider>)}
    >
      <ScanResultDetail result={RESULT} onSelectIssue={() => {}} {...extra} />
    </NextIntlClientProvider>,
  );
}

const panelOf = (name: RegExp) =>
  document.getElementById(
    screen.getByRole("tab", { name }).getAttribute("aria-controls") ?? "",
  )!;

describe("the result's tabs", () => {
  it("open on Findings, with its count, and the findings list in view", () => {
    mount({ panelFooter: <p>a note</p> });
    const findings = screen.getByRole("tab", { name: /Findings/ });
    expect(findings.getAttribute("aria-selected")).toBe("true");
    expect(findings.textContent).toBe("Findings1");
    expect(panelOf(/Findings/).getAttribute("data-state")).toBe("active");
    expect(panelOf(/Findings/).textContent).toContain("the findings list");
    expect(panelOf(/Host/).getAttribute("data-state")).toBe("inactive");
  });

  it("switch to Host and back without unmounting the findings", () => {
    mount({ panelFooter: <p>a note</p> });
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Host" }), {
      button: 0,
    });
    expect(panelOf(/Host/).getAttribute("data-state")).toBe("active");
    expect(panelOf(/Host/).textContent).not.toContain("This scan");
    expect(panelOf(/Findings/).getAttribute("data-state")).toBe("inactive");
    // Still mounted, only hidden, so its state survives the switch.
    expect(screen.getByText("the findings list")).toBeTruthy();

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Notes" }), {
      button: 0,
    });
    expect(panelOf(/Notes/).getAttribute("data-state")).toBe("active");
    expect(panelOf(/Notes/).textContent).toBe("a note");
  });

  it("render no tab for a part with nothing in it", () => {
    mount();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Findings1",
      "Host",
    ]);
    expect(screen.queryByRole("tab", { name: "Notes" })).toBeNull();
  });
});
