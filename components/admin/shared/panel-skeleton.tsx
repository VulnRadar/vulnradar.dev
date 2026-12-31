import type { ComponentType } from "react";
import { cn } from "@/lib/ui/utils";
import { ALL_ADMIN_NAV_ITEMS, type AdminTabKey } from "@/components/admin/nav";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { OWN_PANEL_SKELETONS } from "@/components/admin/panel-skeletons";
import {
  DataTableSkeleton,
  HealthCardSkeleton,
  LogListSkeleton,
  PanelHeaderSkeleton,
  QueueBodySkeleton,
  RowListSkeleton,
  SettingsFieldsSkeleton,
  StatBarSkeleton,
} from "./skeleton";
import { AuditEntriesBones } from "@/components/admin/audit/audit-log";
import { AuditFilterBar } from "@/components/admin/audit/audit-filter-bar";
import { EMPTY_AUDIT_FILTERS } from "@/components/admin/audit/audit-filters";
import { FilterChips } from "@/components/admin/shared/filter-chips";
import { ListSearchInput } from "@/components/shared/list-filter-bar";
import { ReferralTotalsList } from "@/components/admin/features/referrals/referral-totals";
import {
  MemberRowBones,
  MembersHeader,
} from "@/components/admin/features/referrals/referral-members";
import type { ReferralTotalsWindow } from "@/lib/admin/referrals-shared";
import { CardBones } from "./skeleton-parts";
import {
  UsersDirectoryBones,
  STAT_KEYS,
} from "@/components/admin/users/users-tab";
import { SystemSettingsManager } from "@/components/admin/features/system-settings-manager";
import { useTranslations } from "next-intl";

const NO_TOTALS: ReferralTotalsWindow = {
  signups: 0,
  notQualified: [],
  conversions: 0,
  onHold: 0,
  discountCents: 0,
  pendingCents: 0,
  paidCents: 0,
  clawedBackCents: 0,
  expiredCents: 0,
};

/** One stand-in line where the reasons go; its words are never shown. */
const BONE_TOTALS = {
  ...NO_TOTALS,
  notQualified: [{ reason: "self_referral", count: 0 }],
};

/** The real totals table, which is all static but its numbers and reasons. */
function TotalsBones() {
  return (
    <div className="[&_[data-reason]]:text-transparent [&_td]:text-transparent">
      <ReferralTotalsList
        totals={{ allTime: BONE_TOTALS, last30Days: NO_TOTALS }}
      />
    </div>
  );
}

/** AdminPanelHeader over the real filter bar, which takes no data. */
function AuditFiltersBones() {
  return (
    <CardBones section="filters">
      <div className="space-y-4 px-4 pb-5 pt-5 sm:px-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <SkeletonBlock width={32} height={32} />
            <div className="flex min-w-0 flex-col gap-0.5">
              <SkeletonBlock width={160} height={24} />
              <SkeletonBlock width={224} height={16} />
            </div>
          </div>
          <SkeletonBlock width={96} height={36} />
        </div>
        <AuditFilterBar filters={EMPTY_AUDIT_FILTERS} onChange={() => {}} />
      </div>
    </CardBones>
  );
}

function MembersBones() {
  return (
    <CardBones section="members">
      <MembersHeader search="" onSearch={() => {}} />
      <MemberRowBones />
    </CardBones>
  );
}

/** The list's real filter chips and search box over rows shaped like
 *  ReferralListRow. */
function ReferralListBones() {
  const t = useTranslations("adminContent.referrals");
  const tCommon = useTranslations("adminShell.common");
  const chips = (group: string, labels: string[]) => (
    <FilterChips
      label={group}
      options={labels.map((label) => ({ id: label, label }))}
      value={labels[0]}
      onChange={() => {}}
    />
  );
  return (
    <CardBones section="list">
      <div className="space-y-3 border-b border-border/50 p-4 sm:p-5">
        {chips(t("manager.filterState"), [
          tCommon("all"),
          t("state.signed_up"),
          t("state.converted"),
          t("state.pending_payout"),
          t("state.paid"),
          t("state.reversed"),
          t("state.rejected"),
        ])}
        <div className="flex flex-wrap items-center gap-3">
          {chips(t("manager.filterHold"), [t("manager.any"), t("onHold")])}
          <ListSearchInput
            value=""
            onChange={() => {}}
            placeholder={t("manager.codePlaceholder")}
            label={t("manager.codeLabel")}
            className="max-w-xs"
          />
        </div>
      </div>
      <div data-skeleton-varies="rows" className="divide-y divide-border/50">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="flex flex-col gap-1 px-4 py-3 sm:px-5">
            <SkeletonBlock width="60%" height={26} />
            <SkeletonBlock className="h-8 w-4/5 sm:h-4" />
          </div>
        ))}
      </div>
    </CardBones>
  );
}

