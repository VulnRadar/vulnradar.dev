/**
 * The activation line on the Users tab: each number beside its label, a share
 * of the group it was drawn from, and a plain zero when there is nothing to
 * take a share of.
 */
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next-intl", async (original) =>
  (await import("../../../_helpers/intl-hooks")).intlHooks(await original()),
);

const { UsersTab } = await import("@/components/admin/users/users-tab");

const activation = {
  new_accounts_30d: 40,
  with_completed_scan: 30,
  with_active_schedule: 10,
  with_active_webhook: 4,
  returned_after_7d: 12,
  with_two_factor: 8,
  watch_reminded: 9,
  watch_reminded_scheduled: 3,
  dormant_noted: 20,
  dormant_noted_returned: 5,
};

const stats = {
  total_users: 100,
  total_scans: 500,
  active_api_keys: 0,
  active_schedules: 0,
  active_webhooks: 0,
  users_with_2fa: 0,
  scans_24h: 0,
  new_users_7d: 0,
  disabled_users: 0,
  shared_scans: 0,
  activation,
};

function render(a: Partial<typeof activation> = {}) {
  const props = {
    stats: { ...stats, activation: { ...activation, ...a } },
    users: [],
    page: 1,
    totalPages: 1,
    total: 0,
    pageSize: 10,
    searchQuery: "",
    onSearchQueryChange: () => {},
    searchLoading: false,
    filters: { status: "all", role: "all", plan: "all", billing: "all" },
    onFiltersChange: () => {},
    sort: { column: null, direction: null },
    onToggleSort: () => {},
    onRefresh: () => {},
    onPageChange: () => {},
    onPageSizeChange: () => {},
    onOpenUser: () => {},
  };
  return renderToStaticMarkup(
    <UsersTab {...(props as unknown as Parameters<typeof UsersTab>[0])} />,
  );
}

/** The count printed on the tile for `label`, with its share as "30 (75%)". */
function valueOf(html: string, label: string): string | undefined {
  const tile = new RegExp(
    `>([^<]*)(?:<span[^>]*>([^<]*)</span>)?</span><span[^>]*>${label}</span>`,
  ).exec(html);
  if (!tile) return undefined;
  return tile[2] ? `${tile[1]} (${tile[2]})` : tile[1];
}

describe("Users tab stat strips", () => {
  it("renders every number with its label", () => {
    const html = render();
    expect(valueOf(html, "Signed up")).toBe("40");
    expect(valueOf(html, "Ran a scan")).toBe("30 (75%)");
    expect(valueOf(html, "Active schedule")).toBe("10 (25%)");
    expect(valueOf(html, "Active webhook")).toBe("4 (10%)");
    expect(valueOf(html, "Back a week later")).toBe("12 (30%)");
    expect(valueOf(html, "2FA on")).toBe("8 (20%)");
    expect(valueOf(html, "Watch reminders")).toBe("9");
    expect(valueOf(html, "Scheduled within 7d")).toBe("3 (33%)");
    expect(valueOf(html, "Dormant notes")).toBe("20");
    expect(valueOf(html, "Scanned within 14d")).toBe("5 (25%)");
  });

  it("prints a bare zero, not 0 (0%), and no share of an empty group", () => {
    const html = render({
      new_accounts_30d: 0,
      with_completed_scan: 0,
      watch_reminded: 0,
      watch_reminded_scheduled: 0,
    });
    expect(valueOf(html, "Signed up")).toBe("0");
    expect(valueOf(html, "Ran a scan")).toBe("0");
    expect(valueOf(html, "Scheduled within 7d")).toBe("0");
    expect(html).not.toContain("(0%)");
    expect(html).not.toContain("NaN");
  });

  it("groups the tiles in headed strips, with no details list", () => {
    const html = render();
    for (const h of [
      "Accounts",
      "Usage",
      "Signups in the last 30 days",
      "Lifecycle emails",
    ])
      expect(html).toContain(h);
    expect(html).not.toContain("<dl");
  });

  it("opens with the accounts tiles, Disabled and Google-only among them", () => {
    const html = render();
    for (const l of [
      "Total users",
      "Scans (24h)",
      "New users (7d)",
      "Disabled",
      "Google-only left",
    ])
      expect(html).toContain(`>${l}</span>`);
  });
});
