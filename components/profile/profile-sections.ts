import {
  Bell,
  CreditCard,
  Database,
  Eye,
  Gift,
  Link2,
  Lock,
  Sparkles,
  SquareTerminal,
  User,
  type LucideIcon,
} from "lucide-react";
import { ROUTES } from "@/lib/config/client-constants";
import type { ProfileTab } from "./types";

/**
 * The sections of /profile, defined once (ledger 6k13). The phone section
 * picker, its bottom sheet and the desktop sub-nav all render this list, so a
 * section can never be reachable on one width and missing on the other.
 *
 * The three groups are the three reasons anyone is on the page: the account
 * itself, the things built against it, and the switches that change what the
 * product does to you.
 */
export interface ProfileSection {
  id: ProfileTab;
  /** English. The page reads profile.sections.<id>.label for the reader. */
  label: string;
  /** One line, shown on the phone button and in the sheet. English; the
   *  translated line is profile.sections.<id>.description. */
  description: string;
  icon: LucideIcon;
}

export interface ProfileSectionGroup {
  /** Names the group's words in the profile catalog (profile.groups.<key>). */
  key: "account" | "build" | "preferences";
  /** English, for code that reads sections without a language. */
  label: string;
  sections: ProfileSection[];
}

export const PROFILE_SECTION_GROUPS: ProfileSectionGroup[] = [
  {
    key: "account",
    label: "Account",
    sections: [
      {
        id: "general",
        label: "General",
        description: "Name, email and avatar",
        icon: User,
      },
      {
        id: "security",
        label: "Security",
        description: "Password, two-factor, sessions",
        icon: Lock,
      },
      {
        id: "social",
        label: "Social",
        description: "Linked sign-in accounts",
        icon: Link2,
      },
      {
        id: "billing",
        label: "Billing",
        description: "Plan, invoices, payment method",
        icon: CreditCard,
      },
    ],
  },
  {
    key: "build",
    label: "Build with it",
    sections: [
      {
        id: "developer",
        label: "Developer",
        description: "API keys and CI use",
        icon: SquareTerminal,
      },
      {
        id: "ai",
        label: "AI",
        description: "Model and chat settings",
        icon: Sparkles,
      },
    ],
  },
  {
    key: "preferences",
    label: "Preferences",
    sections: [
      {
        id: "notifications",
        label: "Notifications",
        description: "Email and in-app alerts",
        icon: Bell,
      },
      {
        id: "privacy",
        label: "Privacy",
        description: "Public pages and visibility",
        icon: Eye,
      },
      {
        id: "data",
        label: "Data",
        description: "Export or delete your data",
        icon: Database,
      },
    ],
  },
];

/**
 * Referrals is not in the groups above because most instances never show it:
 * billing off, or the program off, and the section is not listed at all. The
 * page puts it after Billing while the program is on (app/profile/page.tsx),
 * and ?tab=referrals is a valid address only then.
 */
export const PROFILE_REFERRALS_SECTION: ProfileSection = {
  id: "referrals",
  label: "Referrals",
  description: "Your link, credit and sign-ups",
  icon: Gift,
};

export const PROFILE_SECTION_IDS: ProfileTab[] = PROFILE_SECTION_GROUPS.flatMap(
  (g) => g.sections.map((s) => s.id),
);

/**
 * Old ?tab= values that still mean a section of this page. Links in sent
 * email, docs and bookmarks outlive the layout they were written for.
 */
const TAB_ALIASES: Record<string, ProfileTab> = {
  account: "general",
  profile: "general",
  password: "security",
  "two-factor": "security",
  "2fa": "security",
  sessions: "security",
  connections: "social",
  github: "social",
  discord: "social",
  "api-keys": "developer",
  keys: "developer",
  api: "developer",
  export: "data",
  delete: "data",
};

/**
 * Old ?tab= (and ?dtab=) values whose content moved to a page of its own:
 * webhooks and scheduled scans to /alerts and /schedules, verified domains to
 * Attack Surface. A link that meant one of them lands there, not on a section
 * that no longer holds it.
 */
const MOVED_TABS: Record<string, string> = {
  webhooks: ROUTES.ALERTS,
  alerts: ROUTES.ALERTS,
  schedules: ROUTES.SCHEDULES,
  domains: ROUTES.ATTACK_SURFACE,
};

export type ProfileTabTarget =
  { kind: "section"; id: ProfileTab } | { kind: "page"; href: string };

/**
 * Where a ?tab= value lands. Unknown or missing values land on General.
 * `dtab` is Developer's old sub-tab: ?tab=developer&dtab=webhooks meant the
 * webhooks that now live on /alerts.
 */
export function resolveProfileTab(
  tab: string | null | undefined,
  dtab?: string | null,
): ProfileTabTarget {
  const raw = (tab ?? "").toLowerCase();
  if (Object.hasOwn(MOVED_TABS, raw)) {
    return { kind: "page", href: MOVED_TABS[raw] };
  }
  if (
    raw === "developer" &&
    dtab &&
    Object.hasOwn(MOVED_TABS, dtab.toLowerCase())
  ) {
    return { kind: "page", href: MOVED_TABS[dtab.toLowerCase()] };
  }
  if (raw === PROFILE_REFERRALS_SECTION.id) {
    return { kind: "section", id: PROFILE_REFERRALS_SECTION.id };
  }
  if ((PROFILE_SECTION_IDS as string[]).includes(raw)) {
    return { kind: "section", id: raw as ProfileTab };
  }
  if (Object.hasOwn(TAB_ALIASES, raw)) {
    return { kind: "section", id: TAB_ALIASES[raw] };
  }
  return { kind: "section", id: "general" };
}