/**
 * One table describing the shape of every admin destination that does not own
 * a loading picture, and one component that draws it.
 *
 * Four destinations (Backups, Updater, Site Notifications, Revenue) draw their
 * own picture from components/admin/panel-skeletons.tsx, so they are not in
 * the table: AdminPanelSkeleton below picks that picture first. The other
 * seventeen are keyed by AdminTabKey, so a destination added to VALID_TABS
 * with neither a picture nor a shape is a type error rather than a tab that
 * silently loads as something else.
 *
 * Every block is drawn from the shared skeleton primitives, with the heights
 * of the loaded lines, and every top-level region carries the
 * data-skeleton-section name the loaded panel's matching region carries, in
 * the same order.
 *
 * The shapes are read off the real panels. What is not derivable stays honest
 * about it: a count that only the loaded data knows is reserved at the number
 * the panel asks its API for, and a card whose body cannot be predicted is
 * drawn as a header and nothing else, because reserving the wrong body is what
 * this table exists to stop.
 */

type BodyKind =
  /** TableScrollArea + Table, the shape most directories arrive in. */
  | "table"
  /** A divided list of tall rows with a leading icon tile. */
  | "rows"
  /** The log viewers' one-line-plus-metadata rows. */
  | "logs"
  /** SettingField clusters. */
  | "settings"
  /** A stack of label + input pairs (Compose Broadcast, Add Access Rule). */
  | "form"
  /** Scanner Queue's in-card count strip over its two age cells. */
  | "queue"
  /** Nothing below the header. */
  | "none";

export interface CardShape {
  /** The data-skeleton-section the loaded card carries. */
  section: string;
  /**
   * "panel" is AdminPanelHeader: a 32px icon tile, a title, a subtitle and an
   * action cluster. "none" is a card that starts straight into its body.
   */
  header?: "panel" | "none";
  /** Control rows below the heading: a search field, a chip row, or both. */
  filterRows?: number;
  body?: BodyKind;
  /** Rows in the body. The panel's own page size where it has one. */
  rows?: number;
  /** Table bodies: widths of the columns after the first. */
  columns?: number[];
  /** Table bodies: the round lead the user and staff directories have. */
  avatar?: boolean;
  /** Draws the whole section itself, for one that is mostly static text. */
  render?: ComponentType;
}

export interface PanelShape {
  /**
   * The panel opens with a bare h2 and a paragraph above its cards instead of
   * putting its title in the first card's header. Three do, in three
   * grammars: "stack" (Referrals: a column below sm, a row above it, with
   * Refresh), "wrap" (Support tickets and Engine feedback: a wrapping row) and
   * "plain" (AI Conversations: the title and one line, nothing beside them).
   */
  heading?: "stack" | "wrap" | "plain";
  /** The heading's static title and line, so it wraps as loaded. */
  headingWords?: [string, string];
  /** Cells in the panel's stat strip, or one entry per strip for the panels
   *  that stack two (the user directory does). Omitted means no strip. */
  stats?: number | number[];
  /** True when every strip has a small heading over it, as the user
   *  directory's do. */
  statHeadings?: boolean;
  /** The strips' static tile labels and headings, so they wrap as loaded. */
  statLabels?: string[][];
  statHeadingText?: string[];
  statTrailing?: string[];
  /** Overview is the System Health card and nothing else. */
  health?: boolean;
  /** Support tickets is a two-pane mail layout, not a stack of cards. */
  panes?: boolean;
  /** The cards below all of the above, in order. */
  cards?: CardShape[];
}

export type ShapedAdminTab = Exclude<
  AdminTabKey,
  keyof typeof OWN_PANEL_SKELETONS
>;

