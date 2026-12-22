import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * Every skeleton is a picture of what arrives, and this is the test that pairs
 * each picture with the thing it stands in for.
 *
 * The loaded component and its skeleton each mark their top-level sections with
 * the same `data-skeleton-section` name, in the same order (wave 8g measures the
 * boxes of each pair in a browser and compares them). That only works while the
 * two stay in step, and nothing kept them in step: a section added to the page
 * and not to its skeleton is a block that appears under the reader, and a
 * skeleton section the page dropped is one that vanishes. So the table below
 * says which file each skeleton stands in for, and the tests fail when
 *
 *   - a loading.tsx or a *-skeleton file exists that the table does not list,
 *   - a listed pair has no markers on either side,
 *   - the ordered section names of the two sides differ,
 *   - a loading.tsx is not a region (it renders no SkeletonRegion) or draws a
 *     whole page body of its own (Header, Footer, main, min-h-screen).
 *
 * Source level, like skeleton-invariants: vitest runs `node` here, so there is
 * no layout engine to measure, and what is worth pinning is the structure the
 * source declares.
 *
 * A marker is `data-skeleton-section="x"`, the `skeletonName="x"` prop of
 * SettingsSection and the `section="x"` prop of the admin CardBones. A skeleton
 * is read in render order: a `<SomethingSkeleton />` it renders is replaced by
 * that component's own sections, followed through the imports, so a loading.tsx
 * that renders a skeleton component reads as that component does.
 */

const ROOT = path.resolve(__dirname, "../..");

const exists = (rel: string) => fs.existsSync(path.join(ROOT, rel));

/** Source with comments removed, so prose cannot stand in for a marker. */
function code(rel: string): string {
  return fs
    .readFileSync(path.join(ROOT, rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function walk(rel: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(path.join(ROOT, rel))) {
    const next = `${rel}/${entry}`;
    if (fs.statSync(path.join(ROOT, next)).isDirectory()) walk(next, out);
    else if (entry.endsWith(".tsx")) out.push(next);
  }
  return out;
}

/** The body of `function Name` (or `const Name =`), to its top-level close. */
function slice(src: string, name: string): string | null {
  const start = src.search(
    new RegExp(`(?:function\\s+${name}\\b|const\\s+${name}\\s*=)`),
  );
  if (start === -1) return null;
  const end = src.indexOf("\n}\n", start);
  return src.slice(start, end === -1 ? undefined : end + 2);
}

/** A component that is a loading picture, as opposed to real page parts. */
const SKELETONISH = /Skeleton|Bones$|Blocks$/;

/** Loaded components a picture draws as they are, so their sections are its own. */
const REUSED = new Set([
  "CompareRail",
  "CompareSeverityTable",
  "CreditsOverview",
  "HistoryFilters",
  "SupportRail",
  "TeamsList",
  "TeamSideRail",
]);

/**
 * Pictures whose sections are not counted. What fills the admin content area
 * depends on ?tab=, so it reads as the chrome alone here;
 * admin-skeletons.test.ts checks each tab's picture against its own panel.
 */
const SECTIONS_NOT_COUNTED = new Set(["AdminPanelSkeleton"]);

/** Where `name` is defined, starting from `file`: itself, an import, a barrel. */
function definition(file: string, name: string): string | null {
  const src = code(file);
  if (slice(src, name) !== null) return file;
  const imp = [
    ...src.matchAll(/import\s*\{([^}]*)\}\s*from\s*"([^"]+)"/g),
  ].find((m) =>
    m[1].split(",").some((part) => part.trim().split(/\s+as\s+/)[0] === name),
  );
  if (!imp) return null;
  const spec = imp[2];
  const base = spec.startsWith("@/")
    ? spec.slice(2)
    : spec.startsWith(".")
      ? path.posix.join(path.posix.dirname(file), spec)
      : null;
  if (!base) return null;
  for (const candidate of [`${base}.tsx`, `${base}.ts`]) {
    if (exists(candidate) && slice(code(candidate), name) !== null)
      return candidate;
  }
  // A barrel: index.ts re-exporting from its siblings.
  const barrel = `${base}/index.ts`;
  if (exists(barrel)) {
    for (const m of code(barrel).matchAll(/from\s*"\.\/([\w-]+)"/g)) {
      const sibling = `${base}/${m[1]}.tsx`;
      if (exists(sibling) && slice(code(sibling), name) !== null)
        return sibling;
    }
  }
  return null;
}

