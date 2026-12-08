import { describe, it, expect } from "vitest";
import {
  AUDIT_URL_CLEARED,
  AUDIT_URL_KEYS,
  auditFiltersEqual,
  auditFiltersFromQuery,
  auditFiltersToQuery,
} from "@/components/admin/audit/audit-url-state";
import {
  EMPTY_AUDIT_FILTERS,
  type AuditFilters,
} from "@/components/admin/audit/audit-filters";

function toStrings(
  q: Record<string, string | null>,
): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(q).filter(([, v]) => v !== null),
  ) as Record<string, string>;
}

describe("auditFiltersFromQuery", () => {
  it("reads the documented link", () => {
    const f = auditFiltersFromQuery({
      tab: "audit",
      who: "system",
      area: "subscriptions",
      sev: "warning,critical",
      event: "worker.failing",
      range: "7d",
      q: "stripe",
      userId: "42",
      requestId: "req-1234abcd",
      ip: "203.0.113.9",
    });
    expect(f.who).toBe("system");
    expect(f.category).toBe("subscriptions");
    expect(f.severity).toEqual(["warning", "critical"]);
    expect(f.event).toBe("worker.failing");
    expect(f.range).toBe("7d");
    expect(f.q).toBe("stripe");
    expect(f.person).toEqual({ id: 42, label: "user #42" });
    expect(f.requestId).toBe("req-1234abcd");
    expect(f.ip).toBe("203.0.113.9");
  });

  it("reads the targetUserId link older account page links used", () => {
    expect(auditFiltersFromQuery({ targetUserId: "19" }).target).toEqual({
      id: 19,
      label: "user #19",
    });
  });

  it("turns dates into a custom range", () => {
    const f = auditFiltersFromQuery({ from: "2026-10-01", to: "2026-10-31" });
    expect(f.range).toBe("custom");
    expect(f.from).toBe("2026-10-01");
    expect(f.to).toBe("2026-10-31");
  });

  it("drops what it does not know instead of sending it to be refused", () => {
    const f = auditFiltersFromQuery({
      who: "constructor",
      area: "nope",
      sev: "info,loud",
      event: "not.an.event",
      range: "5y",
      from: "2026-02-31",
      userId: "1e3",
      adminId: "0",
      requestId: "short",
      ip: "<script>",
    });
    expect(f).toEqual({ ...EMPTY_AUDIT_FILTERS, severity: ["info"] });
  });

  it("never reads the user parameter, which opens an account", () => {
    expect(auditFiltersFromQuery({ user: "7" })).toEqual(EMPTY_AUDIT_FILTERS);
  });

  it("copes with an object that has no prototype", () => {
    expect(() => auditFiltersFromQuery(Object.create(null))).not.toThrow();
  });
});

describe("auditFiltersToQuery", () => {
  it("writes null for every key at its default, so a cleared filter leaves the URL", () => {
    const q = auditFiltersToQuery(EMPTY_AUDIT_FILTERS);
    expect(Object.keys(q).sort()).toEqual([...AUDIT_URL_KEYS].sort());
    expect(Object.values(q).every((v) => v === null)).toBe(true);
  });

  it("stores a preset as range, never as an absolute from", () => {
    const q = auditFiltersToQuery({ ...EMPTY_AUDIT_FILTERS, range: "30d" });
    expect(q.range).toBe("30d");
    expect(q.from).toBeNull();
  });

  it("never uses the user key", () => {
    expect(AUDIT_URL_KEYS as readonly string[]).not.toContain("user");
  });

  it("clears every key when the tab is left", () => {
    expect(Object.keys(AUDIT_URL_CLEARED).sort()).toEqual(
      [...AUDIT_URL_KEYS].sort(),
    );
  });

  it("round trips every control", () => {
    const full: AuditFilters = {
      category: "workers",
      who: "system",
      severity: ["warning", "critical"],
      event: "worker.failing",
      q: "boom",
      range: "custom",
      from: "2026-10-01",
      to: "2026-10-31",
      admin: { id: 2, label: "user #2" },
      target: { id: 3, label: "user #3" },
      person: { id: 4, label: "user #4" },
      requestId: "req-1234abcd",
      ip: "2001:db8::1",
    };
    expect(auditFiltersFromQuery(toStrings(auditFiltersToQuery(full)))).toEqual(
      full,
    );
    const preset: AuditFilters = {
      ...full,
      range: "90d",
      from: "",
      to: "",
    };
    expect(
      auditFiltersFromQuery(toStrings(auditFiltersToQuery(preset))),
    ).toEqual(preset);
  });
});

describe("auditFiltersEqual", () => {
  it("ignores a person's display name, which the URL does not carry", () => {
    const a = { ...EMPTY_AUDIT_FILTERS, admin: { id: 2, label: "Ada" } };
    const b = { ...EMPTY_AUDIT_FILTERS, admin: { id: 2, label: "user #2" } };
    expect(auditFiltersEqual(a, b)).toBe(true);
    expect(auditFiltersEqual(a, EMPTY_AUDIT_FILTERS)).toBe(false);
  });
});
