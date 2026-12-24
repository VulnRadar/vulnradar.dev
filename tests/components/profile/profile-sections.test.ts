import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import {
  PROFILE_SECTION_GROUPS,
  PROFILE_SECTION_IDS,
  resolveProfileTab,
} from "@/components/profile/profile-sections";
import { countPendingChanges } from "@/components/profile/types";

/**
 * The account settings frame of ledger 6k13 (profile-sections.html): one
 * list of sections behind the phone picker and the desktop sub-nav, every
 * ?tab= link in the product still landing, and the refresh changing layout
 * only, never what a control sends.
 */

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

function walk(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    if (name === "node_modules") return [];
    return statSync(path.join(ROOT, rel)).isDirectory()
      ? walk(rel)
      : /\.(ts|tsx)$/.test(name)
        ? [rel]
        : [];
  });
}

// En dash, em dash, middle dot: banned in copy (CLAUDE.md), built from code
// points so this file does not carry them either.
const NO_DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014, 0xb7)}]`);

describe("the sections", () => {
  it("are the nine mocked, in three groups, each with a one-line description", () => {
    expect(
      PROFILE_SECTION_GROUPS.map((g) => [g.label, g.sections.map((s) => s.id)]),
    ).toEqual([
      ["Account", ["general", "security", "social", "billing"]],
      ["Build with it", ["developer", "ai"]],
      ["Preferences", ["notifications", "privacy", "data"]],
    ]);
    for (const s of PROFILE_SECTION_GROUPS.flatMap((g) => g.sections)) {
      expect(s.description.length, s.id).toBeGreaterThan(0);
      expect(s.description, s.id).not.toMatch(NO_DASHES);
    }
  });

  it("use no shield as a decorative icon (ledger 6k18)", () => {
    for (const s of PROFILE_SECTION_GROUPS.flatMap((g) => g.sections)) {
      expect(s.icon.displayName ?? "", s.id).not.toMatch(/Shield/);
    }
  });
});

describe("every old ?tab= value", () => {
  it("lands on its own section", () => {
    for (const id of PROFILE_SECTION_IDS) {
      expect(resolveProfileTab(id)).toEqual({ kind: "section", id });
    }
  });

  it("lands where its content moved", () => {
    expect(resolveProfileTab("webhooks")).toEqual({
      kind: "page",
      href: "/alerts",
    });
    expect(resolveProfileTab("schedules")).toEqual({
      kind: "page",
      href: "/schedules",
    });
    expect(resolveProfileTab("domains")).toEqual({
      kind: "page",
      href: "/attack-surface",
    });
    expect(resolveProfileTab("developer", "webhooks")).toEqual({
      kind: "page",
      href: "/alerts",
    });
    expect(resolveProfileTab("developer", "schedules")).toEqual({
      kind: "page",
      href: "/schedules",
    });
    expect(resolveProfileTab("developer", "api-keys")).toEqual({
      kind: "section",
      id: "developer",
    });
  });

  it("lands an alias or nothing on a real section, and never trusts a prototype key", () => {
    expect(resolveProfileTab("api-keys")).toEqual({
      kind: "section",
      id: "developer",
    });
    expect(resolveProfileTab("delete")).toEqual({
      kind: "section",
      id: "data",
    });
    for (const odd of [null, undefined, "", "constructor", "__proto__"]) {
      expect(resolveProfileTab(odd)).toEqual({
        kind: "section",
        id: "general",
      });
    }
  });

  it("written anywhere in the product resolves to something other than the fallback", () => {
    const links = new Set<string>();
    for (const file of [
      ...walk("app"),
      ...walk("components"),
      ...walk("lib"),
    ]) {
      const src = read(file);
      for (const m of src.matchAll(
        /(?:\/profile|ROUTES\.PROFILE\})\?tab=([a-z0-9-]+)/g,
      )) {
        links.add(m[1]);
      }
    }
    expect(links.size).toBeGreaterThan(5);
    for (const tab of links) {
      const target = resolveProfileTab(tab);
      if (tab !== "general") {
        expect(target, tab).not.toEqual({ kind: "section", id: "general" });
      }
    }
  }, 90_000);
});

describe("the page frame", () => {
  const page = read("app/profile/page.tsx");

  it("has one section picker and no second row of tabs below 640px", () => {
    expect(page.match(/<SectionPicker\b/g)).toHaveLength(1);
    expect(page).not.toContain("scroll-x-only");
    expect(page).not.toContain("TABS.map");
    expect(page).toContain("sm:grid-cols-[188px_minmax(0,1fr)]");
    // One column on a phone, as a flex column so the picker can stick.
    expect(page).toContain("flex flex-col gap-4 sm:grid ");
  });

  it("uses the floating save bar and no review modal", () => {
    expect(page).toContain("<FloatingSaveBar");
    expect(page).not.toContain("SaveConfirmationModal");
  });

  it("titles the page as a Tier B sub-page", () => {
    expect(page).toContain(
      '<h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">\n          {t("page.title")}',
    );
  });
});

describe("countPendingChanges", () => {
  it("counts each setting once, the digest mirror not at all", () => {
    expect(countPendingChanges({})).toBe(0);
    expect(
      countPendingChanges({
        notifications: {
          email_scan_complete: false,
          email_posture_digest: true,
        },
        digestEmailEnabled: true,
        scansPrivateByDefault: false,
      }),
    ).toBe(3);
  });
});

describe("what saves at once never waits for the save bar", () => {
  // A switch that flips straight back (Getting started, the AI on/off) and a
  // dialog that saves itself (name, password, keys) never write to the page's
  // pending changes, so the bar can only count the three tabs built on it.
  it.each([
    "profile-general-tab",
    "profile-security-tab",
    "profile-social-tab",
    "profile-billing-tab",
    "profile-developer-tab",
    "profile-ai-settings-tab",
    "profile-data-tab",
  ])("%s writes no pending change", (tab) => {
    expect(read(`components/profile/tabs/${tab}.tsx`)).not.toMatch(
      /setPendingChanges\(/,
    );
  });
});

describe("Delete account", () => {
  it("lives in Data and is gone from Privacy", () => {
    const data = read("components/profile/tabs/profile-data-tab.tsx");
    const privacy = read("components/profile/tabs/profile-privacy-tab.tsx");
    expect(data).toContain('t("deleteTitle")');
    expect(data).toContain("fetch(API.ACCOUNT, {");
    expect(privacy).not.toContain("Delete account");
    expect(privacy).not.toContain("API.ACCOUNT,");
    expect(privacy).not.toContain("API.DATA_REQUEST");
  });
});

describe("every request the changed sections make is the one they made", () => {
  // Counted at the base of this change: the refresh moved controls around,
  // it did not change what any of them sends. The Developer tab's two list
  // reads are the one addition, for the counts on its "Also in Developer"
  // rows, and they only read.
  const CALLS: Record<string, Record<string, number>> = {
    "app/profile/page.tsx": {
      "API.AUTH.UPDATE": 1,
      "API.AUTH.ME": 1,
      "API.KEYS": 1,
      "API.ACCOUNT_NOTIFICATIONS": 2,
      "API.BILLING": 1,
      "API.DATA_REQUEST": 1,
      "API.ACCOUNT_PRIVACY": 2,
      "API.ACCOUNT_POSTURE_DIGEST": 2,
    },
    "components/profile/tabs/profile-general-tab.tsx": { "API.AUTH.UPDATE": 2 },
    "components/profile/tabs/profile-security-tab.tsx": {
      "API.AUTH.UPDATE": 1,
      "API.AUTH.TWO_FA.BACKUP_CODES": 2,
      "API.AUTH.TWO_FA.SETUP": 2,
      "API.AUTH.TWO_FA.EMAIL_SETUP": 2,
      "request.url": 1,
      "API.AUTH.SESSIONS": 2,
      "API.AUTH.TRUSTED_DEVICES": 1,
      "API.AUTH.SESSION_REVOKE(id)": 1,
      "API.AUTH.TRUSTED_DEVICE_REVOKE(id)": 1,
    },
    "components/profile/tabs/profile-privacy-tab.tsx": {},
    "components/profile/tabs/profile-data-tab.tsx": {
      "API.ACCOUNT_DELETE_BLOCKERS": 1,
      "API.DATA_REQUEST": 2,
      "API.ACCOUNT": 1,
    },
    "components/profile/tabs/profile-developer-tab.tsx": {
      "API.KEYS": 1,
      "API.KEY_REVOKE(keyId)": 1,
      "link.list.url": 1,
    },
  };

  it.each(Object.keys(CALLS))("%s", (file) => {
    const found: Record<string, number> = {};
    for (const m of read(file).matchAll(
      /(?:fetch|sendJson)\(\s*(API\.[A-Za-z_.]+(?:\([a-zA-Z]+\))?|[a-zA-Z.]+url)/g,
    )) {
      found[m[1]] = (found[m[1]] ?? 0) + 1;
    }
    expect(found).toEqual(CALLS[file]);
  });
});

describe("the QA route list for wave 8g", () => {
  const routes = JSON.parse(read("tests/e2e/routes/ui-refresh-profile.json"));
  const sources = ["app/profile/page.tsx", ...walk("components/profile")].map(
    read,
  );

  it("names this cluster and one route per section", () => {
    expect(routes.cluster).toBe("ui-refresh-profile");
    const tabs = new Set(
      routes.routes.map((r: { path: string }) => r.path.split("tab=")[1]),
    );
    expect([...tabs].sort()).toEqual([...PROFILE_SECTION_IDS].sort());
  });

  it("opens every state with a control the source really has", () => {
    for (const route of routes.routes) {
      for (const state of route.states) {
        // `open` is a selector, a list of them, or a step object.
        const strings = (v: unknown): string[] =>
          typeof v === "string"
            ? [v]
            : Array.isArray(v)
              ? v.flatMap(strings)
              : v && typeof v === "object"
                ? Object.values(v).flatMap(strings)
                : [];
        for (const selector of strings(state.open)) {
          const qa = selector.match(/data-qa="([^"]+)"/)?.[1];
          if (!qa) continue;
          expect(
            sources.some((src) => src.includes(`data-qa="${qa}"`)),
            qa,
          ).toBe(true);
        }
      }
    }
  });
});