export const ADMIN_PANEL_SHAPES: Record<ShapedAdminTab, PanelShape> = {
  overview: { health: true },
  "queue-status": { cards: [{ section: "queue", body: "queue" }] },
  "error-logs": {
    cards: [{ section: "list", filterRows: 1, body: "logs" }],
  },
  "email-logs": {
    cards: [{ section: "list", filterRows: 1, body: "logs" }],
  },
  // Four headed strips: accounts, usage, the signup cohort, lifecycle emails.
  users: {
    stats: [5, 6, 6, 4],
    statHeadings: true,
    statTrailing: [
      "Ran a scan",
      "Active schedule",
      "Active webhook",
      "Back a week later",
      "2FA on",
    ],
    statHeadingText: [
      "Accounts",
      "Usage",
      "Signups in the last 30 days",
      "Lifecycle emails",
    ],
    statLabels: [
      [
        "Total users",
        "New users (7d)",
        "2FA enabled",
        "Disabled",
        "Google-only left",
      ],
      [
        "Total scans",
        "Scans (24h)",
        "Active API keys",
        "Active webhooks",
        "Schedules",
        "Shared scans",
      ],
      [
        "Signed up",
        "Ran a scan",
        "Active schedule",
        "Active webhook",
        "Back a week later",
        "2FA on",
      ],
      [
        "Watch reminders",
        "Scheduled within 7d",
        "Dormant notes",
        "Scanned within 14d",
      ],
    ],
    // A function, not the component itself: users-tab reads these labels, so
    // the two files import each other.
    cards: [{ section: "directory", render: () => <UsersDirectoryBones /> }],
  },
  teams: {
    cards: [
      {
        section: "directory",
        filterRows: 1,
        body: "table",
        columns: [72, 96, 80, 64],
      },
    ],
  },
  admins: {
    stats: 5,
    cards: [
      {
        section: "directory",
        body: "table",
        avatar: true,
        columns: [88, 72, 96, 64],
      },
    ],
  },
  // Two cards: the filter card carries the category chips and the search box
  // and has no body at all, and the entries below it are a bare table with no
  // header of their own.
  audit: {
    stats: 4,
    statLabels: [
      ["Last 24 hours", "Last 7 days", "Staff active (7d)", "On accounts (7d)"],
    ],
    cards: [
      { section: "filters", render: AuditFiltersBones },
      {
        section: "entries",
        header: "none",
        render: () => (
          <CardBones section="entries">
            <AuditEntriesBones rows={10} />
          </CardBones>
        ),
      },
    ],
  },
  "support-tickets": { heading: "wrap", panes: true },
  "ai-chats": {
    heading: "plain",
    stats: 6,
    cards: [
      {
        section: "directory",
        filterRows: 1,
        body: "table",
        columns: [64, 64, 96],
      },
    ],
  },
  "security-alerts": {
    stats: 5,
    cards: [{ section: "list", body: "rows", rows: 4 }],
  },
  "access-rules": {
    stats: 4,
    cards: [
      { section: "add", body: "form" },
      {
        section: "list",
        filterRows: 1,
        body: "table",
        columns: [80, 72, 64, 64, 56],
      },
    ],
  },
  "blocked-data": {
    stats: 3,
    cards: [
      { section: "lookup", body: "none", filterRows: 1 },
      { section: "list", filterRows: 1, body: "rows", rows: 5 },
    ],
  },
  content: {
    cards: [
      {
        section: "list",
        filterRows: 1,
        body: "table",
        columns: [96, 80, 64],
      },
    ],
  },
  "scam-reports": {
    cards: [
      { section: "reports", body: "rows", rows: 3 },
      { section: "decisions", filterRows: 1, body: "rows", rows: 3 },
    ],
  },
  broadcast: {
    stats: 3,
    cards: [
      { section: "compose", body: "form" },
      { section: "history", body: "rows", rows: 5 },
    ],
  },
  // The key list under its filter chips, then the four sunset notice stages.
  "api-key-versions": {
    cards: [
      { section: "keys", filterRows: 1, body: "rows", rows: 6 },
      { section: "stages", body: "rows", rows: 4 },
    ],
  },
  // A bare heading, the nine-line totals table, then the referral list under
  // its two filter rows. Neither card has a header of its own.
  referrals: {
    heading: "stack",
    headingWords: [
      "Referrals",
      "Sign-ups, conversions and credit, who is in the program, and every referral with its history.",
    ],
    cards: [
      { section: "totals", header: "none", render: TotalsBones },
      { section: "members", header: "none", render: MembersBones },
      { section: "list", header: "none", render: ReferralListBones },
    ],
  },
  settings: {
    cards: [
      // The manager draws both cards itself, so what waits for the admin
      // data or the chunk is exactly what waits for the settings.
      {
        section: "settings",
        render: () => <SystemSettingsManager placeholder />,
      },
      { section: "cleanup", render: () => null },
    ],
  },
  "engine-feedback": {
    heading: "wrap",
    cards: [
      {
        section: "checks",
        filterRows: 1,
        body: "table",
        rows: 6,
        columns: [64, 64, 48, 48, 40, 48, 48, 48, 48, 56],
      },
      {
        section: "tags",
        body: "table",
        rows: 4,
        columns: [64, 56, 56],
      },
      {
        section: "candidates",
        body: "table",
        rows: 3,
        columns: [48, 48, 64],
      },
      // Promoted rules, drawn by its own component below the three above.
      {
        section: "promoted",
        body: "table",
        rows: 2,
        columns: [96, 80, 72, 64],
      },
    ],
  },
  "check-research": {
    cards: [
      { section: "status", body: "none" },
      { section: "drafts", body: "rows", rows: 2 },
      { section: "checks", body: "rows", rows: 2 },
      { section: "proposals", body: "none" },
      {
        section: "advisories",
        filterRows: 1,
        body: "table",
        rows: 5,
        columns: [96, 72, 64, 64],
      },
      { section: "runs", body: "rows", rows: 3 },
    ],
  },
};

