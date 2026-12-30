/**
 * The admin loading states, read as a whole (wave 8f7).
 *
 * Every admin skeleton is a picture of what arrives, drawn from the shared
 * primitives (components/shared/skeleton): a SkeletonRegion root, SkeletonBlock
 * leaves, no pulse that ignores prefers-reduced-motion. This reads each skeleton
 * file, renders every one of them, and checks the regions it names against the
 * markers the loaded panels carry, so a tab that gains a card without a matching
 * placeholder, or a placeholder that goes back to hand-rolled grey boxes, fails
 * here by name.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VALID_TABS, type AdminTabKey } from "@/components/admin/nav";
import { AdminDataSkeleton } from "@/components/admin/admin-skeleton";
import { OWN_PANEL_SKELETONS } from "@/components/admin/panel-skeletons";
import { AdminPanelSkeleton } from "@/components/admin/shared/panel-skeleton";

import { Intl } from "../../_helpers/intl";
import { ConversationSkeleton } from "@/components/admin/ai-chats/conversation-skeleton";
import { ScanInspectorSkeleton } from "@/components/admin/scans/scan-inspector-skeleton";

const ROOT = join(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${entry}`;
    if (statSync(join(ROOT, rel)).isDirectory()) out.push(...walk(rel));
    else if (rel.endsWith(".tsx")) out.push(rel);
  }
  return out;
}

/** Comments name the very classes the rules forbid, so only code counts. */
const code = (rel: string) =>
  read(rel)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

const sectionNames = (html: string) =>
  [...html.matchAll(/data-skeleton-section="([^"]+)"/g)].map((m) => m[1]);

const ADMIN_FILES = [...walk("components/admin"), ...walk("app/admin")];
const SKELETON_FILES = ADMIN_FILES.filter((f) =>
  /skeleton|loading/i.test(f.split("/").pop() ?? ""),
);
// The users, audit and settings placeholders draw the real translated controls.
const render = (el: ReactElement) =>
  renderToStaticMarkup(createElement(Intl, null, el));

describe("the admin skeleton files", () => {
  it("finds them", () => {
    expect(SKELETON_FILES.length).toBeGreaterThanOrEqual(9);
  });

  it.each(SKELETON_FILES)("%s is drawn from the shared primitives", (file) => {
    const src = code(file);
    expect(src, "the shimmer primitive of components/ui").not.toContain(
      "@/components/ui/skeleton",
    );
    expect(src, "the pre-8f shape library").not.toContain(
      "@/components/shared/skeleton-shapes",
    );
    // A bare bg-muted is a hand-rolled block. A tint (`bg-muted/30` on a
    // header band) is a surface, not a block, and stays allowed.
    expect(
      src.match(/\bbg-muted(?![\w/-])/g) ?? [],
      "hand-rolled block",
    ).toEqual([]);
    expect(
      src.match(/(?<!motion-safe:)animate-pulse/g) ?? [],
      "a pulse that ignores prefers-reduced-motion",
    ).toEqual([]);
  });

  it("no panel branch imports the old SkeletonRegion", () => {
    for (const file of ADMIN_FILES) {
      expect(code(file), file).not.toContain("skeleton-shapes");
    }
  });
});

describe("every admin destination has a loading branch", () => {
  it.each([...VALID_TABS])("%s renders one busy region, named", (tab) => {
    const html = render(createElement(AdminPanelSkeleton, { tab }));
    // The region is the root: one status element, busy, with a hidden label.
    expect(html.startsWith('<div role="status" aria-busy="true"')).toBe(true);
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html).toMatch(/<span class="sr-only">Loading [^<]+<\/span>/);
    expect(html).not.toMatch(/(?<!motion-safe:)animate-pulse/);
    expect(sectionNames(html).length).toBeGreaterThan(0);
  });

  it.each([...VALID_TABS])(
    "the shell fallback for %s is announced once",
    (tab) => {
      const html = render(createElement(AdminDataSkeleton, { tab }));
      expect(html.match(/role="status"/g)).toHaveLength(1);
      const names = sectionNames(html);
      expect(names.slice(0, 2)).toEqual(["sidebar", "content"]);
    },
  );

  it("the own pictures are the four tabs that are not in the shape table", () => {
    expect(Object.keys(OWN_PANEL_SKELETONS).sort()).toEqual([
      "backup",
      "billing-overview",
      "notifications",
      "updater",
    ]);
  });
});

/**
 * The loaded file(s) behind each tab. A skeleton section that no loaded file
 * carries is a placeholder for something that is not there; the order check
 * holds where the whole panel lives in one file.
 */
