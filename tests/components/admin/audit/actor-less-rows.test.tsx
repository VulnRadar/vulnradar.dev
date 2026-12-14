/**
 * A row with no staff member must render. Once the audit table can hold a
 * system event, or a row whose staff account was deleted, admin_email is null,
 * and `admin_email.split("@")` threw in render and took the whole admin panel
 * to its error boundary.
 */
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { AuditEntry } from "@/components/admin/types";

vi.mock("next-intl", async (original) =>
  (await import("../../../_helpers/intl-hooks")).intlHooks(await original()),
);

const { AuditLog } = await import("@/components/admin/audit/audit-log");
const { ActorCell } = await import("@/components/admin/audit/audit-actor");
const { EMPTY_AUDIT_FILTERS } =
  await import("@/components/admin/audit/audit-filters");
const { auditActorName, getActionSentence } =
  await import("@/components/admin/utils");

const base: AuditEntry = {
  id: 1,
  action: "disable",
  details: "Disabled the account",
  created_at: "2026-01-01T00:00:00Z",
  ip_address: null,
  admin_id: null,
  admin_email: null,
  admin_name: null,
  admin_avatar_url: null,
  target_user_id: null,
  target_email: null,
  target_name: null,
  target_avatar_url: null,
};

const rows: Record<string, AuditEntry> = {
  system: { ...base, actor_kind: "system" },
  integration: { ...base, actor_kind: "integration", actor_label: "Stripe" },
  deleted: { ...base, actor_kind: "staff", actor_label: "a***@example.com" },
  unknown: base,
};

function renderLog(logs: AuditEntry[]) {
  return renderToStaticMarkup(
    <AuditLog
      auditLogs={logs}
      auditPaging={false}
      auditPage={1}
      auditTotalPages={1}
      auditPageSize={10}
      setAuditPageSize={() => {}}
      fetchAudit={() => {}}
      auditStats={null}
      auditTotal={logs.length}
      filters={EMPTY_AUDIT_FILTERS}
      onFiltersChange={() => {}}
      canOpenUsers
      filterBar={null}
      exportMenu={null}
    />,
  );
}

describe("auditActorName", () => {
  it("names each kind of row with no staff member", () => {
    expect(auditActorName(rows.system)).toBe("System");
    expect(auditActorName(rows.integration)).toBe("Stripe");
    expect(auditActorName(rows.deleted)).toBe("Former staff member");
    expect(auditActorName(rows.unknown)).toBe("Unknown");
  });

  it("shows a deleted staff member's label as written, with no prefix", () => {
    expect(
      auditActorName({
        ...base,
        actor_kind: "staff",
        actor_label: "Former staff member",
      }),
    ).toBe("Former staff member");
    expect(
      auditActorName({ ...base, actor_kind: "staff", actor_label: null }),
    ).toBe("Unknown");
  });

  it("prefers the name, then the email's local part", () => {
    expect(
      auditActorName({
        ...base,
        admin_email: "ada@example.com",
        admin_name: "Ada L",
      }),
    ).toBe("Ada L");
    expect(auditActorName({ ...base, admin_email: "ada@example.com" })).toBe(
      "ada",
    );
  });
});

describe("getActionSentence", () => {
  it("does not throw on a null admin and never prints null", () => {
    for (const row of Object.values(rows)) {
      const sentence = getActionSentence(row);
      expect(sentence).not.toMatch(/null|undefined/);
    }
  });
});

describe("rows with no staff member", () => {
  it("renders every variant, desktop table and mobile cards, without throwing", () => {
    const html = renderLog(
      Object.values(rows).map((r, i) => ({ ...r, id: i + 1 })),
    );
    expect(html).toContain("System");
    expect(html).toContain("Stripe");
    expect(html).toContain("Former staff member");
    expect(html).not.toContain("a***@example.com");
    expect(html).toContain("Unknown");
    expect(html).not.toMatch(/>null<|undefined/);
  });

  it("does not offer to filter to a person who is not there", () => {
    const html = renderLog([rows.system]);
    expect(html).not.toContain("Filter to actions by");
  });

  it("draws a glyph, not an avatar, for the actor", () => {
    const html = renderToStaticMarkup(<ActorCell log={rows.system} />);
    expect(html).toContain("<svg");
    expect(html).not.toContain("<img");
  });
});
