import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { DashboardBulkResult } from "@/components/scanner/dashboard-bulk-result";
import type { BulkItem } from "@/app/dashboard/use-bulk-progress";
import { Intl } from "../../_helpers/intl";
import { textOf } from "../../lib/i18n/_chrome";

const ID = "a".repeat(32);
const done: BulkItem = {
  url: "https://one.test",
  id: ID,
  state: "done",
  grade: "B",
  summary: { critical: 0, high: 1, medium: 0, low: 0, info: 1, total: 2 },
  top: [{ title: "Missing CSP", severity: "high" }],
};
const at = (state: BulkItem["state"], over: Partial<BulkItem> = {}) => ({
  url: `https://${state}.test`,
  id: ID,
  state,
  ...over,
});

const render = (items: BulkItem[] | null, error: string | null = null) =>
  renderToStaticMarkup(
    createElement(
      Intl,
      null,
      <DashboardBulkResult error={error} items={items} onDismiss={() => {}} />,
    ),
  );

describe("DashboardBulkResult", () => {
  it("puts the first finished result on screen while the others are still being scanned", () => {
    const html = render([done, at("scanning"), at("waiting")]);
    const text = textOf(html);
    expect(html).toMatch(/role="status"[^>]*>1 of 3 done, the others are/);
    expect(text).toContain("First result");
    expect(text).toContain("Missing CSP");
    expect(text).toContain("2 findings");
    expect(html).toContain(`href="/history?scan=${ID}"`);
    expect(text).toContain("Scanning");
    expect(text).toContain("Waiting");
  });

  it("says why a URL has no result, in its own row", () => {
    const text = textOf(
      render([
        done,
        at("refused", { id: null, error: { error: "That host is blocked." } }),
        at("failed", { error: { error: "The site did not answer." } }),
        at("lost"),
      ]),
    );
    expect(text).toContain("That host is blocked.");
    expect(text).toContain("The site did not answer.");
    expect(text).toContain("will be in your history");
    // The refused one never ran, so it is not one of the scans that finished.
    expect(text).toContain("All 3 scans are finished.");
  });

  it("does not call a URL clean when part of it was not checked", () => {
    const text = textOf(
      render([
        { ...done, partial: true, top: [], summary: undefined },
        at("scanning"),
      ]),
    );
    expect(text).toContain("Partly checked");
  });

  it("says so when nothing ran, instead of counting to zero", () => {
    const text = textOf(render([at("refused", { id: null })]));
    expect(text).toContain("None of these URLs were scanned.");
  });

  it("says why the whole batch was refused", () => {
    expect(textOf(render(null, "Bulk scanning is turned off."))).toContain(
      "Bulk scanning is turned off.",
    );
    expect(render(null)).toBe("");
  });
});
