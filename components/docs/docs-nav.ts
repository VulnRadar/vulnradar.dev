import { APP_NAME } from "@/lib/config/client-constants";

import type { NavItem, NavSection } from "./docs-types";
import { toc as accountSecurityToc } from "./toc/account-security";
import { toc as administrationToc } from "./toc/administration";
import { toc as aiToc } from "./toc/ai";
import { toc as alertsToc } from "./toc/alerts";
import { toc as apiToc } from "./toc/api";
import { toc as apiErrorsToc } from "./toc/api-errors";
import { toc as apiMigrateV4Toc } from "./toc/api-migrate-v4";
import { toc as apiPlaygroundToc } from "./toc/api-playground";
import { toc as apiQuickstartToc } from "./toc/api-quickstart";
import { toc as apiVersioningToc } from "./toc/api-versioning";
import { toc as architectureToc } from "./toc/architecture";
import { toc as billingToc } from "./toc/billing";
import { toc as ciToc } from "./toc/ci";
import { toc as cliToc } from "./toc/cli";
import { toc as configToc } from "./toc/config";
import { toc as contributingToc } from "./toc/contributing";
import { toc as checksToc } from "./toc/checks";
import { toc as extensionToc } from "./toc/extension";
import { toc as githubToc } from "./toc/github";
import { toc as glossaryToc } from "./toc/glossary";
import { toc as homeToc } from "./toc/home";
import { toc as quickstartToc } from "./toc/quickstart";
import { toc as rateLimitsToc } from "./toc/rate-limits";
import { toc as reportsToc } from "./toc/reports";
import { toc as resultsToc } from "./toc/results";
import { toc as scanningToc } from "./toc/scanning";
import { toc as scheduledScansToc } from "./toc/scheduled-scans";
import { toc as sdkToc } from "./toc/sdk";
import { toc as selfHostingToc } from "./toc/self-hosting";
import { toc as selfHostingProductionToc } from "./toc/self-hosting-production";
import { toc as selfHostingUpgradesToc } from "./toc/self-hosting-upgrades";
import { toc as sharingToc } from "./toc/sharing";
import { toc as supportToc } from "./toc/support";
import { toc as teamsToc } from "./toc/teams";
import { toc as triageToc } from "./toc/triage";
import { toc as troubleshootingToc } from "./toc/troubleshooting";
import { toc as webhooksToc } from "./toc/webhooks";

/**
 * The documentation set, in reading order.
 *
 * One table drives the sidebar, the mobile drawer, the breadcrumb label, and
 * the previous/next pager, so those four can never disagree about what the
 * set contains or what a page is called. Every label except "Introduction"
 * (the /docs index, which carries a longer marketing-style H1) matches the
 * target page's own <h1> exactly, so a reader who clicks "Rate Limits" lands
 * on a page titled Rate Limits.
 */
