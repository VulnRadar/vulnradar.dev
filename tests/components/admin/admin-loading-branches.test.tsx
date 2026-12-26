/**
 * The loading branches of the admin panels are drawn from the shared skeleton
 * primitives (components/shared/skeleton), wrapped in their SkeletonRegion,
 * and name their sections the way the loaded markup does, so the structure
 * test of wave 8f7 can compare the two.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import {
  BackupSkeleton,
  NotificationsSkeleton,
  RevenuePanelSkeleton,
  UpdaterSkeleton,
} from "@/components/admin/panel-skeletons";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

const ROOT = join(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const names = (src: string) =>
  [...src.matchAll(/data-skeleton-section="([^"]+)"/g)].map((m) => m[1]);

const FILES = [
  "components/admin/features/backup-manager.tsx",
  "components/admin/features/billing-overview-manager.tsx",
  "components/admin/features/contact-submissions-view.tsx",
  "components/admin/features/email-logs-manager.tsx",
  "components/admin/features/engine-feedback-manager.tsx",
  "components/admin/features/support-inbox.tsx",
  "components/admin/features/updater-manager.tsx",
  "components/admin/notifications/notifications-manager.tsx",
  "components/admin/staff/staff-list.tsx",
  "components/admin/users/account-history.tsx",
  "components/admin/users/user-detail-panel.tsx",
  "components/admin/panel-skeletons.tsx",
];

// The pre-8f placeholders: hand-sized bars and the generic admin shapes.
const OLD_SHAPES =
  /\b(DataTableSkeleton|RowListSkeleton|StatBarSkeleton|FactPanelSkeleton|LogListSkeleton|PanelSkeleton|AdminPanelSkeleton)\b/;

describe("admin loading branches use the shared primitives", () => {
  it.each(FILES)("%s imports no pre-8f placeholder", (file) => {
    const src = read(file);
    expect(src).not.toMatch(OLD_SHAPES);
    expect(src).not.toContain("components/shared/skeleton-shapes");
    expect(src).not.toContain('from "@/components/ui/skeleton"');
  });

  it.each(FILES)("%s draws a region only from the primitives", (file) => {
    const src = read(file);
    // A file that draws no region itself (its picture lives in
    // panel-skeletons.tsx) has nothing to import.
    if (!/<SkeletonRegion\b/.test(src)) {
      expect(src).toContain("@/components/admin/panel-skeletons");
      return;
    }
    expect(src).toMatch(
      /import \{[^}]*SkeletonRegion[^}]*\} from "@\/components\/shared\/skeleton"/,
    );
  });
});

describe("panel skeletons", () => {
  const cases: [string, () => string, string[]][] = [
    [
      "backup",
      () => renderToStaticMarkup(createElement(BackupSkeleton)),
      ["status", "local", "targets"],
    ],
    [
      "updater",
      () => renderToStaticMarkup(createElement(UpdaterSkeleton)),
      ["status"],
    ],
    [
      "notifications",
      () => renderToStaticMarkup(createElement(NotificationsSkeleton)),
      ["stats", "list"],
    ],
    [
      "revenue",
      () => renderToStaticMarkup(createElement(RevenuePanelSkeleton)),
      [
        "headline",
        "attention",
        "trend",
        "payments",
        "renewals",
        "plan-mix",
        "ai-usage",
      ],
    ],
  ];

  it.each(cases)(
    "%s is one busy region with ordered sections",
    (_n, render, sections) => {
      const html = render();
      expect(html).toContain('role="status"');
      expect(html).toContain('aria-busy="true"');
      expect(html).toContain('class="sr-only">Loading ');
      const found = [...html.matchAll(/data-skeleton-section="([^"]+)"/g)].map(
        (m) => m[1],
      );
      expect(found).toEqual(sections);
      // Pulse only where motion is allowed.
      expect(html).not.toMatch(/(?<!motion-safe:)animate-pulse/);
    },
  );

  it("names every section the loaded panels carry", () => {
    const loaded: Record<string, string> = {
      backup:
        read("components/admin/features/backup-manager.tsx") +
        read("components/admin/features/backup-targets-panel.tsx"),
      updater: read("components/admin/features/updater-manager.tsx"),
      notifications: read(
        "components/admin/notifications/notifications-manager.tsx",
      ),
    };
    expect(names(loaded.backup)).toEqual(
      expect.arrayContaining(["status", "local", "targets"]),
    );
    expect(names(loaded.updater)).toEqual(["status"]);
    expect(names(loaded.notifications)).toEqual(["stats", "list"]);
  });

  it("names the revenue regions on the loaded panels", () => {
    const parts = [
      "revenue-headline",
      "attention-panel",
      "trend-panel",
      "payments-panel",
      "renewals-panel",
      "plan-mix-panel",
      "ai-usage-panel",
    ];
    const src = parts
      .map((p) => read(`components/admin/features/revenue/${p}.tsx`))
      .join("\n");
    for (const section of [
      "headline",
      "attention",
      "trend",
      "payments",
      "renewals",
      "plan-mix",
      "ai-usage",
    ]) {
      expect(src, section).toContain(`"${section}"`);
    }
    expect(
      read("components/admin/features/revenue/revenue-parts.tsx"),
    ).toContain("data-skeleton-section={section}");
  });
});

describe("the page's code-split fallbacks", () => {
  const PAGE = read("app/admin/page.tsx");

  it("uses a panel's own loading picture for the panels that have one", () => {
    // The page's fallback is AdminPanelSkeleton, which draws a panel's own
    // picture from OWN_PANEL_SKELETONS before falling back to the shape table.
    expect(PAGE).toContain("loading: () => <AdminPanelSkeleton tab={tab} />");
    const OWN = read("components/admin/panel-skeletons.tsx");
    expect(OWN).toMatch(/backup: BackupSkeleton/);
    expect(OWN).toMatch(/updater: UpdaterSkeleton/);
    expect(OWN).toMatch(/"billing-overview": RevenuePanelSkeleton/);
    expect(OWN).toMatch(/notifications: NotificationsSkeleton/);
    expect(read("components/admin/shared/panel-skeleton.tsx")).toContain(
      "OWN_PANEL_SKELETONS",
    );
    expect(PAGE).toContain("<NotificationsSkeleton />");
  });

  it("takes its region from the primitives, not skeleton-shapes", () => {
    expect(PAGE).not.toContain("skeleton-shapes");
  });
});

describe("StatGroupGrid is gone", () => {
  it("has no module left", () => {
    expect(() => read("components/shared/stat-group-grid.tsx")).toThrow();
  });
});