const MARKER =
  /(?:data-skeleton-section|skeletonName|\bsection)="([^"]+)"|<([A-Z]\w*)/g;

interface Read {
  sections: string[];
  text: string;
}

/**
 * The ordered sections of a file, or of one function in it. With `expand`, a
 * skeleton component it renders contributes its own sections at that point.
 */
function read(file: string, name?: string, expand = false, depth = 0): Read {
  const whole = code(file);
  const src = name ? (slice(whole, name) ?? "") : whole;
  const sections: string[] = [];
  let text = src;
  for (const m of src.matchAll(MARKER)) {
    if (m[1] !== undefined) {
      sections.push(m[1]);
      continue;
    }
    const tag = m[2];
    if (!expand || depth > 6) continue;
    // A part this file defines for itself is drawn here whatever its name; one
    // it imports is followed only when it is a loading picture.
    const local = slice(whole, tag) !== null;
    if (!local && !SKELETONISH.test(tag) && !REUSED.has(tag)) continue;
    const from = definition(file, tag);
    if (!from) continue;
    // A reused loaded component is read as the loaded side reads it: whole.
    const inner = REUSED.has(tag)
      ? read(from)
      : read(from, tag, true, depth + 1);
    if (!SECTIONS_NOT_COUNTED.has(tag)) sections.push(...inner.sections);
    text += `\n${inner.text}`;
  }
  return { sections, text };
}

/** `path` is a whole file, `path::Name` one function of it. */
function refRead(ref: string, expand: boolean): Read {
  const [file, name] = ref.split("::");
  return read(file, name, expand);
}

interface Pair {
  /** The skeleton: a loading.tsx, a *-skeleton file, or a function of either. */
  skeleton: string;
  /** The files, in render order, the skeleton stands in for. */
  loaded: string[];
  /**
   * Sections the loaded side has that the skeleton leaves out on purpose,
   * because they only exist in a state the skeleton is never shown in.
   */
  ignore?: string[];
  /** Start from this component of the skeleton file, not the whole file. */
  via?: string;
}

const CREDIT_TOPUP: Pair = {
  skeleton: "app/ai-credits/loading.tsx",
  loaded: ["components/billing/credit-topup.tsx"],
};

/**
 * Every skeleton and what it stands in for. A new loading.tsx or *-skeleton
 * file has to land here with its pair, which is the point.
 */