export const DOCS_NAV: NavSection[] = [
  {
    id: "start-here",
    title: "Start here",
    audience: "use",
    items: [
      {
        href: "/docs",
        template: "concept",
        source: "app/docs/page.tsx",
        toc: homeToc,
        label: "Introduction",
        summary: "What the scanner does and how to get a first result",
        exact: true,
      },
      {
        href: "/docs/quickstart",
        template: "quickstart",
        source: "app/docs/quickstart/page.tsx",
        toc: quickstartToc,
        label: "Run your first scan",
        summary:
          "Paste a URL, get a result in the browser, with or without an account",
      },
      {
        href: "/docs/extension",
        template: "guide",
        source: "app/docs/extension/page.tsx",
        toc: extensionToc,
        label: "Browser Extension",
        summary: "Scan from the toolbar, auto-scan, on-page alerts",
      },
    ],
  },
  {
    id: "using",
    title: `Using ${APP_NAME}`,
    audience: "use",
    items: [
      {
        href: "/docs/scanning",
        template: "guide",
        source: "app/docs/scanning/page.tsx",
        toc: scanningToc,
        label: "Scanning a Site",
        summary: "Quick, Deep and Bulk, the result panels, and signing in",
      },
      {
        href: "/docs/scheduled-scans",
        template: "guide",
        source: "app/docs/scheduled-scans/page.tsx",
        toc: scheduledScansToc,
        label: "Scheduled Scans",
        summary: "Recurring scans on a schedule, with regression alerts",
      },
      {
        href: "/docs/alerts",
        template: "guide",
        source: "app/docs/alerts/page.tsx",
        toc: alertsToc,
        label: "Alerts: email, Discord, Slack",
        summary:
          "Send finished scans and new critical findings to a channel, in four clicks",
      },
      {
        href: "/docs/triage",
        template: "guide",
        source: "app/docs/triage/page.tsx",
        toc: triageToc,
        label: "Triage & Remediation",
        summary: "Move each finding from open to fixed",
      },
      {
        href: "/docs/teams",
        template: "guide",
        source: "app/docs/teams/page.tsx",
        toc: teamsToc,
        label: "Teams",
        summary: "Roles, invitations, and sharing scans across a team",
      },
      {
        href: "/docs/sharing",
        template: "guide",
        source: "app/docs/sharing/page.tsx",
        toc: sharingToc,
        label: "Sharing & Public Pages",
        summary: "Share links, the public directory, host reports, badges",
      },
      {
        href: "/docs/account-security",
        template: "guide",
        source: "app/docs/account-security/page.tsx",
        toc: accountSecurityToc,
        label: "Account Security",
        summary: "2FA, sessions, social logins, and your data",
      },
      {
        href: "/docs/billing",
        template: "reference",
        source: "app/docs/billing/page.tsx",
        toc: billingToc,
        label: "Plans and Billing",
        summary: "Plan limits, credits, upgrading, and cancelling",
      },
      {
        href: "/docs/troubleshooting",
        template: "reference",
        source: "app/docs/troubleshooting/page.tsx",
        toc: troubleshootingToc,
        label: "Troubleshooting Scans",
        summary: "Failures, timeouts, blocked targets, and empty results",
      },
    ],
  },
  {
    id: "integrations",
    title: "Integrations & AI",
    audience: "use",
    items: [
      {
        href: "/docs/github",
        template: "guide",
        source: "app/docs/github/page.tsx",
        toc: githubToc,
        label: "GitHub Scanning",
        summary: "Scan a connected repo for secrets and code flaws",
      },
      {
        href: "/docs/ai",
        template: "guide",
        source: "app/docs/ai/page.tsx",
        toc: aiToc,
        label: "AI Features",
        summary: "Vera chat, verification, summaries, repo review, BYOK keys",
      },
    ],
  },
  {
    id: "running",
    title: "Running your own",
    audience: "run",
    items: [
      {
        href: "/docs/self-hosting",
        template: "quickstart",
        source: "app/docs/self-hosting/page.tsx",
        toc: selfHostingToc,
        label: "Self-Hosting",
        summary:
          "Prebuilt image or your own build, .env, first start, first admin",
      },
      {
        href: "/docs/self-hosting/production",
        template: "guide",
        source: "app/docs/self-hosting/production/page.tsx",
        toc: selfHostingProductionToc,
        label: "Going to production",
        summary:
          "TLS behind Caddy or nginx, email, Stripe, AI providers, a Node host, the hardening checklist",
      },
      {
        href: "/docs/self-hosting/upgrades",
        template: "guide",
        source: "app/docs/self-hosting/upgrades/page.tsx",
        toc: selfHostingUpgradesToc,
        label: "Backups, upgrades and rollback",
        summary:
          "Scheduled backups, restoring, upgrading by tag, rolling back without data loss",
      },
      {
        href: "/docs/administration",
        template: "reference",
        source: "app/docs/administration/page.tsx",
        toc: administrationToc,
        label: "Administration",
        summary: "The admin panel, staff roles, backups, and retention",
      },
      {
        href: "/docs/config",
        template: "reference",
        source: "app/docs/config/page.tsx",
        toc: configToc,
        label: "Configuration",
        // Was "Every CONFIG_* value and every environment variable", which the
        // page does not deliver. The Settings tables are generated from
        // SETTINGS_REGISTRY, so they do list every key the admin panel can
        // edit; what the page does not list is the CONFIG_* constants outside
        // the registry, or every environment variable. Layer 1 names only the
        // values an operator is likely to change. Promising completeness makes
        // a reader stop looking after not finding their value.
        summary: "How configuration resolves, and the values you will change",
      },
    ],
  },
  {
    id: "api-reference",
    title: "API reference",
    audience: "build",
    items: [
      {
        href: "/docs/api/quickstart",
        template: "quickstart",
        source: "app/docs/api/quickstart/page.tsx",
        toc: apiQuickstartToc,
        label: "API quickstart",
        summary: "Start a scan with a key, poll it, and read the findings",
      },
      {
        href: "/docs/ci",
        template: "guide",
        source: "app/docs/ci/page.tsx",
        toc: ciToc,
        label: "Fail a build on findings",
        summary:
          "Block a merge on critical or high findings over your limit, from GitHub, GitLab or any CI",
      },
      {
        href: "/docs/api",
        template: "reference",
        source: "app/docs/api/page.tsx",
        toc: apiToc,
        label: "API Reference",
        summary:
          "Every supported operation, the finding object, and the status codes",
      },
      {
        href: "/docs/api/playground",
        template: "guide",
        source: "app/docs/api/playground/page.tsx",
        toc: apiPlaygroundToc,
        label: "API Playground",
        summary: "Send live calls and copy them as code in your language",
      },
      {
        href: "/docs/api/errors",
        template: "reference",
        source: "app/docs/api/errors/page.tsx",
        toc: apiErrorsToc,
        label: "API Errors",
        summary: "Every error code, its status, and whether to retry",
      },
      {
        href: "/docs/api/versioning",
        template: "reference",
        source: "app/docs/api/versioning/page.tsx",
        toc: apiVersioningToc,
        label: "API Versioning",
        summary:
          "What a version promises, how long v3 is supported, pinning, and the URLs that never move",
      },
      {
        href: "/docs/api/migrate-v4",
        template: "guide",
        source: "app/docs/api/migrate-v4/page.tsx",
        toc: apiMigrateV4Toc,
        label: "Migrating to API v4",
        summary:
          "Every difference from v3, the path of each operation in both, and what each client changes",
      },
      {
        href: "/docs/reports",
        template: "guide",
        source: "app/docs/reports/page.tsx",
        toc: reportsToc,
        label: "Reports & Compliance",
        summary: "Export SARIF, PDF, Markdown, or a compliance crosswalk",
      },
      {
        href: "/docs/cli",
        template: "guide",
        source: "app/docs/cli/page.tsx",
        toc: cliToc,
        label: "CLI",
        summary: "Run scans from the terminal and gate CI on findings",
      },
      {
        href: "/docs/webhooks",
        template: "guide",
        source: "app/docs/webhooks/page.tsx",
        toc: webhooksToc,
        label: "Webhooks",
        summary: "Verify a signed delivery and read its payload",
      },
      {
        href: "/docs/sdk",
        template: "guide",
        source: "app/docs/sdk/page.tsx",
        toc: sdkToc,
        label: "Building an SDK",
        summary:
          "The catalogue, finding ids, errors and a checklist for a client library",
      },
      {
        href: "/docs/rate-limits",
        template: "reference",
        source: "app/docs/rate-limits/page.tsx",
        toc: rateLimitsToc,
        label: "Rate Limits",
        summary:
          "Daily quotas, named limits, the per-target cap, and every 429",
      },
    ],
  },
  {
    id: "internals",
    title: "Internals",
    audience: "run",
    items: [
      {
        href: "/docs/architecture",
        template: "concept",
        source: "app/docs/architecture/page.tsx",
        toc: architectureToc,
        label: "Architecture",
        summary: "Request lifecycle, subsystems, and the check registry",
      },
      {
        href: "/docs/contributing",
        template: "guide",
        source: "app/docs/contributing/page.tsx",
        toc: contributingToc,
        label: "Contributing",
        summary:
          "Run it from source with a dev database, the scripts, the test tiers, the PR gate",
      },
    ],
  },
  {
    id: "reference",
    title: "Reference",
    audience: "shared",
    items: [
      {
        href: "/docs/results",
        template: "concept",
        source: "app/docs/results/page.tsx",
        toc: resultsToc,
        label: "How a scan is scored",
        summary:
          "What severity, the verdict, the danger score, the grade and confidence mean",
      },
      {
        href: "/docs/checks",
        template: "reference",
        source: "app/docs/checks/page.tsx",
        toc: checksToc,
        label: `What ${APP_NAME} checks`,
        summary: "All categories with one line and a count each",
      },
      {
        href: "/docs/glossary",
        template: "reference",
        source: "app/docs/glossary/page.tsx",
        toc: glossaryToc,
        label: "Glossary",
        summary: "One line per term, each linking to the page that explains it",
      },
      {
        href: "/docs/support",
        template: "guide",
        source: "app/docs/support/page.tsx",
        toc: supportToc,
        label: "Getting help",
        summary: "Contact form or ticket, ticket statuses, reporting a bug",
      },
    ],
  },
];

