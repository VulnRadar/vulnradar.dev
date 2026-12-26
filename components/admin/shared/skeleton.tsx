import {
  StatStripSkeleton,
  type StatSkeletonItem,
} from "@/components/shared/stat-strip";
import {
  SKELETON_BLANK,
  SkeletonBlock,
  SkeletonRegion,
} from "@/components/shared/skeleton";
import { useAdminSeed } from "@/components/admin/admin-seed";
import {
  HealthRows,
  useHealthWords,
} from "@/components/admin/features/health-rows";
import {
  HEALTH_ROW_COUNT,
  buildHealthNotices,
  buildHealthRows,
} from "@/components/admin/features/health-overview-utils";
import {
  CardBones,
  DividedRowsBones,
  LogRowsBones,
  PanelHeaderBones,
  TableBones,
} from "./skeleton-parts";

/**
 * The shapes the admin panels' loading branches are drawn from, as thin
 * wrappers over the shared skeleton primitives (components/shared/skeleton).
 * Every block here is a SkeletonBlock whose height is the loaded line's, never
 * a guess, so a panel that swaps its placeholder for its content does not move.
 *
 * SkeletonRegion comes through here because each shape is a body that sits
 * inside a panel whose header is already on screen, so the live region is
 * declared at the call site that knows what is loading. There is one
 * SkeletonRegion: the primitives' (role status, aria-busy, a hidden label).
 * There is no `Skeleton` export any more: it was the second block primitive
 * this file used to re-export, with its own pulse and no reduced-motion case.
 */
export { SkeletonRegion };

/**
 * Skeleton for the admin stat strip: `segments` is the tile count the panel
 * passes, or `groups` the tile count of each strip on a page with several.
 */
export function StatBarSkeleton({
  segments = 5,
  groups,
  headings,
  items,
  headingText,
}: {
  items?: StatSkeletonItem[][];
  headingText?: string[];
  segments?: number;
  groups?: number[];
  headings?: boolean;
}) {
  return (
    <div data-skeleton-section="stats">
      <StatStripSkeleton
        cells={segments}
        groups={groups}
        headings={headings}
        items={items}
        headingText={headingText}
      />
    </div>
  );
}

/**
 * The Overview tab's health list: a dot, a label with its value on the same
 * baseline, and a one-line detail underneath, matching the rows HealthOverview
 * renders (px-5 py-4, a 20px name line, a 19.5px text-xs leading-relaxed
 * detail). The row count comes from buildHealthRows itself (HEALTH_ROW_COUNT),
 * not from a number typed here. When the server already read the checks, the
 * rows themselves are drawn, so one that wraps is as tall as it will be.
 */
export function HealthListSkeleton({
  rows = HEALTH_ROW_COUNT,
}: {
  rows?: number;
}) {
  const { health } = useAdminSeed();
  const words = useHealthWords();
  if (health) {
    return (
      <div className={SKELETON_BLANK}>
        <HealthRows
          rows={buildHealthRows(health, { words })}
          notices={buildHealthNotices(health, words)}
          onNavigate={() => {}}
        />
      </div>
    );
  }
  return (
    <ul className="divide-y divide-border/50 border-t border-border/50">
      {Array.from({ length: rows }).map((_, i) => (
        <li key={i} className="flex items-start gap-3 px-5 py-4">
          <SkeletonBlock width={8} height={8} className="mt-1.5 rounded-full" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <SkeletonBlock width={128} height={20} />
              <SkeletonBlock width={80} height={16} />
            </div>
            <SkeletonBlock width="46ch" height={19.5} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * The whole System Health card: the state icon tile, title over subtitle, the
 * refresh control (an icon on a phone, "Refresh" from sm up), then the list.
 * HealthOverview draws the header itself while it waits, so only the list is
 * its own loading branch; the tab fallback and the route need all of it.
 */
export function HealthCardSkeleton() {
  return (
    <CardBones section="health">
      <div className="flex items-center justify-between gap-3 px-5 pb-4 pt-5">
        <div className="flex min-w-0 items-center gap-3">
          <SkeletonBlock width={32} height={32} className="rounded-lg" />
          <div className="flex min-w-0 flex-col gap-0.5">
            <SkeletonBlock width={112} height={16} />
            {/* One line, two on a phone, with no gap between them. */}
            <div>
              <SkeletonBlock width={224} height={16} />
              <SkeletonBlock width={96} height={16} className="sm:hidden" />
            </div>
          </div>
        </div>
        <SkeletonBlock className="size-9 sm:w-[6.5rem]" />
      </div>
      <HealthListSkeleton />
    </CardBones>
  );
}

/**
 * AdminPanelHeader as a loading shape (shared/panel-header.tsx), which 18 of
 * the 19 lazily-loaded admin panels open with. `filterRows` is the control
 * rows hung under the heading: a search field, a chip row, or both.
 */
export function PanelHeaderSkeleton({
  filterRows = 0,
}: {
  filterRows?: number;
}) {
  return <PanelHeaderBones filterRows={filterRows} />;
}

/**
 * A settings tab body: clustered rows of label and description on the left, a
 * control on the right, matching SettingField (a 20px label over a 16px
 * description, a 36px control, py-4 and a divider).
 */
export function SettingsFieldsSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="divide-y divide-border/40 overflow-hidden rounded-lg border border-border/40">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="flex flex-col justify-between gap-3 px-4 py-4 sm:flex-row sm:items-start sm:px-5"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <SkeletonBlock width={160} height={20} />
            <SkeletonBlock width="30ch" height={16} />
          </div>
          <SkeletonBlock width={128} height={36} />
        </div>
      ))}
    </div>
  );
}