const SKELETON_PAIRS: Pair[] = [
  // Route fallbacks, app/**/loading.tsx.
  CREDIT_TOPUP,
  { ...CREDIT_TOPUP, skeleton: "app/browser-credits/loading.tsx" },
  { ...CREDIT_TOPUP, skeleton: "app/github-credits/loading.tsx" },
  { ...CREDIT_TOPUP, skeleton: "app/checkout/credits/loading.tsx" },
  { ...CREDIT_TOPUP, skeleton: "app/checkout/browser-credits/loading.tsx" },
  { ...CREDIT_TOPUP, skeleton: "app/checkout/github-credits/loading.tsx" },
  {
    skeleton: "app/credits/loading.tsx",
    loaded: ["components/billing/credits-overview.tsx"],
  },
  {
    skeleton: "app/checkout/loading.tsx",
    loaded: ["app/checkout/[productId]/page.tsx"],
  },
  {
    skeleton: "app/alerts/loading.tsx",
    loaded: ["components/profile/tabs/developer/webhooks-section.tsx"],
  },
  {
    skeleton: "app/schedules/loading.tsx",
    loaded: ["components/profile/tabs/developer/schedules-section.tsx"],
  },
  {
    skeleton: "app/assets/loading.tsx",
    loaded: [
      "components/assets/assets-stats.tsx",
      "app/assets/page.tsx",
      "components/assets/assets-table.tsx",
    ],
  },
  {
    skeleton: "app/badge/loading.tsx",
    loaded: [
      "components/badge/badge-preview.tsx",
      "components/badge/badge-scan-list.tsx",
    ],
    // The embed and settings panels exist once a scan is picked, and nothing is
    // picked the moment the list lands.
    ignore: ["embed", "settings"],
  },
  {
    skeleton: "app/compare/loading.tsx",
    loaded: [
      "components/compare/compare-host-picker.tsx",
      "components/compare/compare-verdict.tsx",
      "components/compare/compare-severity-table.tsx",
      "components/compare/compare-findings-list.tsx",
      "components/compare/compare-rail.tsx",
    ],
  },
  {
    skeleton: "app/dashboard/loading.tsx",
    loaded: [
      "components/scanner/scan-hero.tsx",
      "components/scanner/scan-form.tsx",
      "components/scanner/dashboard.tsx::Dashboard",
    ],
  },
  {
    skeleton: "app/history/loading.tsx",
    via: "HistorySkeleton",
    loaded: [
      "components/history/history-stats.tsx",
      "components/history/history-filters.tsx",
      "components/history/history-scan-list.tsx",
    ],
  },
  {
    skeleton: "app/history/loading.tsx",
    via: "HistoryDetailRouteSkeleton",
    loaded: [
      "components/history/history-detail-header.tsx",
      "components/scanner/scan-summary.tsx",
      "components/scanner/scan-result-detail.tsx",
    ],
  },
  {
    skeleton: "app/notifications/loading.tsx",
    loaded: ["components/notifications/notifications-page.tsx"],
  },
  {
    // The section column is picked by ?tab= at run time (each tab's picture
    // is paired below, and profile-tab-skeletons.test.tsx draws every one), so
    // the source reads as the frame alone.
    skeleton: "app/profile/loading.tsx",
    loaded: ["app/profile/page.tsx"],
  },
  {
    skeleton: "app/repos/loading.tsx",
    loaded: [
      "components/repos/scan-repo-panel.tsx",
      "components/repos/repos-list.tsx",
      "components/repos/repos-rail.tsx",
    ],
  },
  {
    skeleton: "app/shares/loading.tsx",
    loaded: [
      "components/shares/shares-stats.tsx",
      "app/shares/page.tsx",
      "components/shares/shares-table.tsx",
    ],
  },
  {
    skeleton: "app/support/loading.tsx",
    via: "TicketListRouteSkeleton",
    loaded: [
      "components/support/support-tickets.tsx",
      "components/support/support-rail.tsx",
    ],
    // The thread view is the other half of support-tickets.
    ignore: ["thread-header", "messages", "composer"],
  },
  {
    skeleton: "app/support/loading.tsx",
    via: "TicketThreadRouteSkeleton",
    loaded: ["components/support/support-tickets.tsx"],
    ignore: ["tabs", "tickets"],
  },
  {
    skeleton: "app/teams/loading.tsx",
    via: "TeamsSkeleton",
    loaded: ["components/teams/teams-list.tsx"],
  },
  {
    skeleton: "app/teams/loading.tsx",
    via: "TeamDetailRouteSkeleton",
    loaded: [
      "components/teams/team-detail-header.tsx",
      "components/teams/team-members-list.tsx::TeamMembersList",
      "components/teams/team-side-rail.tsx",
    ],
    ignore: ["pending-invites"],
  },
  {
    skeleton: "app/admin/loading.tsx",
    loaded: ["app/admin/page.tsx"],
    ignore: ["detail"],
  },
];

/**
 * Loading routes that are a sentence, not a picture: a page the reader is only
 * passing through, where there is nothing to hold the shape of.
 */
const MESSAGE_ROUTES: Record<string, string> = {
  "app/checkout/success/loading.tsx":
    "the return from Stripe: a status message, there is no layout to hold",
  "app/teams/join/loading.tsx":
    "an invitation card that resolves to a different card depending on the token",
};

