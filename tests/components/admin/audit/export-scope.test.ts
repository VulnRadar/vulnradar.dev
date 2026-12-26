import { readFileSync } from "node:fs";
import en from "@/lib/i18n/messages/en/adminActivity.json";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  EMPTY_AUDIT_FILTERS,
  auditExportParams,
} from "@/components/admin/audit/audit-filters";

// The export route answers 400 to an unfiltered request without scope=all and
// otherwise exports what the filters match, so the menu sends the filters on
// screen and asks for everything only when there are none.
describe("audit log export query", () => {
  it("asks for the full log by name when no filter is on", () => {
    const params = auditExportParams(EMPTY_AUDIT_FILTERS, "csv");
    expect(params.get("scope")).toBe("all");
    expect(params.get("format")).toBe("csv");
  });

  it("sends the filters and never scope=all when one is on", () => {
    const params = auditExportParams(
      { ...EMPTY_AUDIT_FILTERS, category: "security", q: " login " },
      "json",
    );
    expect(params.get("scope")).toBeNull();
    expect(params.get("subsystem")).toBe("security");
    expect(params.get("q")).toBe("login");
    expect(params.get("format")).toBe("json");
  });

  it("sends the range as a cutoff, not as a label", () => {
    const params = auditExportParams(
      { ...EMPTY_AUDIT_FILTERS, range: "24h" },
      "csv",
      Date.UTC(2026, 0, 2),
    );
    expect(params.get("from")).toBe("2026-01-01T00:00:00.000Z");
    expect(params.get("scope")).toBeNull();
  });
});

describe("audit log export menu", () => {
  it("uses the shared query and labels the scope it sends", () => {
    const src = readFileSync(
      path.join(process.cwd(), "components/admin/audit/audit-export-menu.tsx"),
      "utf8",
    );
    expect(src).toContain('t("export.everything")');
    expect(src).toContain('t("export.thisView")');
    expect(en.export.everything).toBe("Everything");
    expect(en.export.thisView).toBe("This view");
    expect(src).toContain("auditExportParams(filters, format)");
  });
});