/**
 * A divided log list (Error Logs, Email Logs): a subject line, a metadata line
 * and the trailing pill and button. Deliberately not a table: neither panel
 * has a header row or an avatar.
 */
export function LogListSkeleton({ rows = 6 }: { rows?: number }) {
  return <LogRowsBones rows={rows} />;
}

/**
 * A divided list of tall rows: a square tile, a title, text lines and a
 * trailing pill. Broadcasts, Security Alerts and Blocked Rules render it.
 *
 * `boxed` is the modal variant (Team Members): rows with their own border in a
 * gap stack rather than dividers inside a card.
 */
export function RowListSkeleton({
  rows = 5,
  lead = "tile",
  lines = 2,
  trailing = true,
  boxed = false,
}: {
  rows?: number;
  /** The row's leading element: a 40px tile, a round avatar, or nothing. */
  lead?: "tile" | "avatar" | "none";
  /** Text lines in the row body, below the title line. */
  lines?: number;
  trailing?: boolean;
  boxed?: boolean;
}) {
  if (!boxed) {
    return (
      <DividedRowsBones
        rows={rows}
        lead={lead}
        lines={lines}
        trailing={trailing}
      />
    );
  }
  return (
    <div className="space-y-2">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="flex items-start gap-3 rounded-lg border border-border/50 bg-muted/30 p-3"
        >
          {lead !== "none" && (
            <SkeletonBlock
              width={lead === "avatar" ? 32 : 40}
              height={lead === "avatar" ? 32 : 40}
              className={lead === "avatar" ? "rounded-full" : undefined}
            />
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <SkeletonBlock width="33%" height={20} />
            {Array.from({ length: lines }).map((_, j) => (
              <SkeletonBlock
                key={j}
                width={j === lines - 1 ? "50%" : "100%"}
                height={16}
              />
            ))}
          </div>
          {trailing && (
            <SkeletonBlock width={64} height={20} className="rounded-full" />
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * The Scanner Queue card's body: the count strip and the two age cells, inside
 * the card's own padding. The strip is the only admin stat strip that lives
 * inside its card rather than above it, so this is a body shape, not the
 * `stats` option every other panel uses.
 */
export function QueueBodySkeleton() {
  return (
    <div className="space-y-4">
      <StatStripSkeleton cells={4} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {[0, 1].map((i) => (
          <div
            key={i}
            className="flex flex-col gap-1.5 rounded-md border border-border/40 bg-muted/20 px-3 py-2.5"
          >
            <SkeletonBlock width={96} height={12} />
            <SkeletonBlock width={64} height={20} />
            <SkeletonBlock width="34ch" height={16} />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * A data table: a 40px header band and 56px rows, the TableScrollArea + Table
 * pattern the admin directories use. No border or padding of its own, because
 * every table sits in a CardContent at p-0 inside a card that draws the
 * border. `columns` are the widths of the columns after the first, `avatar`
 * adds the round lead the user and staff directories have, and `from` is the
 * breakpoint the real table appears at (md for every admin directory; below it
 * the panel is a card list).
 */
export function DataTableSkeleton({
  rows = 6,
  columns = [96, 72, 64],
  avatar = false,
  from = "md",
}: {
  rows?: number;
  columns?: number[];
  avatar?: boolean;
  from?: "sm" | "md";
}) {
  return (
    <TableBones rows={rows} columns={columns} avatar={avatar} from={from} />
  );
}