/** Skeleton files, and the part of each that is the loading picture. */
const COMPONENT_PAIRS: Pair[] = [
  {
    skeleton: "components/assets/assets-skeleton.tsx",
    via: "AssetsDataSkeleton",
    loaded: [
      "components/assets/assets-stats.tsx",
      "app/assets/page.tsx",
      "components/assets/assets-table.tsx",
    ],
  },
  {
    skeleton: "components/auth/auth-form-skeleton.tsx",
    via: "LoginFormSkeleton",
    loaded: [
      "components/auth/auth-shell.tsx",
      "components/auth/login-form.tsx",
    ],
    // Sign-in has no step bar.
    ignore: ["steps"],
  },
  {
    skeleton: "components/auth/auth-form-skeleton.tsx",
    via: "SignupFormSkeleton",
    loaded: [
      "components/auth/auth-shell.tsx",
      "components/auth/signup-form.tsx",
    ],
  },
  {
    skeleton: "components/auth/auth-form-skeleton.tsx",
    via: "ResetFormSkeleton",
    loaded: [
      "components/auth/auth-shell.tsx",
      "components/auth/reset-password-form.tsx",
    ],
  },
  {
    skeleton: "components/auth/unsubscribe-skeleton.tsx",
    via: "UnsubscribeSkeleton",
    loaded: ["app/unsubscribe/page.tsx"],
  },
  {
    skeleton: "components/badge/badge-skeleton.tsx",
    via: "BadgeDataSkeleton",
    loaded: [
      "components/badge/badge-preview.tsx",
      "components/badge/badge-scan-list.tsx",
    ],
    ignore: ["embed", "settings"],
  },
  {
    skeleton: "components/billing/checkout-skeleton.tsx",
    loaded: ["app/checkout/[productId]/page.tsx"],
  },
  {
    skeleton: "components/billing/credits-skeleton.tsx",
    via: "CreditsHubSkeleton",
    loaded: ["components/billing/credits-overview.tsx"],
  },
  {
    skeleton: "components/billing/credits-skeleton.tsx",
    via: "CreditTopUpSkeleton",
    loaded: ["components/billing/credit-topup.tsx"],
  },
  {
    skeleton: "components/compare/compare-skeleton.tsx",
    via: "CompareDataSkeleton",
    loaded: [
      "components/compare/compare-verdict.tsx",
      "components/compare/compare-severity-table.tsx",
      "components/compare/compare-findings-list.tsx",
      "components/compare/compare-rail.tsx",
    ],
  },
  {
    skeleton: "components/dashboard/dashboard-skeleton.tsx",
    via: "DashboardDataSkeleton",
    loaded: [
      "components/scanner/scan-hero.tsx",
      "components/scanner/scan-form.tsx",
      "components/scanner/dashboard.tsx::Dashboard",
    ],
  },
  {
    skeleton: "components/history/history-detail-skeleton.tsx",
    loaded: [
      "components/history/history-detail-header.tsx",
      "components/scanner/scan-summary.tsx",
      "components/scanner/scan-result-detail.tsx",
    ],
  },
  {
    skeleton: "components/history/history-skeleton.tsx",
    via: "HistoryDataSkeleton",
    loaded: [
      "components/history/history-stats.tsx",
      "components/history/history-filters.tsx",
      "components/history/history-scan-list.tsx",
    ],
  },
  {
    skeleton: "components/history/history-stats-skeleton.tsx",
    loaded: ["components/history/history-stats.tsx"],
  },
  {
    skeleton: "components/notifications/notification-skeletons.tsx",
    via: "NotificationsPageSkeleton",
    loaded: ["components/notifications/notifications-page.tsx"],
  },
  {
    skeleton: "components/notifications/notification-skeletons.tsx",
    via: "BellPanelSkeleton",
    loaded: ["components/shared/notification-center.tsx"],
  },
  {
    skeleton: "components/profile/tab-skeletons.tsx",
    via: "GeneralSkeleton",
    loaded: ["components/profile/tabs/profile-general-tab.tsx"],
  },
  {
    skeleton: "components/profile/tab-skeletons.tsx",
    via: "SecuritySkeleton",
    loaded: ["components/profile/tabs/profile-security-tab.tsx"],
    // Trusted devices are listed only for an account with two-factor on.
    ignore: ["trusted-devices"],
  },
  {
    skeleton: "components/profile/tab-skeletons.tsx",
    via: "SocialSkeleton",
    loaded: ["components/profile/tabs/profile-social-tab.tsx"],
  },
  {
    skeleton: "components/profile/tab-skeletons.tsx",
    via: "BillingSkeleton",
    loaded: ["components/profile/tabs/profile-billing-tab.tsx"],
  },
  {
    skeleton: "components/profile/tabs/privacy-tab-skeleton.tsx",
    loaded: ["components/profile/tabs/profile-privacy-tab.tsx"],
  },
  {
    skeleton: "components/profile/tabs/data-tab-skeleton.tsx",
    loaded: ["components/profile/tabs/profile-data-tab.tsx"],
  },
  {
    skeleton: "components/profile/tabs/ai-settings-tab-skeleton.tsx",
    loaded: ["components/profile/tabs/profile-ai-settings-tab.tsx"],
  },
  {
    skeleton: "components/profile/tabs/developer/developer-panel-skeletons.tsx",
    via: "WebhooksPanelSkeleton",
    loaded: ["components/profile/tabs/developer/webhooks-section.tsx"],
  },
  {
    skeleton: "components/profile/tabs/developer/developer-panel-skeletons.tsx",
    via: "SchedulesPanelSkeleton",
    loaded: ["components/profile/tabs/developer/schedules-section.tsx"],
  },
  {
    skeleton: "components/profile/tabs/developer/developer-tab-skeleton.tsx",
    loaded: [
      "components/profile/tabs/developer/api-keys-section.tsx",
      "components/profile/tabs/developer/ci-next-step.tsx",
      "components/profile/tabs/profile-developer-tab.tsx",
    ],
  },
  {
    skeleton: "components/repos/repos-skeleton.tsx",
    via: "ReposDataSkeleton",
    loaded: [
      "components/repos/scan-repo-panel.tsx",
      "components/repos/repos-list.tsx",
      "components/repos/repos-rail.tsx",
    ],
  },
  {
    skeleton: "components/scanner/scan-detail-skeleton.tsx",
    via: "ScanDetailSkeleton",
    loaded: [
      "components/scanner/scan-summary.tsx",
      "components/scanner/scan-result-detail.tsx",
    ],
  },
  {
    skeleton: "components/scanner/shared-scan-skeleton.tsx",
    loaded: [
      "components/host/report-head.tsx",
      "components/scanner/scan-summary.tsx",
      "components/scanner/scan-result-detail.tsx",
      "app/shared/[token]/page.tsx",
    ],
  },
  {
    skeleton: "components/shares/shares-skeleton.tsx",
    via: "SharesDataSkeleton",
    loaded: [
      "components/shares/shares-stats.tsx",
      "app/shares/page.tsx",
      "components/shares/shares-table.tsx",
    ],
  },
  {
    skeleton: "components/support/support-skeletons.tsx",
    via: "TicketListSkeleton",
    loaded: [
      "components/support/support-tickets.tsx",
      "components/support/support-rail.tsx",
    ],
    ignore: ["thread-header", "messages", "composer"],
  },
  {
    skeleton: "components/support/support-skeletons.tsx",
    via: "TicketThreadSkeleton",
    loaded: ["components/support/support-tickets.tsx"],
    ignore: ["tabs", "tickets"],
  },
  {
    skeleton: "components/teams/teams-skeleton.tsx",
    via: "TeamsDataSkeleton",
    loaded: ["components/teams/teams-list.tsx"],
  },
  {
    skeleton: "components/teams/teams-skeleton.tsx",
    via: "TeamDetailSkeleton",
    loaded: [
      "components/teams/team-detail-header.tsx",
      "components/teams/team-members-list.tsx::TeamMembersList",
      "components/teams/team-side-rail.tsx",
    ],
    ignore: ["pending-invites"],
  },
  // Admin: the console's chrome and the panels that draw their own picture.
  // The panels that take their shape from ADMIN_PANEL_SHAPES are checked
  // against their panels by admin-skeletons.test.ts; Revenue's picture is
  // checked by revenue-source.test.ts.
  {
    skeleton: "components/admin/admin-skeleton.tsx",
    via: "AdminSkeleton",
    loaded: ["app/admin/page.tsx"],
    // The detail card the page draws for a tab's own placeholder.
    ignore: ["detail"],
  },
  {
    skeleton: "components/admin/panel-skeletons.tsx",
    via: "BackupSkeleton",
    loaded: [
      "components/admin/features/backup-manager.tsx",
      "components/admin/features/backup-targets-panel.tsx::BackupTargetsPanel",
    ],
  },
  {
    skeleton: "components/admin/panel-skeletons.tsx",
    via: "UpdaterSkeleton",
    loaded: ["components/admin/features/updater-manager.tsx"],
  },
  {
    skeleton: "components/admin/panel-skeletons.tsx",
    via: "NotificationsSkeleton",
    loaded: ["components/admin/notifications/notifications-manager.tsx"],
  },
  {
    skeleton: "components/admin/users/user-detail-fallback.tsx",
    loaded: ["components/admin/users/user-detail-panel.tsx"],
  },
];

