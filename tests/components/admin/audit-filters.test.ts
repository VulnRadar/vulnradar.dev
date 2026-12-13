import { describe, it, expect } from "vitest";
import {
  AUDIT_AREA_GROUPS,
  EMPTY_AUDIT_FILTERS,
  auditEventOptions,
  auditExportAllParams,
  auditExportParams,
  auditFilterChips,
  auditFilterParams,
  hasActiveAuditFilters,
  isAuditDay,
  type AuditFilters,
} from "@/components/admin/audit/audit-filters";
import { AUDIT_SUBSYSTEMS } from "@/lib/audit/events";

const NOW = Date.parse("2026-10-10T12:00:00.000Z");
const withFilters = (patch: Partial<AuditFilters>): AuditFilters => ({
  ...EMPTY_AUDIT_FILTERS,
  ...patch,
});

describe("auditFilterParams", () => {
  it("sends nothing for the empty filter", () => {
    expect(auditFilterParams(EMPTY_AUDIT_FILTERS, NOW).toString()).toBe("");
  });

  it("turns each control into the parameter the route reads", () => {
    const params = auditFilterParams(
      withFilters({
        who: "system",
        category: "security",
        severity: ["warning", "critical"],
        event: "worker.failing",
        q: "  203.0.113.9 ",
        range: "7d",
        admin: { id: 4, label: "Ada" },
        target: { id: 19, label: "user #19" },
        person: { id: 21, label: "user #21" },
        requestId: "req-1234abcd",
        ip: " 203.0.113.9 ",
      }),
      NOW,
    );
    expect(params.get("actor")).toBe("system");
    expect(params.get("subsystem")).toBe("security");
    expect(params.get("severity")).toBe("warning,critical");
    expect(params.get("event")).toBe("worker.failing");
    expect(params.get("q")).toBe("203.0.113.9");
    expect(params.get("adminId")).toBe("4");
    expect(params.get("targetUserId")).toBe("19");
    expect(params.get("userId")).toBe("21");
    expect(params.get("requestId")).toBe("req-1234abcd");
    expect(params.get("ip")).toBe("203.0.113.9");
    expect(params.get("from")).toBe("2026-10-03T12:00:00.000Z");
  });

  it.each([
    ["24h", "2026-10-09T12:00:00.000Z"],
    ["30d", "2026-09-10T12:00:00.000Z"],
    ["90d", "2026-07-12T12:00:00.000Z"],
  ] as const)(
    "measures the %s range from the clock it is given",
    (range, from) => {
      expect(auditFilterParams(withFilters({ range }), NOW).get("from")).toBe(
        from,
      );
    },
  );

  it("covers the whole of both end days for a custom range", () => {
    const params = auditFilterParams(
      withFilters({ range: "custom", from: "2026-10-01", to: "2026-10-31" }),
      NOW,
    );
    expect(params.get("from")).toBe("2026-10-01T00:00:00.000Z");
    expect(params.get("to")).toBe("2026-10-31T23:59:59.999Z");
  });

  it("sends nothing for a custom range with no days, or with a bad one", () => {
    expect(
      auditFilterParams(withFilters({ range: "custom" }), NOW).toString(),
    ).toBe("");
    expect(
      auditFilterParams(
        withFilters({ range: "custom", from: "2026-02-31", to: "junk" }),
        NOW,
      ).toString(),
    ).toBe("");
  });

  it("never sends the person's label, which is only for the chip", () => {
    const params = auditFilterParams(
      withFilters({ target: { id: 5, label: "secret@example.test" } }),
      NOW,
    );
    expect(params.toString()).not.toContain("secret");
  });

  it("lists every area the server knows, once", () => {
    const listed = AUDIT_AREA_GROUPS.flatMap((g) => g.areas);
    expect([...listed].sort()).toEqual([...AUDIT_SUBSYSTEMS].sort());
  });
});

