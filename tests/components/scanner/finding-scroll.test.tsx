// @vitest-environment jsdom
/**
 * Where the window goes when a finding opens and when a findings list mounts.
 *
 * The list remembered the offset a finding was opened from and went back to it
 * on every mount of the same list, so a scan opened a second time from History
 * began in the middle. And a finding opened while a crawl still ran put the
 * window at the top of the page, with the finding a screen below it.
 */
import { beforeEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import type { Vulnerability } from "@/lib/scanner/types";

vi.mock("@/components/scanner/use-teammates", () => ({
  useTeammates: () => ({ teammates: [], loading: false }),
}));

const { IssueDetail } = await import("@/components/scanner/issue-detail");
const { ResultsList } = await import("@/components/scanner/results-list");

const ISSUE: Vulnerability = {
  id: "hsts-missing--abc123",
  title: "Missing HSTS Header",
  severity: "medium",
  category: "headers",
  description: "No Strict-Transport-Security header.",
  evidence: "No header present.",
  riskImpact: "Downgrade attacks.",
  explanation: "HSTS pins HTTPS.",
  fixSteps: ["Add the header."],
  codeExamples: [],
};

const FINDINGS = [ISSUE];

function Report() {
  const [open, setOpen] = useState<Vulnerability | null>(null);
  return open ? (
    <IssueDetail issue={open} onBack={() => setOpen(null)} />
  ) : (
    <ResultsList findings={FINDINGS} onSelectIssue={setOpen} />
  );
}

const scrollTo = vi.fn();
const scrollIntoView = vi.fn();
const tops = () => scrollTo.mock.calls.map(([to]) => to.top);

beforeEach(() => {
  scrollTo.mockClear();
  scrollIntoView.mockClear();
  window.scrollTo = scrollTo as typeof window.scrollTo;
  Element.prototype.scrollIntoView = scrollIntoView;
  window.history.replaceState(null, "", "/history");
  Object.defineProperty(window, "scrollY", { value: 624, configurable: true });
});

const openFinding = () => fireEvent.click(screen.getByText(ISSUE.title));

it("goes back to the row when a finding closes, not when the scan is opened again", () => {
  const first = render(<Report />, { wrapper: Intl });
  openFinding();
  expect(tops()).toEqual([0]);
  fireEvent.click(screen.getByRole("button", { name: /back/i }));
  expect(tops()).toEqual([0, 624]);

  first.unmount();
  scrollTo.mockClear();
  render(<Report />, { wrapper: Intl });
  expect(tops()).toEqual([]);
});

it.each([
  ["far below the top of the page", 1000, 1],
  ["near the top of the page", 200, 0],
])("a finding that starts %s", (_where, top, times) => {
  const rect = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockReturnValue({ top } as DOMRect);
  render(<IssueDetail issue={ISSUE} onBack={() => {}} />, { wrapper: Intl });
  rect.mockRestore();
  expect(tops()).toEqual([0]);
  expect(scrollIntoView).toHaveBeenCalledTimes(times);
});