/**
 * Skeleton files that are not a picture of one thing, with the reason. The
 * primitives and the admin shape table are what pictures are made from.
 */
const NOT_A_PAIR: Record<string, string> = {
  "components/pricing/pricing-skeleton.tsx":
    "renders the real hero and plan rail, so their section names are its own",
  "components/profile/profile-skeleton.tsx":
    "the frame and the ?tab= switch; its pictures are tab-skeletons, paired above",
  "components/referrals/referrals-skeleton.tsx":
    "one heading and one panel, shared by the section and its profile fallback",
  "components/admin/shared/panel-skeleton.tsx":
    "the admin shape table, checked panel by panel in admin-skeletons",
  "components/admin/ai-chats/conversation-skeleton.tsx":
    "the conversation picture, paired with the page in admin-skeletons",
  "components/admin/scans/scan-inspector-skeleton.tsx":
    "the scan inspector picture, paired with its panels in admin-skeletons",
  "components/admin/shared/skeleton.tsx":
    "the admin placeholder building blocks, as the primitives are for the app",
  "components/admin/shared/skeleton-parts.tsx":
    "the admin card and row building blocks the panel pictures are made from",
};

/**
 * Admin routes paired with their loaded twin in admin-skeletons.test.ts rather
 * than here. They are still regions.
 */
