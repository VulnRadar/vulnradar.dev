import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  FIELDS_BY_GROUP,
  SETTINGS_TABS,
} from "@/components/admin/features/settings-registry-utils";
import {
  SettingsTables,
  rowMatches,
  type SettingsGroup,
  type SettingsRow,
} from "@/app/docs/config/settings-tables";

/**
 * The settings tables on /docs/config are a client island: one box filters
 * every group by key, label and help, and each group is a <details> that starts
 * open. They have to say what the server-rendered tables said, since that HTML
 * is all a reader without JavaScript, and the search index, ever get.
 */

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);
vi.mock("next/headers", () => ({ headers: async () => new Map() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/docs/config",
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/database/db", () => ({
  default: { query: async () => ({ rows: [] }) },
  POOL_CONFIG: {},
  getPoolStats: () => ({}),
}));

const groupId = (group: string) =>
  `settings-${group.toLowerCase().replace(/\s+/g, "-")}`;

const groups: SettingsGroup[] = SETTINGS_TABS.map((group) => ({
  id: groupId(group),
  title: group,
  rows: FIELDS_BY_GROUP[group].map(([key, def]) => ({
    setting: key,
    label: def.label,
    tier: def.tier === "build" ? "Build" : "Runtime",
    type: def.type,
    default: String(def.default),
    description: def.help,
  })),
}));

const row = (over: Partial<SettingsRow>): SettingsRow => ({
  setting: "RATE_LIMIT_LOGIN_ATTEMPTS",
  label: "Login attempts",
  tier: "Runtime",
  type: "number",
  default: "5",
  description: "Failed sign-ins allowed in the window before a lockout.",
  ...over,
});

describe("rowMatches", () => {
  it("matches everything when the box is empty", () => {
    expect(rowMatches(row({}), "")).toBe(true);
    expect(rowMatches(row({}), "   ")).toBe(true);
  });

  it("matches on the key, the label and the help, case blind", () => {
    expect(rowMatches(row({}), "rate_limit_login")).toBe(true);
    expect(rowMatches(row({}), "LOGIN ATTEMPTS")).toBe(true);
    expect(rowMatches(row({}), "lockout")).toBe(true);
  });

  it("needs every word, wherever each one is", () => {
    expect(rowMatches(row({}), "login lockout")).toBe(true);
    expect(rowMatches(row({}), "login webhook")).toBe(false);
  });

  it("does not look at the tier, the type or the default", () => {
    expect(rowMatches(row({ default: "zebra" }), "zebra")).toBe(false);
  });
});

describe("the island's first render", () => {
  const html = renderToStaticMarkup(createElement(SettingsTables, { groups }));

  it("has a labelled filter box", () => {
    expect(html).toContain('aria-label="Filter the settings tables"');
  });

  it("renders every group, open, under the id the table of contents uses", () => {
    for (const group of SETTINGS_TABS) {
      expect(html, group).toMatch(
        new RegExp(`<details[^>]*id="${groupId(group)}"[^>]*open`),
      );
    }
  });

  it("renders the same rows the server tables rendered", () => {
    let expected = 0;
    for (const group of SETTINGS_TABS) {
      for (const [key] of FIELDS_BY_GROUP[group]) {
        expect(html, key).toContain(key);
        expected++;
      }
    }
    // The table and its phone layout each carry the key once.
    expect(expected).toBeGreaterThan(100);
    const keys = html.match(
      /class="[^"]*font-mono[^"]*"[^>]*>[A-Z][A-Z0-9_]+</g,
    );
    expect(keys?.length ?? 0).toBeGreaterThanOrEqual(expected);
  });

  it("says nothing about filtering until someone types", () => {
    expect(html).not.toContain("No setting matches");
    expect(html).not.toContain('role="status"');
  });
});

describe("the page", () => {
  it("hands the island the registry's groups and nothing else", async () => {
    const { default: ConfigPage } = await import("@/app/docs/config/page");
    const html = renderToStaticMarkup(createElement(ConfigPage));
    for (const group of SETTINGS_TABS) {
      expect(html, group).toContain(`id="${groupId(group)}"`);
    }
    // Build and runtime rows both arrive, with the runtime ones naming their
    // environment variable.
    expect(html).toContain("RATE_LIMIT_LOGIN_ATTEMPTS");
    expect(html).toContain("Env var: RATE_LIMIT_LOGIN_ATTEMPTS.");
    expect(html).toContain("Filter the settings tables");
  });
});
