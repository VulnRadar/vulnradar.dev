/**
 * The filter bar and the export menu, rendered to static markup (there is no
 * DOM in this suite). Opened menus and the phone's sheet only mount on a
 * click, so these pin what is on screen before one: the search box, the
 * Filters button and its count, the chips, and the controls' labels.
 */
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  EMPTY_AUDIT_FILTERS,
  type AuditFilters,
} from "@/components/admin/audit/audit-filters";

vi.mock("next-intl", async (original) =>
  (await import("../../../_helpers/intl-hooks")).intlHooks(await original()),
);

const { AuditFilterBar, AuditFilterControls } =
  await import("@/components/admin/audit/audit-filter-bar");
const { AuditExportMenu } =
  await import("@/components/admin/audit/audit-export-menu");

const BANNED = new RegExp(
  `[${String.fromCharCode(0x2014)}${String.fromCharCode(0x2013)}${String.fromCharCode(0x00b7)}]`,
);

const textOf = (html: string) => html.replace(/<[^>]*>/g, " ");
const noop = () => {};
const withFilters = (patch: Partial<AuditFilters>): AuditFilters => ({
  ...EMPTY_AUDIT_FILTERS,
  ...patch,
});

describe("AuditFilterBar", () => {
  it("draws one search box and a Filters button with no count when nothing is on", () => {
    const html = renderToStaticMarkup(
      <AuditFilterBar filters={EMPTY_AUDIT_FILTERS} onChange={noop} />,
    );
    expect(html).toContain("Search the audit log");
    expect(html).toContain("Filters");
    expect(html).not.toContain("Filters (");
    expect(html).not.toContain("Clear filters");
  });

  it("counts the active controls on the phone button and lists them as chips", () => {
    const html = renderToStaticMarkup(
      <AuditFilterBar
        filters={withFilters({
          who: "system",
          severity: ["warning", "critical"],
          person: { id: 9, label: "Ada" },
        })}
        onChange={noop}
      />,
    );
    expect(html).toContain("Filters (3)");
    expect(html).toContain("Who: System");
    expect(html).toContain("Severity: Warning, Critical");
    expect(html).toContain("Involving Ada");
    expect(html).toContain("Clear filters");
    expect(html).toContain("Remove the filter: Who: System");
  });

  it("keeps the search out of the count and says what a search reads", () => {
    const html = renderToStaticMarkup(
      <AuditFilterBar filters={withFilters({ q: "stripe" })} onChange={noop} />,
    );
    expect(html).not.toContain("Filters (");
    expect(html).toContain("Search reads recent entries only");
  });

  it("gives the phone controls a 44 px height", () => {
    const html = renderToStaticMarkup(
      <AuditFilterBar filters={EMPTY_AUDIT_FILTERS} onChange={noop} />,
    );
    expect(html).toContain("h-11");
  });

  it("carries no dash or middle dot in its copy", () => {
    const html = renderToStaticMarkup(
      <AuditFilterBar
        filters={withFilters({
          range: "custom",
          from: "2026-10-01",
          to: "2026-10-31",
          q: "x",
        })}
        onChange={noop}
      />,
    );
    expect(textOf(html)).not.toMatch(BANNED);
  });
});

describe("AuditFilterControls", () => {
  it("names every control when stacked for the sheet", () => {
    const text = textOf(
      renderToStaticMarkup(
        <AuditFilterControls
          stacked
          value={EMPTY_AUDIT_FILTERS}
          onChange={noop}
        />,
      ),
    );
    for (const label of ["Who", "Area", "Severity", "Event", "Date"]) {
      expect(text).toContain(label);
    }
    for (const who of ["All", "Staff", "Users", "System", "Integrations"]) {
      expect(text).toContain(who);
    }
    expect(text).not.toMatch(BANNED);
  });

  it("shows the two day inputs only for a custom range", () => {
    const off = renderToStaticMarkup(
      <AuditFilterControls value={EMPTY_AUDIT_FILTERS} onChange={noop} />,
    );
    const on = renderToStaticMarkup(
      <AuditFilterControls
        value={withFilters({ range: "custom", from: "2026-10-01" })}
        onChange={noop}
      />,
    );
    expect(off).not.toContain('type="date"');
    expect(on.match(/type="date"/g)).toHaveLength(2);
    expect(on).toContain("From (UTC day)");
    expect(on).toContain('value="2026-10-01"');
  });

  it("shows the chosen area and event on their triggers", () => {
    const text = textOf(
      renderToStaticMarkup(
        <AuditFilterControls
          value={withFilters({
            category: "subscriptions",
            event: "worker.failing",
          })}
          onChange={noop}
        />,
      ),
    );
    const html = renderToStaticMarkup(
      <AuditFilterControls
        value={withFilters({
          category: "subscriptions",
          event: "worker.failing",
        })}
        onChange={noop}
      />,
    );
    expect(text).toContain("Billing");
    expect(html).toContain('<option value="subscriptions" selected="">');
    expect(html).toContain('<option value="worker.failing" selected="">');
  });
});

describe("AuditExportMenu", () => {
  const props = {
    total: 1234,
    totalCapped: false,
    canExport: true,
    onNotify: noop,
  };

  it("is not drawn for a role without the export permission", () => {
    expect(
      renderToStaticMarkup(
        <AuditExportMenu
          {...props}
          canExport={false}
          filters={EMPTY_AUDIT_FILTERS}
        />,
      ),
    ).toBe("");
  });

  it("names the scope on its trigger", () => {
    const all = renderToStaticMarkup(
      <AuditExportMenu {...props} filters={EMPTY_AUDIT_FILTERS} />,
    );
    const some = renderToStaticMarkup(
      <AuditExportMenu {...props} filters={withFilters({ who: "staff" })} />,
    );
    expect(all).toContain("Export the full audit log");
    expect(some).toContain("Export the filtered audit log");
  });
});