const UNMARKED_ROUTES: Record<string, string> = {
  "app/pricing/loading.tsx":
    "renders PricingSkeleton, which is the page's own components",
  "app/admin/ai-chats/[id]/loading.tsx":
    "the conversation picture, checked against the page in admin-skeletons",
  "app/admin/scans/[id]/loading.tsx":
    "the scan inspector picture, checked against its panels in admin-skeletons",
};

const isSkeletonFile = (rel: string) =>
  /(^|\/)[\w-]*skeleton[\w-]*\.tsx$/.test(rel);

function sectionsOfPair(pair: Pair, side: "skeleton" | "loaded"): string[] {
  if (side === "skeleton") {
    const [file] = pair.skeleton.split("::");
    if (pair.via) {
      const from = definition(file, pair.via);
      if (!from) throw new Error(`${pair.via} is not defined from ${file}`);
      return read(from, pair.via, true).sections;
    }
    return refRead(pair.skeleton, true).sections;
  }
  // A loaded file that draws its own loading branch names the section twice in
  // a row, once for the branch and once for what replaces it.
  return pair.loaded
    .flatMap((ref) => refRead(ref, false).sections)
    .filter((name, i, all) => name !== all[i - 1])
    .filter((name) => !pair.ignore?.includes(name));
}

const label = (pair: Pair) =>
  pair.via ? `${pair.skeleton} (${pair.via})` : pair.skeleton;

