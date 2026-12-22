/** A crawl's first page, readable while the other pages are still being scanned. */
import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import type { V4CrawlProgress } from "@/lib/api/v4/public-types";
import type { Vulnerability } from "@/lib/scanner/types";
import { Intl } from "../../_helpers/intl";
import { textOf } from "../../lib/i18n/_chrome";

vi.mock("@/components/scanner/use-teammates", () => ({
  useTeammates: () => [],
}));
const { CrawlLiveResult } =
  await import("@/components/scanner/crawl-live-result");

const finding: Vulnerability = {
  id: "csp-1",
  title: "Missing Content Security Policy",
  severity: "medium",
  category: "headers",
  description: "",
  evidence: "",
  riskImpact: "",
  explanation: "",
  fixSteps: [],
  codeExamples: [],
};
const progress = (findings: Vulnerability[]): V4CrawlProgress => ({
  pages: [
    { url: "https://example.test/", state: "done", findingsCount: 1 },
    { url: "https://example.test/docs?p=2", state: "scanning" },
    { url: "https://example.test/gone", state: "unread" },
    { url: "https://example.test/about", state: "waiting" },
  ],
  firstResult: {
    url: "https://example.test/",
    findings,
    findingsCount: findings.length,
    summary: {
      critical: 0,
      high: 0,
      medium: findings.length,
      low: 0,
      info: 0,
      total: findings.length,
    },
    duration: 900,
  },
});
const render = (p: V4CrawlProgress) =>
  renderToStaticMarkup(
    createElement(
      Intl,
      null,
      <CrawlLiveResult
        progress={p}
        selectedIssue={null}
        onSelectIssue={() => {}}
      />,
    ),
  );

it("shows the first page's findings, where every page stands, and what is not in yet", () => {
  const html = render(progress([finding]));
  const text = textOf(html);
  expect(html).toMatch(/role="status"[^>]*>2 of 4 pages done, the others/);
  expect(text).toContain("Missing Content Security Policy");
  expect(text).toContain("DNS, TLS, email, reputation and the site grade");
  for (const s of ["/docs?p=2", "Scanning", "Not read", "Waiting"])
    expect(text).toContain(s);
});

it("says a clean first page is this page, not the site", () => {
  expect(textOf(render(progress([])))).toContain("No findings on this page.");
});

it("draws nothing before a page has finished", () => {
  expect(render({ pages: progress([]).pages })).toBe("");
});
