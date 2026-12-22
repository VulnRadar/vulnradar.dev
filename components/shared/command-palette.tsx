"use client";

import { DASHBOARD_HOME_EVENT } from "@/app/dashboard/use-dashboard-link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  Activity,
  Bell,
  BookOpen,
  CalendarClock,
  Code,
  CreditCard,
  Download,
  FileText,
  GitCompareArrows,
  Globe,
  Heart,
  History,
  Key,
  LifeBuoy,
  Lock,
  Radar,
  Share2,
  Shield,
  ShieldAlert,
  Sparkles,
  Users,
  Webhook,
  type LucideIcon,
} from "lucide-react";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { useAuth } from "@/components/providers/auth-provider";
import {
  APP_NAME,
  BILLING_ENABLED,
  ROUTES,
} from "@/lib/config/client-constants";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import {
  buildDocsSearchRecords,
  docsRecordLabel,
} from "@/components/docs/docs-search-records";

interface PaletteEntry {
  id: string;
  label: string;
  href: string;
  icon: LucideIcon;
  /** Extra words the fuzzy match should hit, for names people use but we don't. */
  keywords?: string;
  /** Where it lives, shown at the right edge of the row ("Profile, Developer"). */
  hint?: string;
}

interface PaletteGroup {
  heading: string;
  entries: PaletteEntry[];
}

/**
 * The docs search index, as palette rows. Sections stay out of the list until
 * something is typed: every table-of-contents entry on open is a few hundred
 * rows of noise between the reader and the page names.
 */
const DOCS_ENTRIES = buildDocsSearchRecords().map((record) => ({
  isSection: Boolean(record.heading),
  entry: {
    id: `doc:${record.href}`,
    label: docsRecordLabel(record),
    href: record.href,
    icon: BookOpen,
    keywords: `${record.section} ${record.summary ?? ""} ${record.href}`,
  } satisfies PaletteEntry,
}));

/**
 * Cmd/Ctrl-K palette, mounted once in app/layout.tsx through
 * command-palette-mount.tsx, which imports this file on the first Cmd/Ctrl-K
 * and mounts it open (`defaultOpen`) so that keystroke is not lost.
 *
 * The app has eight top-level sections and no global search of any kind, so
 * every destination was a navigation exercise: scheduled scans meant Profile,
 * then the Developer tab, then the Schedules sub-tab. The entries below are
 * flat on purpose. Anything that takes three navigations in the UI should take
 * one here, which is why the profile sub-tabs are listed as their own rows
 * rather than as "Profile".
 *
 * Deliberately navigation-only for now. Entries that would start work (run a
 * scan, mint an API key) need the target page's own state and confirmation
 * flow, so they belong on the pages that own them.
 */
