/**
 * The audit explorer's rows, drawer and states, rendered to static markup
 * (there is no DOM in this suite). Every kind of row has to render without
 * throwing, say who acted without leaning on a missing email, and carry no
 * dash or middle dot in its copy.
 */
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Table, TableBody } from "@/components/ui/table";
import { Sheet } from "@/components/ui/sheet";
import type { AuditEntry } from "@/components/admin/types";

vi.mock("next-intl", async (original) =>
  (await import("../../../_helpers/intl-hooks")).intlHooks(await original()),
);

const { AuditLog } = await import("@/components/admin/audit/audit-log");
const { AuditTableRow, AuditCard } =
  await import("@/components/admin/audit/audit-row");
const { AuditDrawerPanel, auditDrawerReducer } =
  await import("@/components/admin/audit/audit-drawer");
const { EMPTY_AUDIT_FILTERS } =
  await import("@/components/admin/audit/audit-filters");
const { getActionSentence, getChangeDiff } =
  await import("@/components/admin/utils");
const { AUDIT_SUBSYSTEM_LABELS, AUDIT_SEVERITY_META, ACTION_META } =
  await import("@/components/admin/config");
const { PLATFORM_AUDIT_EVENTS } = await import("@/lib/audit/registry");
const { AUDIT_SUBSYSTEMS } = await import("@/lib/audit/events");

const base: AuditEntry = {
  id: 1,
  action: "disable",
  details: "Disabled the account",
  created_at: "2026-01-01T00:00:00Z",
  ip_address: "203.0.113.9",
  admin_id: 2,
  admin_email: "staff@example.com",
  admin_name: "Staff",
  admin_avatar_url: null,
  actor_kind: "staff",
  target_user_id: 7,
  target_email: "ada@example.com",
  target_name: "Ada",
  target_avatar_url: null,
};

const system: AuditEntry = {
  ...base,
  id: 2,
  action: "worker.failing",
  details: null,
  ip_address: null,
  admin_id: null,
  admin_email: null,
  admin_name: null,
  actor_kind: "system",
  subsystem: "workers",
  severity: "warning",
  target_user_id: null,
  target_email: null,
  target_name: null,
  metadata: { worker: "reverify", consecutiveFailures: 3, lastError: "boom" },
};

const integration: AuditEntry = {
  ...system,
  id: 3,
  action: "billing.payment_failed",
  actor_kind: "integration",
  actor_label: "Stripe",
  subsystem: "subscriptions",
  severity: "critical",
  target_user_id: 7,
  target_email: "ada@example.com",
  target_name: "Ada",
  metadata: { plan: "pro", amountCents: 900, currency: "usd", pastDue: true },
};

const user: AuditEntry = {
  ...base,
  id: 4,
  action: "api_key.created",
  actor_kind: "user",
  admin_email: "ada@example.com",
  admin_name: "Ada",
  admin_id: 7,
  subsystem: "api_keys",
  severity: "info",
  target_user_id: null,
  target_email: null,
  target_name: null,
  target_type: "api_key",
  target_ref: "vr_ab12",
  metadata: { keyPrefix: "vr_ab12", name: "ci" },
};

const deleted: AuditEntry = {
  ...base,
  id: 5,
  admin_id: null,
  admin_email: null,
  admin_name: null,
  actor_label: "s***@example.com",
};

const longValue = "x".repeat(300);
const longRow: AuditEntry = {
  ...base,
  id: 6,
  target_name: longValue,
  details: longValue,
  metadata: { path: longValue },
  request_id: "req_abc123",
};

const all = [base, system, integration, user, deleted, longRow];

const actions = { onOpen: () => {}, canOpenUsers: true };

/** U+2014, U+2013 and U+00B7, built from code points so this file has none. */
const BANNED = new RegExp(
  `[${String.fromCharCode(0x2014)}${String.fromCharCode(0x2013)}${String.fromCharCode(0x00b7)}]`,
);

function textOf(html: string): string {
  return html.replace(/<[^>]*>/g, " ");
}