const DEFAULT_CARDS: CardShape[] = [{ section: "list", body: "table" }];

function CardBody({ card }: { card: CardShape }) {
  const { body = "table", rows = 6, columns, avatar } = card;
  switch (body) {
    case "table":
      // The card around it already draws the border, and the real body is a
      // CardContent at p-0 with the table flush inside it.
      return (
        <DataTableSkeleton rows={rows} columns={columns} avatar={avatar} />
      );
    case "rows":
      return <RowListSkeleton rows={rows} />;
    case "logs":
      return <LogListSkeleton rows={rows} />;
    case "settings":
      return (
        <div className="p-4 sm:p-5">
          <SettingsFieldsSkeleton />
        </div>
      );
    case "form":
      // Three label and field pairs: a 16px label over a 36px field, 20px
      // apart, at the card's own padding.
      return (
        <div className="flex flex-col gap-5 p-4 sm:p-5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col gap-2">
              <SkeletonBlock width={112} height={16} />
              <SkeletonBlock width="100%" height={36} />
            </div>
          ))}
        </div>
      );
    case "queue":
      return (
        <div className="px-4 py-5 sm:px-5">
          <QueueBodySkeleton />
        </div>
      );
    case "none":
      return null;
  }
}

function PanelCard({ card }: { card: CardShape }) {
  const { section, header = "panel", filterRows = 0, render: Render } = card;
  if (Render) return <Render />;
  return (
    <CardBones section={section}>
      {header === "panel" && <PanelHeaderSkeleton filterRows={filterRows} />}
      {header === "none" && filterRows > 0 && (
        <div className="flex flex-col gap-3 border-b border-border/50 p-4 sm:p-5">
          {Array.from({ length: filterRows }).map((_, i) => (
            <SkeletonBlock key={i} width="100%" height={36} />
          ))}
        </div>
      )}
      <CardBody card={card} />
    </CardBones>
  );
}

/** The bare h2 and paragraph some panels open with, and their Refresh button. */
function HeadingBones({
  kind,
  words,
}: {
  kind: "stack" | "wrap" | "plain";
  words?: [string, string];
}) {
  return (
    <div
      data-skeleton-section="heading"
      className={cn(
        "flex gap-3",
        kind === "stack" &&
          "flex-col sm:flex-row sm:items-start sm:justify-between",
        kind === "wrap" && "flex-wrap items-start justify-between",
      )}
    >
      {words ? (
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight text-foreground">
            {words[0]}
          </h2>
          <p className="text-sm text-muted-foreground">{words[1]}</p>
        </div>
      ) : (
        <div className="flex min-w-0 flex-col gap-0.5">
          <SkeletonBlock width={176} height={kind === "plain" ? 24 : 28} />
          <SkeletonBlock width="54ch" height={20} />
        </div>
      )}
      {kind !== "plain" && <SkeletonBlock width={104} height={36} />}
    </div>
  );
}

/** Four filter chips over the two panes of the support inbox. */
function PanesBones() {
  return (
    <>
      <div className="flex gap-1.5">
        {[64, 80, 96, 72].map((w, i) => (
          <SkeletonBlock
            key={i}
            width={w}
            height={28}
            className="rounded-full"
          />
        ))}
      </div>
      <div className="grid gap-4 lg:h-[38rem] lg:grid-cols-[minmax(0,21rem)_1fr]">
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <div data-skeleton-section="list">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="flex flex-col gap-1 border-b border-border/40 px-4 py-3 pl-5 last:border-b-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <SkeletonBlock width="50%" height={20} />
                  <SkeletonBlock width={40} height={16} />
                </div>
                <SkeletonBlock width="66%" height={16} />
                <SkeletonBlock width="100%" height={39} />
                <SkeletonBlock width="33%" height={20} className="mt-0.5" />
              </div>
            ))}
          </div>
        </div>
        <div
          data-skeleton-section="thread"
          className="hidden rounded-xl border border-border bg-card lg:block"
        />
      </div>
    </>
  );
}