const LOADED: Partial<Record<AdminTabKey, string[]>> = {
  overview: ["components/admin/features/health-overview.tsx"],
  users: ["components/admin/users/users-tab.tsx"],
  audit: ["components/admin/audit/audit-log.tsx"],
  admins: ["components/admin/staff/staff-list.tsx"],
  teams: ["components/admin/teams/teams-list.tsx"],
  "access-rules": ["components/admin/features/ip-rules-manager.tsx"],
  "blocked-data": ["components/admin/features/blocked-data-manager.tsx"],
  content: ["components/admin/features/content-manager.tsx"],
  "scam-reports": ["components/admin/features/scam-reports-manager.tsx"],
  "security-alerts": ["components/admin/features/security-alerts-manager.tsx"],
  settings: ["components/admin/features/system-settings-manager.tsx"],
  broadcast: ["components/admin/features/mass-email-manager.tsx"],
  "ai-chats": ["components/admin/features/ai-chats-manager.tsx"],
  "support-tickets": ["components/admin/features/support-inbox.tsx"],
  "queue-status": ["components/admin/features/queue-status-manager.tsx"],
  "error-logs": ["components/admin/features/error-logs-manager.tsx"],
  "email-logs": ["components/admin/features/email-logs-manager.tsx"],
  "api-key-versions": ["components/admin/features/api-key-versions.tsx"],
  referrals: [
    "components/admin/features/referrals/referrals-manager.tsx",
    "components/admin/features/referrals/referral-totals.tsx",
    "components/admin/features/referrals/referral-members.tsx",
  ],
  "engine-feedback": [
    "components/admin/features/engine-feedback-manager.tsx",
    "components/admin/features/promoted-rules-panel.tsx",
  ],
  "check-research": [
    "components/admin/features/check-research/status-section.tsx",
    "components/admin/features/check-research/check-sections.tsx",
    "components/admin/features/check-research/advisories-section.tsx",
    "components/admin/features/check-research/runs-section.tsx",
  ],
};

describe("each skeleton names the regions the loaded panel carries", () => {
  const shaped = Object.keys(LOADED) as AdminTabKey[];

  it("covers every tab that is not an own picture", () => {
    expect([...shaped, ...Object.keys(OWN_PANEL_SKELETONS)].sort()).toEqual(
      [...VALID_TABS].sort(),
    );
  });

  it.each(shaped)("%s", (tab) => {
    const names = sectionNames(
      render(createElement(AdminPanelSkeleton, { tab })),
    );
    const files = LOADED[tab]!.map(read);
    for (const name of names) {
      expect(
        files.some((src) => src.includes(`data-skeleton-section="${name}"`)),
        `${tab}: skeleton region "${name}" has no marker on the loaded panel`,
      ).toBe(true);
    }
    if (files.length === 1) {
      const loaded = sectionNames(files[0]);
      const first = names.map((n) => loaded.indexOf(n));
      expect(first, `${tab}: regions out of order`).toEqual(
        [...first].sort((a, b) => a - b),
      );
    }
  });
});

describe("the standalone skeletons", () => {
  it("the scan inspector draws the four panels the inspector marks, in order", () => {
    const html = render(createElement(ScanInspectorSkeleton));
    expect(html).toContain('role="status"');
    expect(sectionNames(html)).toEqual([
      "outcome",
      "findings",
      "facts",
      "meta",
    ]);
    expect(
      sectionNames(read("components/admin/scans/scan-inspector.tsx")),
    ).toEqual(["outcome", "findings", "facts", "meta"]);
    expect(html).not.toMatch(/(?<!motion-safe:)animate-pulse/);
  });

  it("the conversation draws the user card and the transcript", () => {
    const html = render(createElement(ConversationSkeleton));
    expect(html.startsWith('<div role="status" aria-busy="true"')).toBe(true);
    expect(sectionNames(html)).toEqual(["user", "messages"]);
    expect(sectionNames(read("app/admin/ai-chats/[id]/page.tsx"))).toEqual([
      "user",
      "messages",
    ]);
    expect(html).not.toMatch(/(?<!motion-safe:)animate-pulse/);
  });

  it("the route fallbacks only compose the skeleton components", () => {
    for (const file of walk("app/admin").filter((f) =>
      f.endsWith("loading.tsx"),
    )) {
      const src = code(file);
      expect(src, file).toMatch(/Skeleton/);
      expect(src, file).not.toMatch(/className=/);
    }
  });
});