function logProps(over: Record<string, unknown> = {}) {
  return {
    auditLogs: all,
    auditPaging: false,
    auditPage: 1,
    auditTotalPages: 1,
    auditPageSize: 10,
    setAuditPageSize: () => {},
    fetchAudit: () => {},
    auditStats: null,
    auditTotal: all.length,
    filters: EMPTY_AUDIT_FILTERS,
    onFiltersChange: () => {},
    canOpenUsers: true,
    filterBar: null,
    exportMenu: null,
    ...over,
  };
}

describe("audit rows", () => {
  it("renders every kind as a table row and as a card", () => {
    for (const log of all) {
      const row = renderToStaticMarkup(
        <Table>
          <TableBody>
            <AuditTableRow log={log} selected={false} actions={actions} />
          </TableBody>
        </Table>,
      );
      const card = renderToStaticMarkup(
        <AuditCard log={log} selected={false} actions={actions} />,
      );
      for (const html of [row, card]) {
        expect(html, log.action).not.toMatch(/undefined|>null</);
        expect(textOf(html), log.action).not.toMatch(BANNED);
      }
    }
  });

  it("marks an automated row with a dashed rail, a muted surface and an area tag", () => {
    const html = renderToStaticMarkup(
      <AuditCard log={system} selected={false} actions={actions} />,
    );
    expect(html).toContain('data-actor-kind="system"');
    expect(html).toContain("bg-muted/20");
    expect(html).toContain("Workers");
    // A warning row is solid, not dashed: severity wins over "automated".
    expect(html).toContain("border-l-[hsl(var(--warning))]");
    expect(html).not.toContain("border-dashed");
  });

  it("draws an info system row with a dashed neutral rail", () => {
    const html = renderToStaticMarkup(
      <AuditCard
        log={{ ...system, severity: "info" }}
        selected={false}
        actions={actions}
      />,
    );
    expect(html).toContain("border-dashed");
  });

  it("uses the destructive token for a critical row and none for an info staff row", () => {
    const critical = renderToStaticMarkup(
      <AuditCard log={integration} selected={false} actions={actions} />,
    );
    expect(critical).toContain("border-l-destructive");
    expect(critical).toContain("Critical severity");
    const quiet = renderToStaticMarkup(
      <AuditCard log={user} selected={false} actions={actions} />,
    );
    expect(quiet).toContain("border-l-transparent");
    expect(quiet).not.toContain("severity</span>");
  });

  it("weights a destructive staff action by the registry's severity", () => {
    const html = renderToStaticMarkup(
      <AuditCard
        log={{ ...base, action: "delete_account" }}
        selected={false}
        actions={actions}
      />,
    );
    expect(html).toContain("border-l-[hsl(var(--warning))]");
  });

  it("names a non-user subject by type and reference", () => {
    const html = renderToStaticMarkup(
      <AuditCard log={user} selected={false} actions={actions} />,
    );
    expect(html).toContain("api_key: vr_ab12");
  });

  it("keeps an unbroken value from forcing the row wide", () => {
    const html = renderToStaticMarkup(
      <AuditCard log={longRow} selected={false} actions={actions} />,
    );
    expect(html).toContain("break-words");
  });

  it("gives the time its absolute form in title", () => {
    const html = renderToStaticMarkup(
      <AuditCard log={base} selected={false} actions={actions} />,
    );
    expect(html).toMatch(
      /<time[^>]*dateTime="2026-01-01T00:00:00Z"[^>]*title="/,
    );
  });
});

