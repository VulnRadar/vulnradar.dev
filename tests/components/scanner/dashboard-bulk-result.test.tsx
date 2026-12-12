import { describe, expect, it } from "vitest";
import { renderToStaticMarkup as baseRenderToStaticMarkup } from "react-dom/server";
import { DashboardBulkResult } from "@/components/scanner/dashboard-bulk-result";
import { Intl } from "../../_helpers/intl";
import { createElement, type ReactElement } from "react";
const renderToStaticMarkup = (node: ReactElement) =>
  baseRenderToStaticMarkup(createElement(Intl, null, node));

/**
 * The summary under the bulk form counts what the request sent. v4's bulk
 * answer names that number `submitted`; v3's `total` counted only the entries
 * that parsed, so the same word meant two things.
 */
type Result = Parameters<typeof DashboardBulkResult>[0]["result"];

const render = (over: Partial<Result>) =>
  renderToStaticMarkup(
    <DashboardBulkResult
      result={{ submitted: 10, successful: 7, failed: 2, skipped: 1, ...over }}
      onDismiss={() => {}}
    />,
  );

describe("DashboardBulkResult", () => {
  it("reports queued out of every URL the request sent", () => {
    const out = render({});
    expect(out).toContain(">7</span>");
    expect(out).toContain(">10</span>");
    expect(out).toContain("queued");
  });

  it("names the refused and the skipped apart", () => {
    const out = render({});
    expect(out).toContain("were refused");
    expect(out).toContain("skipped, you hit the scan limit");
  });

  it("says why the whole batch was refused instead of printing counts", () => {
    const out = render({ error: "Bulk scanning is turned off." });
    expect(out).toContain("Bulk scanning is turned off.");
    expect(out).not.toContain("queued");
  });
});