describe("every skeleton is listed with what it stands in for", () => {
  const ALL = [...SKELETON_PAIRS, ...COMPONENT_PAIRS];
  const listed = new Set(ALL.map((p) => p.skeleton.split("::")[0]));

  it("lists every loading.tsx", () => {
    const loadings = walk("app").filter((f) => f.endsWith("/loading.tsx"));
    const missing = loadings.filter(
      (f) =>
        !listed.has(f) && !(f in MESSAGE_ROUTES) && !(f in UNMARKED_ROUTES),
    );
    expect(
      missing,
      `These loading routes are not in SKELETON_PAIRS. Add each with the ` +
        `files its page is built from, or to MESSAGE_ROUTES if it is a ` +
        `sentence and not a picture:\n${missing.join("\n")}`,
    ).toEqual([]);
  });

  it("lists every skeleton component", () => {
    const files = walk("components").filter(isSkeletonFile);
    const missing = files.filter((f) => !listed.has(f) && !(f in NOT_A_PAIR));
    expect(
      missing,
      `These skeleton files are not in COMPONENT_PAIRS. Pair each with the ` +
        `component it stands in for:\n${missing.join("\n")}`,
    ).toEqual([]);
  });

  it("lists nothing that no longer exists", () => {
    const stale = [
      ...ALL.flatMap((p) => [p.skeleton.split("::")[0], ...p.loaded]),
      ...Object.keys(MESSAGE_ROUTES),
      ...Object.keys(UNMARKED_ROUTES),
      ...Object.keys(NOT_A_PAIR),
    ]
      .map((ref) => ref.split("::")[0])
      .filter((f) => !exists(f));
    expect(stale).toEqual([]);
  });

  it("gives every exemption a reason", () => {
    for (const reason of [
      ...Object.values(MESSAGE_ROUTES),
      ...Object.values(UNMARKED_ROUTES),
      ...Object.values(NOT_A_PAIR),
    ]) {
      expect(reason.length).toBeGreaterThan(10);
    }
  });
});

describe("each skeleton carries the sections of its loaded twin, in order", () => {
  it.each(
    [...SKELETON_PAIRS, ...COMPONENT_PAIRS].map((pair) => [label(pair), pair]),
  )("%s", (_name, pair) => {
    const skeleton = sectionsOfPair(pair, "skeleton");
    const loaded = sectionsOfPair(pair, "loaded");
    expect(
      skeleton.length,
      `${label(pair)} marks no data-skeleton-section, so nothing can compare it`,
    ).toBeGreaterThan(0);
    expect(
      loaded.length,
      `${pair.loaded.join(", ")} marks no data-skeleton-section`,
    ).toBeGreaterThan(0);
    expect(
      skeleton,
      `${label(pair)} and what it stands in for disagree about which sections ` +
        `there are or what order they come in. A section the page has and the ` +
        `skeleton lacks appears under the reader on load.`,
    ).toEqual(loaded);
  });
});

/**
 * A branch inside the component it stands in for: the loaded markup and its
 * loading branch sit in one file, so the markers read as the loading names and
 * then the loaded names, and the loading names are the start of the loaded ones.
 */
const INLINE_BRANCHES = [
  "app/history/page.tsx",
  "components/host/danger-score-trend.tsx",
  "components/repos/repo-detail.tsx",
  "components/teams/team-members-list.tsx",
  "components/admin/features/backup-targets-panel.tsx",
  "components/admin/features/email-logs-manager.tsx",
  "components/admin/users/account-history.tsx",
];

describe("an in-component loading branch carries the sections it replaces", () => {
  it.each(INLINE_BRANCHES.filter((f) => read(f).sections.length > 0))(
    "%s",
    (file) => {
      const names = read(file).sections;
      let k = 1;
      while (k * 2 <= names.length) {
        if (names.slice(0, k).join() === names.slice(k, k * 2).join()) break;
        k++;
      }
      expect(
        names.slice(0, k),
        `${file}: the loading branch's sections (${names.join(", ")}) are not ` +
          `repeated by the loaded markup that follows them`,
      ).toEqual(names.slice(k, k * 2));
    },
  );
});

describe("a loading route is a region", () => {
  const loadings = walk("app").filter(
    (f) => f.endsWith("/loading.tsx") && !(f in MESSAGE_ROUTES),
  );

  it.each(loadings)("%s renders a SkeletonRegion", (file) => {
    const src = code(file);
    const direct = /SkeletonRegion/.test(src);
    const viaComponent = read(file, undefined, true).text.includes(
      "SkeletonRegion",
    );
    expect(
      direct || viaComponent,
      `${file} renders no SkeletonRegion, so a screen reader is told nothing ` +
        `is loading`,
    ).toBe(true);
  });
});