describe("the log around the rows", () => {
  it("renders the whole log with every kind of row", () => {
    const html = renderToStaticMarkup(<AuditLog {...logProps()} />);
    expect(textOf(html)).not.toMatch(BANNED);
    expect(html).toContain("Staff actions, account security and system events");
    expect(html).toContain("Former staff member");
    expect(html).not.toContain("s***@example.com");
  });

  it("shows a failed load as an alert with a retry, never as an empty log", () => {
    const html = renderToStaticMarkup(
      <AuditLog {...logProps({ auditLogs: [], loadError: "Server error" })} />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain("Could not load the audit log");
    expect(html).toContain("Try again");
    expect(html).not.toContain("No audit logs yet");
  });

  it("says nothing has happened only when the load succeeded", () => {
    const html = renderToStaticMarkup(
      <AuditLog {...logProps({ auditLogs: [], auditTotal: 0 })} />,
    );
    expect(html).toContain("No audit logs yet");
    expect(html).not.toContain('role="alert"');
  });

  it("offers a way out of a filtered-empty log", () => {
    const html = renderToStaticMarkup(
      <AuditLog
        {...logProps({
          auditLogs: [],
          auditTotal: 0,
          filters: { ...EMPTY_AUDIT_FILTERS, q: "nothing" },
        })}
      />,
    );
    expect(html).toContain("No matching logs found");
    expect(html).toContain("Clear filters");
  });

  it("counts a capped total as 10,000+ and says to narrow the filters", () => {
    const html = renderToStaticMarkup(
      <AuditLog
        {...logProps({
          auditTotal: 10_001,
          auditTotalCapped: true,
          auditTotalPages: 2,
          auditPage: 2,
        })}
      />,
    );
    expect(html).toContain("10,000+");
    expect(html).toContain("Narrow the filters to read further back.");
  });

  it("draws the filter bar and export menu it is given, and no controls of its own", () => {
    const html = renderToStaticMarkup(
      <AuditLog
        {...logProps({
          filterBar: <p>SLOT-FILTERS</p>,
          exportMenu: <p>SLOT-EXPORT</p>,
        })}
      />,
    );
    expect(html).toContain("SLOT-FILTERS");
    expect(html).toContain("SLOT-EXPORT");
    expect(html).not.toContain("Filter the audit log by category");
    expect(html).not.toContain("Export the full audit log");
  });
});

function panel(log: AuditEntry, over: Record<string, unknown> = {}) {
  return renderToStaticMarkup(
    <Sheet open>
      <AuditDrawerPanel
        log={log}
        hasPrev
        hasNext
        onPrev={() => {}}
        onNext={() => {}}
        onClose={() => {}}
        canOpenUsers
        {...over}
      />
    </Sheet>,
  );
}

describe("audit drawer", () => {
  it("lists the facts for a system row", () => {
    const html = panel(system);
    expect(html).toContain("Worker Failing");
    expect(html).toContain("2026-01-01 00:00:00 UTC");
    expect(html).toContain("System");
    expect(html).toContain("Workers");
    expect(html).toContain("Warning");
    expect(html).toContain("Copy link");
    expect(textOf(html)).not.toMatch(BANNED);
  });

  it("shows the metadata as a table with a raw JSON toggle and copy", () => {
    const html = panel(system);
    expect(html).toContain("consecutiveFailures");
    expect(html).toContain("Show raw JSON");
    expect(html).toContain("Copy");
  });

  it("says so when there is no metadata", () => {
    const html = panel({ ...base, metadata: null });
    expect(html).toContain("This entry carries no structured details.");
    expect(html).not.toContain("Show raw JSON");
  });

  it("links a request id to its rows and to the error logs", () => {
    const html = panel(longRow, { onFilterRequest: () => {} });
    expect(html).toContain("Rows with this request id");
    expect(html).toContain("tab=error-logs&amp;requestId=req_abc123");
  });

  it("offers the IP filter only when the page can apply it", () => {
    expect(panel(base)).not.toContain("Filter to this IP");
    expect(panel(base, { onFilterIp: () => {} })).toContain(
      "Filter to this IP",
    );
  });

  it("disables Previous and Next at the ends of the page", () => {
    const html = panel(base, { hasPrev: false, hasNext: false });
    expect(html.match(/disabled=""/g)?.length).toBe(2);
  });

  it("renders every variant, with long values wrapping", () => {
    for (const log of all) {
      const html = panel(log);
      expect(html, log.action).not.toMatch(/undefined|>null</);
      expect(textOf(html), log.action).not.toMatch(BANNED);
    }
    expect(panel(longRow)).toContain("break-words");
  });

  it("links an account subject only for a role that can open it", () => {
    expect(panel(integration)).toContain("tab=users&amp;user=7");
    expect(panel(integration, { canOpenUsers: false })).not.toContain(
      "tab=users&amp;user=7",
    );
  });

  it("does not repeat the details when they are the sentence", () => {
    const sentence = getActionSentence(system);
    const html = panel({ ...system, details: sentence });
    expect(html).not.toContain('aria-label="Details"');
    expect(panel({ ...system, details: "Said by a person" })).toContain(
      'aria-label="Details"',
    );
  });
});

describe("getChangeDiff", () => {
  it("reads a structured before and after", () => {
    expect(
      getChangeDiff({
        details: null,
        metadata: { key: "MAX_SCANS", from: 5, to: 10 },
      }),
    ).toEqual({ field: "MAX_SCANS", from: "5", to: "10", secret: false });
  });

  it("hides the values of a secret setting", () => {
    const html = panel({
      ...base,
      action: "system_setting_changed",
      metadata: { key: "SMTP_PASS", from: "old", to: "new", secret: true },
    });
    expect(html).toContain("hidden");
    expect(html).not.toContain(">new<");
    expect(html).not.toContain(">old<");
  });

  it("falls back to reading the sentence of an older row", () => {
    expect(
      getChangeDiff({
        details: 'Changed "Name" from "A" to "B"',
        metadata: null,
      }),
    ).toMatchObject({ field: "Name", from: "A", to: "B", secret: false });
    expect(
      getChangeDiff({ details: "Disabled it", metadata: null }),
    ).toBeNull();
  });
});

describe("auditDrawerReducer", () => {
  const ids = [10, 20, 30];

  it("opens and closes", () => {
    expect(auditDrawerReducer({ id: null }, { type: "open", id: 20 })).toEqual({
      id: 20,
    });
    expect(auditDrawerReducer({ id: 20 }, { type: "close" })).toEqual({
      id: null,
    });
  });

  it("steps through the page", () => {
    expect(auditDrawerReducer({ id: 20 }, { type: "next", ids })).toEqual({
      id: 30,
    });
    expect(auditDrawerReducer({ id: 20 }, { type: "prev", ids })).toEqual({
      id: 10,
    });
  });

  it("stays put at either edge instead of wrapping", () => {
    expect(auditDrawerReducer({ id: 30 }, { type: "next", ids })).toEqual({
      id: 30,
    });
    expect(auditDrawerReducer({ id: 10 }, { type: "prev", ids })).toEqual({
      id: 10,
    });
  });

  it("has no neighbours for a row that is not on the page, or when shut", () => {
    expect(auditDrawerReducer({ id: 99 }, { type: "next", ids })).toEqual({
      id: 99,
    });
    expect(auditDrawerReducer({ id: null }, { type: "next", ids })).toEqual({
      id: null,
    });
  });
});

/** One plausible value per declared field, by its type. */
function exampleMetadata(
  fields: Record<string, { type: string; of?: string }> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, spec] of Object.entries(fields ?? {})) {
    out[key] =
      spec.type === "number"
        ? 3
        : spec.type === "boolean"
          ? true
          : spec.type === "list"
            ? spec.of === "number"
              ? [1, 2]
              : ["a", "b"]
            : spec.type === "counts"
              ? { scans: 2 }
              : "value";
  }
  return out;
}