function withChildren(items: NavItem[]): NavItem[] {
  return items.flatMap((item) => [item, ...withChildren(item.children ?? [])]);
}

/** Flat reading order, for the sitemap, llms.txt and anything else that lists every page. */
export const DOCS_PAGES: NavItem[] = DOCS_NAV.flatMap((section) =>
  withChildren(section.items),
);

export function isNavItemActive(item: NavItem, pathname: string) {
  // Both branches of this ternary used to be `pathname === item.href`, so
  // `exact` did nothing and a sub-page lit no nav entry at all: on
  // /docs/api/playground the sidebar highlighted nothing, which reads as
  // having navigated out of the docs. `exact` exists for /docs itself, which
  // is a prefix of every other docs URL and would otherwise stay lit
  // everywhere; everything else matches its own path or anything under it.
  if (item.exact) return pathname === item.href;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

export interface DocsPageContext {
  section?: NavSection;
  current?: NavItem;
  previous?: NavItem;
  next?: NavItem;
  /** 1-based position on a numbered path; undefined everywhere else. */
  stepIndex?: number;
}

/**
 * The entry for the current path, its section, and what sits either side of it
 * within that section. Previous and next stop at the section's edge: a pager
 * that walked the whole set sent a reader finishing the scan guides into the
 * self-hosting install.
 */
export function docsPageContext(pathname: string): DocsPageContext {
  for (const section of DOCS_NAV) {
    const items = withChildren(section.items);
    const index = items.findIndex((item) => item.href === pathname);
    if (index === -1) continue;
    return {
      section,
      current: items[index],
      previous: items[index - 1],
      next: items[index + 1],
      stepIndex: section.path ? index + 1 : undefined,
    };
  }
  return {};
}
