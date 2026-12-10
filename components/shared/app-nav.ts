import {
  BookOpen,
  CalendarClock,
  Clock,
  Columns2,
  GitBranch,
  Link2,
  Radar,
  SlidersHorizontal,
  User,
  Users,
  Webhook,
  Award,
  type LucideIcon,
} from "lucide-react";
import { ROUTES } from "@/lib/config/client-constants";
import type { FeatureSurface } from "@/lib/config/feature-surfaces";
import type { TourAnchor } from "@/lib/tour/anchors";

/**
 * Where the signed-in shell sends you, written once for the three places that
 * list destinations: the desktop top bar, the phone tab bar and the account
 * menu (the avatar popover on a desktop, the More sheet on a phone). They used
 * to be a list inside header.tsx that the header and its mobile sheet each
 * mapped over, which is why a destination added to one was missing from the
 * other.
 *
 * Plain data and no React, so a test can read it without a renderer.
 */

/** Key under the "nav" namespace (lib/i18n/messages/en/nav.json). */
export type NavLabel =
  | "scanner"
  | "history"
  | "compare"
  | "repos"
  | "teams"
  | "badge"
  | "shared"
  | "schedules"
  | "alerts"
  | "profile"
  | "docs"
  | "admin";

export interface NavDestination {
  href: string;
  label: NavLabel;
  icon: LucideIcon;
  /** The product tour's anchor for this destination, where it walks to one. */
  tour?: TourAnchor;
  /** Client feature flag this destination depends on, if any. */
  feature?: FeatureSurface;
}

// Schedules and Alerts are standalone pages (ui-refresh-history-alerts), and
// ROUTES has no entry for them yet.
const SCHEDULES_HREF = "/schedules";
const ALERTS_HREF = "/alerts";

// Badge is a top-level tab and Developer deliberately is not (standing owner
// rule): scheduled scans, webhooks and API keys live under Profile and their
// own pages. Admin is the staff-only link after the separator, with no icon in
// the top bar (shields are not used as decoration anywhere).
export const DESKTOP_NAV: NavDestination[] = [
  { href: ROUTES.DASHBOARD, label: "scanner", icon: Radar },
  {
    href: ROUTES.HISTORY,
    label: "history",
    icon: Clock,
    tour: "navHistory",
  },
  {
    href: ROUTES.COMPARE,
    label: "compare",
    icon: Columns2,
    tour: "navCompare",
  },
  { href: ROUTES.REPOS, label: "repos", icon: GitBranch },
  {
    href: ROUTES.TEAMS,
    label: "teams",
    icon: Users,
    tour: "navTeams",
    feature: "teams",
  },
  { href: ROUTES.BADGE, label: "badge", icon: Award },
];

/** The phone tab bar's destinations. A fourth item, More, is not a page. */
export const TAB_BAR: NavDestination[] = [
  { href: ROUTES.DASHBOARD, label: "scanner", icon: Radar },
  { href: ROUTES.HISTORY, label: "history", icon: Clock },
  { href: ROUTES.TEAMS, label: "teams", icon: Users, feature: "teams" },
];

/** What the desktop avatar menu lists beyond the top bar's own destinations. */
export const ACCOUNT_DESTINATIONS: NavDestination[] = [
  { href: ROUTES.SHARES, label: "shared", icon: Link2, tour: "navShares" },
  { href: SCHEDULES_HREF, label: "schedules", icon: CalendarClock },
  { href: ALERTS_HREF, label: "alerts", icon: Webhook },
  { href: ROUTES.PROFILE, label: "profile", icon: User, tour: "navProfile" },
  { href: ROUTES.DOCS, label: "docs", icon: BookOpen },
];

/**
 * What the phone's More sheet lists: the destinations the tab bar and the
 * account menu do not cover on a phone (the desktop top bar's Compare, Repos
 * and Badge) plus the account menu's own list. Teams is a tab, so it is not
 * repeated here.
 */
export const MORE_DESTINATIONS: NavDestination[] = [
  DESKTOP_NAV.find((d) => d.label === "repos")!,
  DESKTOP_NAV.find((d) => d.label === "compare")!,
  DESKTOP_NAV.find((d) => d.label === "badge")!,
  ...ACCOUNT_DESTINATIONS,
];

/** Staff only: the caller decides who sees it, exactly as the top bar does. */
export const ADMIN_DESTINATION: NavDestination = {
  href: ROUTES.ADMIN,
  label: "admin",
  icon: SlidersHorizontal,
};

/**
 * Whether `href` is the section the page is in. Public Scans, Assets and
 * Attack Surface are tabs under History (components/history/
 * history-view-tabs.tsx), not a section of their own, so History reads as
 * active on them: a top-level destination reachable from the strip that lit
 * nothing in the bar read as being outside the app.
 */
export function isNavActive(pathname: string, href: string): boolean {
  const base = href.split("?")[0].split("#")[0];
  return (
    pathname === base ||
    pathname.startsWith(`${base}/`) ||
    (href === ROUTES.HISTORY &&
      (pathname === ROUTES.PUBLIC_SCANS ||
        pathname === ROUTES.ASSETS ||
        pathname === ROUTES.ATTACK_SURFACE))
  );
}

/**
 * Padding for the page column under the phone tab bar, so the footer ends at
 * the bar's top edge instead of behind it. The bar's own height is 4rem plus
 * the home-indicator inset.
 */
export const TAB_BAR_CLEARANCE =
  "pb-[calc(4rem+env(safe-area-inset-bottom))] sm:pb-0";
