/**
 * The admin page's shell: what it waits for, what a failed request does to it,
 * and how a link to another tab moves.
 *
 * The page is a client component that fetches from effects, which a static
 * render never runs, so these read its source for the structure that matters.
 * The pure decisions (the gate, the failure view) are tested for real in
 * tests/lib/admin/admin-gate.test.ts.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PAGE = readFileSync(
  join(__dirname, "..", "..", "..", "app", "admin", "page.tsx"),
  "utf8",
);

/** The text between the first `start` and the next `end` after it. */
function between(start: string, end: string): string {
  const a = PAGE.indexOf(start);
  expect(a, `${start} not found`).toBeGreaterThan(-1);
  const b = PAGE.indexOf(end, a + start.length);
  return PAGE.slice(a, b === -1 ? undefined : b);
}

describe("what the page waits for", () => {
  it("seeds the caller's role from the session, so no tab waits for the users request to learn it", () => {
    expect(PAGE).toMatch(/serverRole \?\? me\?\.role \?\? "user"/);
  });

  it("holds the panel for the users request on the Users tab only", () => {
    expect(PAGE).toMatch(
      /dataLoading: loading && tabNeedsUserList\(activeTab\)/,
    );
  });

  it("redirects off a hidden tab once auth resolves, not once the users request does", () => {
    const effect = between(
      "if (authLoading || ALL_ADMIN_TABS.length === 0)",
      "}, [",
    );
    expect(effect).toContain("handleTabChange(ALL_ADMIN_TABS[0].key)");
    expect(PAGE).toContain("}, [authLoading, callerRole]);");
  });

  it("still fires the users request on mount, which carries the 403 and 2FA verdicts", () => {
    expect(between('fetchData(1, "", true, 10);', "}, [")).not.toContain(
      "fetchStats",
    );
    expect(PAGE).toMatch(/fetchData\(1, "", true, 10\)/);
    expect(PAGE).toContain('data?.code === "2fa_required"');
  });

  it("loads the counters when the Users tab first shows and the badge catalogue when a record opens", () => {
    const mount = between(
      'fetchData(1, "", true, 10);',
      "}, [fetchData, fetchHealth]",
    );
    expect(mount).not.toContain("fetchStats");
    expect(mount).not.toContain("fetchAllBadges");
    expect(PAGE).toMatch(
      /activeTab !== "users" \|\| statsRequestedRef\.current/,
    );
    expect(PAGE).toMatch(
      /openUserId === undefined \|\| badgesLoadedRef\.current/,
    );
  });
});

describe("a failed users request", () => {
  it("takes over the page only for the initial load", () => {
    const failer = between("const failUsersLoad", "const fetchData");
    expect(failer).toContain('usersFailureView(isInitial) === "page"');
    expect(failer).toContain("setLoadFailedStatus(status)");
    expect(failer).toMatch(/setToast\(/);
  });

  it("routes every failure path of fetchData through it", () => {
    const body = between("const fetchData", "// The aggregate counters");
    expect(body).not.toMatch(/setLoadFailedStatus\((?!null)/);
    expect((body.match(/failUsersLoad\(/g) ?? []).length).toBe(3);
  });

  it("shows a failed search as stale rows with an inline alert, not silence", () => {
    const search = between(
      "// Debounced server-side search",
      "// Debounced teams search",
    );
    expect(search).toContain("setSearchFailed(true)");
    expect(search).toContain("setSearchFailed(false)");
    expect(search).not.toContain("/* ignore */");
    expect(PAGE).toContain("searchFailed &&");
  });

  it("gives the Audit Log a load error rather than an empty list", () => {
    const audit = between(
      "const fetchAudit = useCallback",
      "const applyAuditFilters",
    );
    expect(audit).toContain("setAuditLoadError(null)");
    expect(
      (audit.match(/setAuditLoadError\("|setAuditLoadError\(\s*res/g) ?? [])
        .length,
    ).toBeGreaterThan(1);
    expect(PAGE).toContain("loadError={auditLoadError}");
  });
});

describe("links between tabs", () => {
  it("provides client navigation that writes history and re-reads the query", () => {
    const nav = between("const navigateAdmin", "useEffect(");
    expect(nav).toContain('window.history.pushState(null, "", href)');
    expect(nav).toContain("handleQueryChange()");
    expect(PAGE).toContain("<AdminNavProvider value={navigateAdmin}>");
  });

  it.each([
    ["components/admin/audit/audit-log.tsx"],
    ["components/admin/features/security-alerts-manager.tsx"],
    ["components/admin/features/support-inbox.tsx"],
  ])("%s links to a user with AdminLink, not a hard anchor", (file) => {
    const source = readFileSync(
      join(__dirname, "..", "..", "..", file),
      "utf8",
    );
    expect(source).toContain("<AdminLink");
    expect(source).not.toMatch(
      /<a\s+href=\{`(\$\{ROUTES\.ADMIN\}|\/admin)\?tab=users/,
    );
  });
});

describe("an expired step-up reaches the confirmation", () => {
  it("copies stepUp from the response into handleAction's result", () => {
    const body = between("async function handleAction(", "const searchInitRef");
    expect(body).toMatch(/data\.stepUp === true/);
  });
});
