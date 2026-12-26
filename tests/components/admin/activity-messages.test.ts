import { describe, it, expect } from "vitest";
import en from "@/lib/i18n/messages/en/adminActivity.json";
import {
  AUDIT_AREA_GROUPS,
  AUDIT_RANGE_LABELS,
  AUDIT_SEVERITY_LABELS,
  AUDIT_WHO_LABELS,
} from "@/components/admin/audit/audit-filters";
import { AUDIT_SUBSYSTEM_LABELS } from "@/components/admin/config";
import {
  FAILURE_KINDS,
  FAILURE_KIND_LABELS,
} from "@/lib/scanner/failure-kinds";

// The English tables stay the source for docs and server code; the panel shows
// the message with the same id, so the two must not drift.
describe("adminActivity messages cover the tables they are shown from", () => {
  it.each([
    ["areas", AUDIT_SUBSYSTEM_LABELS, en.areas],
    ["range", AUDIT_RANGE_LABELS, en.range],
    ["who", AUDIT_WHO_LABELS, en.who],
    ["severity", AUDIT_SEVERITY_LABELS, en.severity],
    ["failureKinds", FAILURE_KIND_LABELS, en.failureKinds],
  ])("%s", (_name, table, messages) => {
    expect(messages).toEqual(table);
  });

  it("has a group name and an explanation for every id", () => {
    expect(
      Object.fromEntries(AUDIT_AREA_GROUPS.map((g) => [g.id, g.label])),
    ).toEqual(en.areaGroups);
    expect(Object.keys(en.failureExplanations).sort()).toEqual(
      [...FAILURE_KINDS].sort(),
    );
  });
});
