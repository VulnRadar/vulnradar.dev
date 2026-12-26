/**
 * A failed load is not an empty list.
 *
 * Error Logs, Email Logs, Hosts and Shares and the Audit Log each answered a
 * failed request with their "nothing here yet" copy: "No errors captured ...
 * that's a good sign" on the page an operator opens when the server is
 * unhealthy, "No audit logs yet" over a log that could not be read. Each now
 * says the request failed and offers a retry, and the empty copy stays
 * reachable for a list that really is empty.
 *
 * The Audit Log renders for real. The other two fetch from effects, which a
 * static render never runs, so their wiring is read from the source, as
 * tests/app/admin/failed-fetch-states.test.ts does.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import en from "@/lib/i18n/messages/en/adminSystem.json";

vi.mock("next-intl", async (original) =>
  (await import("../../../_helpers/intl-hooks")).intlHooks(await original()),
);

const { AuditLog } = await import("@/components/admin/audit/audit-log");
const { EMPTY_AUDIT_FILTERS } =
  await import("@/components/admin/audit/audit-filters");

function audit(over: { loadError?: string | null; paging?: boolean }) {
  return renderToStaticMarkup(
    <AuditLog
      auditLogs={[]}
      auditPaging={over.paging ?? false}
      auditPage={1}
      auditTotalPages={1}
      auditPageSize={10}
      setAuditPageSize={() => {}}
      fetchAudit={() => {}}
      auditStats={null}
      auditTotal={0}
      filters={EMPTY_AUDIT_FILTERS}
      onFiltersChange={() => {}}
      canOpenUsers={false}
      loadError={over.loadError}
      filterBar={null}
      exportMenu={null}
    />,
  );
}

describe("Audit Log", () => {
  it("says the log could not be loaded, never that it is empty", () => {
    const html = audit({ loadError: "The audit log request failed." });
    expect(html).toContain("Could not load the audit log");
    expect(html).toContain("The audit log request failed.");
    expect(html).toContain("Try again");
    expect(html).not.toContain("No audit logs yet");
  });

  it("still shows its empty state for a log that really has nothing", () => {
    const html = audit({ loadError: null });
    expect(html).toContain("No audit logs yet");
    expect(html).not.toContain("Could not load the audit log");
  });
});

const read = (...p: string[]) =>
  readFileSync(join(__dirname, "..", "..", "..", "..", ...p), "utf8");

describe.each([
  {
    name: "Error Logs",
    file: ["components", "admin", "features", "error-logs-manager.tsx"],
    messages: en.errorLogs,
    failed: "Could not load the error log",
    emptyTitle: "No errors captured",
  },
  {
    name: "Email Logs",
    file: ["components", "admin", "features", "email-logs-manager.tsx"],
    messages: en.emailLogs,
    failed: "Could not load the email log",
    emptyTitle: "No emails logged",
  },
])("$name", ({ file, messages, failed, emptyTitle }) => {
  const source = read(...file);
  const empty = 'title={t("emptyTitle")}';

  it("records a failed request, and clears the rows that belonged to another query", () => {
    expect(source).toMatch(/setLoadError\(null\)/);
    expect(source).toMatch(/setLogs\(\[\]\)/);
    // Once for a non-OK answer and once for a dropped connection.
    expect((source.match(/setLogs\(\[\]\)/g) ?? []).length).toBe(2);
  });

  it("puts the error state ahead of the empty one, with a retry", () => {
    expect(source).toContain('view === "error"');
    expect(source).toContain('tone="error"');
    expect(source).toContain('title={t("loadFailedTitle")}');
    expect(source).toContain('t("tryAgain")');
    expect(messages.loadFailedTitle).toBe(failed);
    expect(messages.tryAgain).toBe("Try again");
    expect(messages.emptyTitle).toBe(emptyTitle);
    expect(source).toContain(empty);
    expect(source.indexOf('view === "error"')).toBeLessThan(
      source.indexOf(empty),
    );
  });

  it("decides the view with listViewState, so empty is unreachable on error", () => {
    expect(source).toMatch(/listViewState\(\{/);
  });
});

describe("Hosts and Shares", () => {
  const source = read("components", "admin", "features", "content-manager.tsx");

  it("treats a 401 like the 403 it is, not as a server fault", () => {
    expect(source).toMatch(/res\.status === 403 \|\| res\.status === 401/);
  });
});