describe("the registry as the explorer reads it", () => {
  it("writes a sentence for every platform event, with and without metadata", () => {
    for (const [name, def] of Object.entries(PLATFORM_AUDIT_EVENTS)) {
      const fields = (def as { fields?: Record<string, { type: string }> })
        .fields;
      for (const metadata of [exampleMetadata(fields), null]) {
        const sentence = getActionSentence({
          ...system,
          action: name,
          metadata,
        });
        expect(sentence, name).toBeTruthy();
        expect(sentence, name).not.toMatch(/undefined|null|\{|\}/);
        expect(sentence, name).not.toMatch(BANNED);
      }
    }
  });

  it("labels every subsystem the registry can emit, in plain words", () => {
    for (const id of AUDIT_SUBSYSTEMS) {
      expect(AUDIT_SUBSYSTEM_LABELS[id], id).toBeTruthy();
      expect(AUDIT_SUBSYSTEM_LABELS[id], id).not.toMatch(BANNED);
    }
    expect(AUDIT_SUBSYSTEM_LABELS.subscriptions).toBe("Billing");
  });

  it("has a tone for each severity and no icon on the action table", () => {
    for (const severity of ["info", "warning", "critical"] as const) {
      expect(AUDIT_SEVERITY_META[severity].cls).toMatch(/\bbg-/);
    }
    for (const meta of Object.values(ACTION_META)) {
      expect(meta).not.toHaveProperty("icon");
    }
  });
});