describe("hasActiveAuditFilters", () => {
  it("is false for the empty filter, a blank search and a custom range with no days", () => {
    expect(hasActiveAuditFilters(EMPTY_AUDIT_FILTERS)).toBe(false);
    expect(hasActiveAuditFilters(withFilters({ q: "   " }))).toBe(false);
    expect(hasActiveAuditFilters(withFilters({ range: "custom" }))).toBe(false);
  });

  it.each<Partial<AuditFilters>>([
    { category: "roles" },
    { who: "user" },
    { severity: ["critical"] },
    { event: "disable" },
    { range: "24h" },
    { range: "custom", from: "2026-10-01" },
    { admin: { id: 1, label: "x" } },
    { target: { id: 1, label: "x" } },
    { person: { id: 1, label: "x" } },
    { requestId: "req-1234abcd" },
    { ip: "203.0.113.9" },
  ])("is true when %o is set", (patch) => {
    expect(hasActiveAuditFilters(withFilters(patch))).toBe(true);
  });
});

describe("auditFilterChips", () => {
  it("has none for the empty filter and none for the search box", () => {
    expect(auditFilterChips(EMPTY_AUDIT_FILTERS)).toEqual([]);
    expect(auditFilterChips(withFilters({ q: "login" }))).toEqual([]);
  });

  it("says each control in words and carries what removes it", () => {
    const chips = auditFilterChips(
      withFilters({
        who: "integration",
        category: "subscriptions",
        severity: ["warning", "critical"],
        range: "custom",
        from: "2026-10-01",
        to: "2026-10-31",
        person: { id: 3, label: "Ada" },
      }),
    );
    expect(chips.map((c) => c.label)).toEqual([
      "Who: Integrations",
      "Area: Billing",
      "Severity: Warning, Critical",
      "2026-10-01 to 2026-10-31",
      "Involving Ada",
    ]);
    const cleared = chips.reduce(
      (acc, c) => ({ ...acc, ...c.clear }),
      withFilters({}),
    );
    expect(cleared.who).toBe("all");
    expect(cleared.severity).toEqual([]);
    expect(cleared.range).toBe("all");
    expect(cleared.person).toBeNull();
  });

  it("uses no dash or middle dot", () => {
    const text = auditFilterChips(
      withFilters({ range: "custom", from: "2026-10-01", severity: ["info"] }),
    )
      .map((c) => c.label)
      .join(" ");
    expect(text).not.toMatch(/[‒-―·]/);
  });
});

describe("auditEventOptions", () => {
  it("narrows to one area and sorts by label", () => {
    const options = auditEventOptions("security");
    expect(options.length).toBeGreaterThan(0);
    expect(options.every((o) => o.subsystem === "security")).toBe(true);
    const labels = options.map((o) => o.label);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b)));
  });

  it("lists every area's events when no area is chosen", () => {
    expect(auditEventOptions("all").length).toBeGreaterThan(
      auditEventOptions("security").length,
    );
  });
});

describe("isAuditDay", () => {
  it("accepts a real day and rejects the rest", () => {
    expect(isAuditDay("2026-02-28")).toBe(true);
    expect(isAuditDay("2026-02-30")).toBe(false);
    expect(isAuditDay("2026-2-3")).toBe(false);
    expect(isAuditDay("")).toBe(false);
  });
});

describe("export queries", () => {
  it("asks for the whole log by name", () => {
    expect(auditExportAllParams("json").toString()).toBe(
      "format=json&scope=all",
    );
    expect(auditExportParams(EMPTY_AUDIT_FILTERS, "csv").get("scope")).toBe(
      "all",
    );
  });

  it("sends the filters and never scope=all when one is on", () => {
    const params = auditExportParams(
      withFilters({ who: "staff", q: " login " }),
      "csv",
    );
    expect(params.get("scope")).toBeNull();
    expect(params.get("actor")).toBe("staff");
    expect(params.get("q")).toBe("login");
  });
});