export function CommandPalette({
  defaultOpen = false,
}: {
  defaultOpen?: boolean;
}) {
  const t = useTranslations("common");
  const [open, setOpen] = useState(defaultOpen);
  const [search, setSearch] = useState("");
  const searching = search.trim() !== "";
  // The input is controlled so the Docs group knows when someone is searching,
  // which means unmounting it on close no longer clears the text by itself.
  if (!open && search !== "") setSearch("");
  const router = useRouter();
  const pathname = usePathname();
  const { me, isStaff } = useAuth();
  const isLoggedIn = !!me?.userId;
  // This list is the densest set of feature entry points in the app: six of
  // these rows are the only one-keystroke route to a feature that a deployment
  // can turn off, and an ungated row here reintroduces the 403-on-arrival the
  // flags exist to prevent. Same convention as BILLING_ENABLED below, which
  // has always dropped its row rather than showing a dead one. Each flag reads
  // its compiled build-time default until the live config lands, which is the
  // value the deployment was built with, so the list does not reshuffle after
  // paint unless an admin has overridden the flag without a rebuild.
  const {
    featureTeams,
    featureApiKeys,
    featureWebhooks,
    featureScheduledScans,
    featureDomainVerification,
  } = useClientConfig();

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "k" && e.key !== "K") return;
      if (!e.metaKey && !e.ctrlKey) return;
      e.preventDefault();
      setOpen((prev) => !prev);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // Close on navigation. The palette is outside the route subtree, so a
  // client-side navigation does not unmount it and it would otherwise stay
  // open on top of the page it just sent the user to.
  //
  // Compared during render rather than in an effect on [pathname]: an effect
  // also runs once on mount, where it would shut a palette that was mounted
  // open (`defaultOpen`) in the same commit that opened it.
  const [seenPathname, setSeenPathname] = useState(pathname);
  if (pathname !== seenPathname) {
    setSeenPathname(pathname);
    setOpen(false);
  }

  const groups = useMemo<PaletteGroup[]>(() => {
    const out: PaletteGroup[] = [];

    if (isLoggedIn) {
      out.push({
        heading: t("paletteGoTo"),
        entries: [
          {
            id: "scanner",
            label: t("paletteEntryScanner"),
            href: ROUTES.DASHBOARD,
            icon: Radar,
            keywords: "scan new dashboard",
          },
          {
            id: "history",
            label: t("paletteEntryHistory"),
            href: ROUTES.HISTORY,
            icon: History,
            keywords: "past scans results",
          },
          {
            id: "assets",
            label: t("paletteEntryAssets"),
            href: ROUTES.ASSETS,
            icon: Globe,
            keywords: "hosts inventory",
          },
          ...(featureDomainVerification
            ? [
                {
                  id: "attack-surface",
                  label: t("paletteEntryAttackSurface"),
                  href: ROUTES.ATTACK_SURFACE,
                  icon: ShieldAlert,
                  keywords: "domains verified portfolio",
                },
              ]
            : []),
          {
            id: "public-scans",
            label: t("paletteEntryPublicScans"),
            href: ROUTES.PUBLIC_SCANS,
            icon: Globe,
            keywords: "directory listed",
          },
          {
            id: "repos",
            label: t("paletteEntryRepos"),
            href: ROUTES.REPOS,
            icon: Code,
            keywords: "github repositories code",
          },
          {
            id: "compare",
            label: t("paletteEntryCompare"),
            href: ROUTES.COMPARE,
            icon: GitCompareArrows,
            keywords: "diff difference regression",
          },
          {
            id: "shares",
            label: t("paletteEntryShares"),
            href: ROUTES.SHARES,
            icon: Share2,
            keywords: "share report link",
          },
          ...(featureTeams
            ? [
                {
                  id: "teams",
                  label: t("paletteEntryTeams"),
                  href: ROUTES.TEAMS,
                  icon: Users,
                  keywords: "members invite organisation",
                },
              ]
            : []),
          {
            id: "badge",
            label: t("paletteEntryBadge"),
            href: ROUTES.BADGE,
            icon: Shield,
            keywords: "embed snippet readme svg",
          },
          {
            id: "inbox",
            label: t("paletteEntryInbox"),
            href: ROUTES.NOTIFICATIONS,
            icon: Bell,
            keywords: "inbox unread alerts replies",
          },
        ],
      });

      // The whole group goes when all three are off, rather than leaving a
      // heading over nothing.
      const developerEntries: PaletteEntry[] = [
        ...(featureScheduledScans
          ? [
              {
                id: "schedules",
                label: t("paletteEntrySchedules"),
                href: ROUTES.SCHEDULES,
                icon: CalendarClock,
                keywords: "recurring cron monitoring daily weekly",
              },
            ]
          : []),
        ...(featureWebhooks
          ? [
              {
                id: "webhooks",
                label: t("paletteEntryWebhooks"),
                href: ROUTES.ALERTS,
                icon: Webhook,
                keywords: "callback notify integration slack",
              },
            ]
          : []),
        ...(featureApiKeys
          ? [
              {
                id: "api-keys",
                label: t("paletteEntryApiKeys"),
                href: `${ROUTES.PROFILE}?tab=developer&dtab=api-keys`,
                icon: Key,
                keywords: "token secret integration",
                hint: t("paletteHintProfileDeveloper"),
              },
            ]
          : []),
      ];
      if (developerEntries.length > 0) {
        out.push({
          heading: t("paletteMonitoring"),
          entries: developerEntries,
        });
      }

      out.push({
        heading: t("paletteAccount"),
        entries: [
          {
            id: "profile",
            label: t("paletteEntryProfile"),
            href: ROUTES.PROFILE,
            icon: Users,
            keywords: "name email avatar general",
            hint: t("paletteHintProfile"),
          },
          {
            id: "security",
            label: t("paletteEntrySecurity"),
            href: `${ROUTES.PROFILE}?tab=security`,
            icon: Lock,
            keywords: "2fa totp password sessions backup codes",
            hint: t("paletteHintProfile"),
          },
          {
            id: "notifications",
            label: t("paletteEntryNotifications"),
            href: `${ROUTES.PROFILE}?tab=notifications`,
            icon: Activity,
            keywords: "email digest alerts",
            hint: t("paletteHintProfile"),
          },
          {
            id: "privacy",
            label: t("paletteEntryPrivacy"),
            href: `${ROUTES.PROFILE}?tab=privacy`,
            icon: Shield,
            keywords: "public private visibility default share directory",
            hint: t("paletteHintProfile"),
          },
          {
            id: "data",
            label: t("paletteEntryData"),
            href: `${ROUTES.PROFILE}?tab=data`,
            icon: Download,
            keywords: "export delete account gdpr download",
            hint: t("paletteHintProfile"),
          },
          ...(BILLING_ENABLED
            ? [
                {
                  id: "billing",
                  label: t("paletteEntryBilling"),
                  href: `${ROUTES.PROFILE}?tab=billing`,
                  icon: CreditCard,
                  keywords: "subscription invoice upgrade card",
                  hint: t("paletteHintProfile"),
                },
              ]
            : []),
        ],
      });

      if (isStaff) {
        out.push({
          heading: t("paletteStaff"),
          entries: [
            {
              id: "admin",
              label: t("paletteEntryAdmin"),
              href: ROUTES.ADMIN,
              icon: Sparkles,
              keywords: "staff moderation users",
            },
          ],
        });
      }
    }

    out.push({
      heading: isLoggedIn
        ? t("paletteHelp")
        : t("paletteAbout", { app: APP_NAME }),
      entries: [
        {
          id: "docs",
          label: t("paletteEntryDocs"),
          href: ROUTES.DOCS,
          icon: BookOpen,
          keywords: "guide help manual setup",
        },
        {
          id: "docs-api",
          label: t("paletteEntryDocsApi"),
          href: ROUTES.DOCS_API,
          icon: Code,
          keywords: "rest endpoints developers",
        },
        {
          id: "playground",
          label: t("paletteEntryPlayground"),
          href: ROUTES.API_PLAYGROUND,
          icon: Code,
          keywords: "try explorer request",
        },
        {
          id: "changelog",
          label: t("paletteEntryChangelog"),
          href: ROUTES.CHANGELOG,
          icon: FileText,
          keywords: "releases versions what is new",
        },
        ...(isLoggedIn
          ? [
              {
                id: "support-tickets",
                label: t("paletteEntrySupportTickets"),
                href: ROUTES.SUPPORT,
                icon: LifeBuoy,
                keywords: "help ticket new thread shared reply",
              },
            ]
          : []),
        {
          id: "contact",
          label: t("paletteEntryContact"),
          href: ROUTES.CONTACT,
          icon: LifeBuoy,
          keywords: "help email support message",
        },
        ...(BILLING_ENABLED
          ? [
              {
                id: "pricing",
                label: t("paletteEntryPricing"),
                href: ROUTES.PRICING,
                icon: CreditCard,
                keywords: "plans cost upgrade",
              },
            ]
          : []),
        {
          id: "donate",
          label: t("paletteEntryDonate"),
          href: ROUTES.DONATE,
          icon: Heart,
          keywords: "support sponsor fund",
        },
      ],
    });

    out.push({
      heading: t("paletteDocs"),
      entries: DOCS_ENTRIES.filter((row) => searching || !row.isSection).map(
        (row) => ({ ...row.entry, hint: t("paletteHintDocs") }),
      ),
    });

    return out;
  }, [
    t,
    searching,
    isLoggedIn,
    isStaff,
    featureTeams,
    featureApiKeys,
    featureWebhooks,
    featureScheduledScans,
    featureDomainVerification,
  ]);

  const go = useCallback(
    (href: string) => {
      setOpen(false);
      router.push(href);
      if (href === ROUTES.DASHBOARD)
        window.dispatchEvent(new Event(DASHBOARD_HOME_EVENT));
    },
    [router],
  );

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title={t("paletteTitle")}
      description={t("paletteDescription", { app: APP_NAME })}
    >
      <Command loop>
        <CommandInput
          aria-label={t("paletteSearchLabel")}
          placeholder={t("palettePlaceholder")}
          value={search}
          onValueChange={setSearch}
        />
        <CommandList>
          <CommandEmpty>{t("paletteEmpty")}</CommandEmpty>
          {groups.map((group) => (
            <CommandGroup key={group.heading} heading={group.heading}>
              {group.entries.map((entry) => (
                <CommandItem
                  key={entry.id}
                  value={`${entry.label} ${entry.keywords ?? ""}`}
                  onSelect={() => go(entry.href)}
                >
                  <entry.icon
                    aria-hidden
                    className="h-4 w-4 shrink-0 text-muted-foreground"
                  />
                  {/* A nav name out of the palette registry, not user data, so
                      there is nothing to clip it for. */}
                  <span className="min-w-0">{entry.label}</span>
                  {entry.hint && (
                    <span
                      aria-hidden="true"
                      className="ml-auto shrink-0 pl-3 text-xs text-muted-foreground max-sm:hidden"
                    >
                      {entry.hint}
                    </span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
        </CommandList>
      </Command>
      {/* Keys only exist on a keyboard, so a phone gets the one line that is
          still true: what the palette searches. */}
      <div className="flex items-center gap-4 border-t border-border/50 px-4 py-2.5 text-xs text-muted-foreground">
        <span className="hidden items-center gap-1 sm:inline-flex">
          <Kbd>{t("paletteKeyUp")}</Kbd>
          <Kbd>{t("paletteKeyDown")}</Kbd> {t("paletteMove")}
        </span>
        <span className="hidden items-center gap-1 sm:inline-flex">
          <Kbd>{t("paletteKeyEnter")}</Kbd> {t("paletteOpen")}
        </span>
        <span className="hidden items-center gap-1 sm:inline-flex">
          <Kbd>{t("paletteKeyEsc")}</Kbd> {t("paletteClose")}
        </span>
        <span className="sm:ml-auto">{t("paletteFooter")}</span>
      </div>
    </CommandDialog>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded border border-border/60 bg-muted px-1 py-0.5 font-mono text-[11px]">
      {children}
    </kbd>
  );
}