/**
 * One admin destination's placeholder, in its own live region, named after the
 * destination.
 *
 * The name comes from the nav table, so it is the same word the operator
 * clicked and it cannot drift from it. A destination with its own picture
 * (OWN_PANEL_SKELETONS) draws that, which is already a labelled region; every
 * other goes through the shape table.
 *
 * `bodyOnly` is for a panel that has already drawn its own heading while it
 * waits (Referrals): it leaves the table's heading out so the page does not
 * show two.
 */
export function AdminPanelSkeleton({
  tab,
  bodyOnly = false,
}: {
  tab: AdminTabKey;
  bodyOnly?: boolean;
}) {
  const t = useTranslations("adminShell");
  const tAll = useTranslations();
  const Own = (
    OWN_PANEL_SKELETONS as Partial<Record<AdminTabKey, ComponentType>>
  )[tab];
  if (Own) return <Own />;
  const known = ALL_ADMIN_NAV_ITEMS.some((item) => item.key === tab);
  const shape = ADMIN_PANEL_SHAPES[tab as ShapedAdminTab];
  return (
    <SkeletonRegion
      label={
        known
          ? t("loadingSection", { section: tAll(`adminShell.nav.${tab}`) })
          : t("loadingSectionUnknown")
      }
    >
      <PanelSkeleton
        {...shape}
        heading={bodyOnly ? undefined : shape.heading}
      />
    </SkeletonRegion>
  );
}

/**
 * The placeholder for one admin destination.
 *
 * Called with a shape from ADMIN_PANEL_SHAPES, never with a hand-written one:
 * the whole point of the table is that the fallback, the route skeleton and
 * the panel's own pre-fetch state cannot describe the same tab differently.
 *
 * No live region of its own: AdminPanelSkeleton above is the labelled entry
 * point, and a second nested status region means the same load is announced
 * twice.
 */
/**
 * The shape table names its static words in English; each is looked up in the
 * namespace of the panel that prints it, so both wrap the same way.
 */
function useShapeWords(): (word: string) => string {
  const tUsers = useTranslations("adminPeople.users.stats");
  const tAudit = useTranslations("adminActivity");
  const tReferrals = useTranslations("adminContent.referrals.manager");
  return (word) => {
    switch (word) {
      case "Last 24 hours":
        return tAudit("range.24h");
      case "Last 7 days":
        return tAudit("range.7d");
      case "Staff active (7d)":
        return tAudit("stats.staffActive");
      case "On accounts (7d)":
        return tAudit("stats.onAccounts");
      case "Referrals":
        return tReferrals("title");
      case "Sign-ups, conversions and credit, who is in the program, and every referral with its history.":
        return tReferrals("intro");
      default:
        return Object.hasOwn(STAT_KEYS, word) ? tUsers(STAT_KEYS[word]) : word;
    }
  };
}

/** The strips' tiles from a shape's labels. */
export function statItems(labels?: string[][], trailing?: string[]) {
  return labels?.map((strip) =>
    strip.map((label) => ({ label, note: trailing?.includes(label) })),
  );
}

export function PanelSkeleton({
  heading,
  headingWords,
  stats,
  statHeadings,
  statLabels,
  statHeadingText,
  statTrailing,
  health,
  panes,
  cards = DEFAULT_CARDS,
}: PanelShape) {
  const words = useShapeWords();
  if (health) return <HealthCardSkeleton />;

  return (
    <div className="space-y-4">
      {heading && (
        <HeadingBones
          kind={heading}
          words={
            headingWords && [words(headingWords[0]), words(headingWords[1])]
          }
        />
      )}

      {/* The strip sits above the cards, which is where every panel that has
          one puts it (see components/admin/users/users-tab.tsx). Scanner Queue
          is the exception and keeps its strip in the card body instead, which
          is why that one is a body kind rather than a `stats` count. */}
      {stats !== undefined && (
        <StatBarSkeleton
          groups={Array.isArray(stats) ? stats : [stats]}
          headings={statHeadings}
          items={statItems(
            statLabels?.map((strip) => strip.map(words)),
            statTrailing?.map(words),
          )}
          headingText={statHeadingText?.map(words)}
        />
      )}

      {panes ? (
        <PanesBones />
      ) : (
        cards.map((card) => <PanelCard key={card.section} card={card} />)
      )}
    </div>
  );
}
