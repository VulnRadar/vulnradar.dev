// @vitest-environment jsdom
/**
 * Browser Back from a finding changed the address and left the finding on
 * screen, so a second Back skipped the report. Next's popstate listener
 * renders the page before the finding's own listener has had its turn, and
 * that render used to swap the listener for a new one.
 */
import { beforeEach, expect, it, vi } from "vitest";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { act, render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import type { Vulnerability } from "@/lib/scanner/types";

vi.mock("@/components/scanner/use-teammates", () => ({
  useTeammates: () => ({ teammates: [], loading: false }),
}));

const { IssueDetail } = await import("@/components/scanner/issue-detail");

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

let renderPage: () => void = () => {};
// First on the window, as the router's is.
window.addEventListener("popstate", () => flushSync(() => renderPage()));

function Page() {
  const [, setRenders] = useState(0);
  const [open, setOpen] = useState(true);
  useEffect(() => {
    renderPage = () => setRenders((n) => n + 1);
  }, []);
  return open ? (
    <IssueDetail issue={ISSUE} onBack={() => setOpen(false)} />
  ) : (
    <p>The list</p>
  );
}

beforeEach(() => {
  window.scrollTo = vi.fn() as typeof window.scrollTo;
  window.history.replaceState(null, "", `/history?finding=${ISSUE.id}`);
});

it("closes on browser Back when the page renders during the event", async () => {
  render(<Page />, { wrapper: Intl });
  window.history.replaceState(null, "", "/history");
  await act(async () => {
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(screen.getByText("The list")).toBeTruthy();
});

it("stays open when the address still names it", async () => {
  render(<Page />, { wrapper: Intl });
  await act(async () => {
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(screen.queryByText("The list")).toBeNull();
});
