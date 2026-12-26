/**
 * The audit section of /docs/administration, rendered, because what it has to
 * get right is what ends up on the page: every actor kind and severity the
 * registry knows, both retention classes with the windows the settings ship
 * with, the Former staff member label and what the ops role may read.
 */
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AUDIT_ACTOR_KINDS, AUDIT_SEVERITIES } from "@/lib/audit/events";
import { AUDIT_SUBSYSTEM_LABELS } from "@/components/admin/config";
import {
  CONFIG_CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS,
  CONFIG_CLEANUP_SYSTEM_EVENTS_RETENTION_DAYS,
} from "@/lib/config/config-values";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);
vi.mock("@/app/docs/docs-toc-spy", () => ({ DocsTocSpy: () => null }));

import AdministrationPage from "@/app/docs/administration/page";

function auditSection(): string {
  const html = renderToStaticMarkup(AdministrationPage());
  const text = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
  const start = text.indexOf("Every row records who or what acted");
  const end = text.indexOf("An admin or super admin can sign in as a user");
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return text.slice(start, end);
}

describe("/docs/administration audit log section", () => {
  const section = auditSection();

  it("names every actor kind and every severity in the registry", () => {
    for (const kind of AUDIT_ACTOR_KINDS) expect(section).toContain(kind);
    for (const severity of AUDIT_SEVERITIES) {
      expect(section).toContain(severity);
    }
  });

  it("lists every area the Area filter offers", () => {
    for (const label of Object.values(AUDIT_SUBSYSTEM_LABELS)) {
      expect(section).toContain(label);
    }
  });

  it("states both retention classes with the shipped windows and settings", () => {
    expect(section).toContain("CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS");
    expect(section).toContain("CLEANUP_SYSTEM_EVENTS_RETENTION_DAYS");
    expect(section).toContain(
      `${CONFIG_CLEANUP_SYSTEM_EVENTS_RETENTION_DAYS} days`,
    );
    expect(section).toContain(
      `${CONFIG_CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS} days`,
    );
    // The two classes differ in whether the cleanup archives first.
    expect(section).toContain("Yes, into the compliance archive");
    expect(section).toContain("No, deleted");
  });

  it("says a deleted staff member's rows read Former staff member", () => {
    expect(section).toContain("Former staff member");
  });

  it("says the ops role reads system events but not account actions", () => {
    expect(section).toMatch(
      /ops role reads the system, user and integration events/,
    );
    expect(section).toMatch(/does not read staff actions on accounts/);
  });

  it("uses no em dash, en dash or middle dot", () => {
    expect(section).not.toMatch(/[—–·]/);
  });
});
