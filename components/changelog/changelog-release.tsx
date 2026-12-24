import { ChevronRight, Link2 } from "lucide-react";
import { cn } from "@/lib/ui/utils";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { APP_NAME } from "@/lib/config/client-constants";
import { pluralize } from "@/lib/ui/plural";
import {
  isOversizeRelease,
  releaseIsoDate,
  releaseSlug,
} from "@/components/changelog/release-meta";
import { releaseHref } from "@/components/changelog/pagination";
import {
  CHANGE_CATEGORIES,
  CHANGE_CATEGORY_ORDER as CATEGORY_ORDER,
  type Change,
  type ChangeCategory,
  type Release,
} from "@/lib/changelog/data";

/**
 * A solid version of each category's colour, for the group marker and the
 * dots in the at-a-glance strip.
 *
 * CHANGE_CATEGORIES already carries a colour per category, but as a combined
 * badge class string whose background sits at 10% opacity: correct behind
 * text, invisible on a 6px dot. Same tokens, painted solid. Written out as
 * literal class strings because Tailwind only compiles what it can see in
 * the source.
 */
export const CATEGORY_ACCENT: Record<ChangeCategory, string> = {
  security: "bg-[hsl(var(--severity-critical))]",
  added: "bg-[hsl(var(--success))]",
  fixed: "bg-[hsl(var(--warning))]",
  changed: "bg-[hsl(var(--severity-low))]",
  performance: "bg-primary",
  deprecated: "bg-[hsl(var(--severity-info))]",
  breaking: "bg-[hsl(var(--severity-high))]",
  improved: "bg-primary",
  removed: "bg-[hsl(var(--severity-info))]",
  engine: "bg-muted-foreground",
  api: "bg-muted-foreground",
  admin: "bg-muted-foreground",
  cli: "bg-muted-foreground",
  extension: "bg-muted-foreground",
  accessibility: "bg-muted-foreground",
  selfhost: "bg-muted-foreground",
};

/**
 * What one entry of each category is called, for the disclosure that reveals
 * the rest of a long group. "Show 278 more fixed" is not a sentence; the
 * category label is an adjective in half the cases and a noun in the other
 * half, so the noun is written out rather than derived from the label.
 */
const CATEGORY_NOUN: Record<ChangeCategory, string> = {
  security: "security changes",
  added: "additions",
  fixed: "fixes",
  changed: "changes",
  performance: "performance changes",
  deprecated: "deprecations",
  breaking: "breaking changes",
  improved: "improvements",
  removed: "removals",
  engine: "engine changes",
  api: "API changes",
  admin: "admin changes",
  cli: "CLI changes",
  extension: "extension changes",
  accessibility: "accessibility changes",
  selfhost: "developer and self-hosting changes",
};

/**
 * How many entries of a group are shown before the rest go behind a
 * disclosure, and the size a group has to reach before that happens.
 *
 * 3.8.0 ships 480 entries in one release, 286 of them fixes. Rendered flat
 * that is roughly forty screens of near-identical rows on the one page a
 * returning user opens to find out what changed, and the older releases
 * underneath it are unreachable without scrolling past all of it. Eight and
 * fourteen are chosen so that a release condensed to the sixty-odd grouped
 * entries this one is heading for mostly does not collapse at all: a group
 * has to be meaningfully long before anything is hidden.
 *
 * <details> rather than a client-side toggle, so the whole release is still
 * in the HTML for search, for the AI assistant's knowledge base, and for
 * anyone printing the page.
 */
const GROUP_PREVIEW = 8;
const GROUP_COLLAPSE_MIN = 14;

/** How many entries of its first group a condensed card previews. */
export const CONDENSED_PREVIEW_ITEMS = 3;

/**
 * The tint on a type chip's border. Only the two groups a reader must not
 * miss carry one: a row of fifteen outlined chips in fifteen colours reads as
 * noise. Written out as literal strings for Tailwind's scanner.
 */
const CHIP_BORDER: Partial<Record<ChangeCategory, string>> = {
  breaking: "border-[hsl(var(--severity-high)/0.4)]",
  security: "border-[hsl(var(--severity-critical)/0.4)]",
};

export interface CategoryGroup {
  category: ChangeCategory | "other";
  label: string;
  /** Plural noun for the entries, used in the "show the rest" disclosure. */
  noun: string;
  accent: string;
  items: Change[];
}

export function groupByCategory(changes: Change[]): CategoryGroup[] {
  const groups: CategoryGroup[] = [];

  for (const category of CATEGORY_ORDER) {
    const items = changes.filter((change) => change.category === category);
    if (items.length === 0) continue;
    groups.push({
      category,
      label: CHANGE_CATEGORIES[category].label,
      noun: CATEGORY_NOUN[category],
      accent: CATEGORY_ACCENT[category],
      items,
    });
  }

  // Entries written before the category field existed, and any category the
  // data grows that this file has not been taught yet. They keep their place
  // rather than disappearing.
  const known = new Set<string>(CATEGORY_ORDER);
  const rest = changes.filter(
    (change) => !change.category || !known.has(change.category),
  );
  if (rest.length > 0) {
    groups.push({
      category: "other",
      label: "Other",
      noun: "entries",
      accent: "bg-muted-foreground",
      items: rest,
    });
  }

  return groups;
}

function ChangeRow({ change }: { change: Change }) {
  return (
    <li className="py-3">
      <h4 className="text-sm font-semibold text-foreground">{change.label}</h4>
      <p className="mt-1 max-w-[76ch] text-[13.5px] leading-relaxed text-muted-foreground">
        {change.desc}
      </p>
    </li>
  );
}

function GroupHeading({ group, id }: { group: CategoryGroup; id?: string }) {
  return (
    <h3
      id={id}
      className="flex items-center gap-2 border-b border-border/50 pb-2"
    >
      <span
        aria-hidden="true"
        className={cn("h-3.5 w-1 shrink-0 rounded-full", group.accent)}
      />
      {/* One notch above the entry titles below it (15 against 14), so the
          ladder inside a release card reads release title, group, entry. */}
      <span className="text-[15px] font-semibold tracking-tight text-foreground">
        {group.label}
      </span>
      <span className="text-xs tabular-nums text-muted-foreground">
        {group.items.length}
      </span>
    </h3>
  );
}

function CategorySection({
  group,
  slug,
}: {
  group: CategoryGroup;
  slug: string;
}) {
  const collapse = group.items.length >= GROUP_COLLAPSE_MIN;
  const shown = collapse ? group.items.slice(0, GROUP_PREVIEW) : group.items;
  const hidden = collapse ? group.items.slice(GROUP_PREVIEW) : [];

  return (
    <section id={`${slug}-${group.category}`} className="scroll-mt-24">
      <GroupHeading group={group} />

      <ul className="divide-y divide-border/40">
        {shown.map((change, i) => (
          <ChangeRow key={i} change={change} />
        ))}
      </ul>

      {/* Named group so the marker and the two labels can all read the open
          state, the same `group-open/name` form
          components/ai-chat/message-content.tsx already uses. */}
      {hidden.length > 0 && (
        <details className="group/more border-t border-border/40">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-sm text-sm font-medium text-muted-foreground marker:content-none hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
            {/* A real icon. This used to be a numeric entity for U+25B6, which
                carries emoji presentation by default on Windows and on most
                phones, so the disclosure marker rendered as a blue emoji
                triangle sitting next to text set in the UI font. A lucide
                glyph inherits currentColor and the icon sizing every other
                control here uses. */}
            <ChevronRight
              aria-hidden="true"
              className="h-3.5 w-3.5 shrink-0 transition-transform group-open/more:rotate-90"
            />
            <span className="group-open/more:hidden">
              Show {hidden.length} more {group.noun}
            </span>
            <span className="hidden group-open/more:inline">
              Hide {hidden.length} {group.noun}
            </span>
          </summary>
          <ul className="divide-y divide-border/40 border-t border-border/40">
            {hidden.map((change, i) => (
              <ChangeRow key={i} change={change} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/**
 * What a card too large for a list shows of itself: the first group's first
 * few entries (Breaking Changes on a release that has any, which is the part
 * a reader must see before upgrading), a link to the rest of that group, and
 * the way into the release's own page. The full text stays on that page.
 */
function CondensedBody({
  group,
  total,
  slug,
  permalink,
}: {
  group: CategoryGroup | undefined;
  total: number;
  slug: string;
  permalink: string;
}) {
  const more = group ? group.items.length - CONDENSED_PREVIEW_ITEMS : 0;
  return (
    <>
      {group && (
        <section className="mt-6">
          <GroupHeading group={group} />
          <ul className="divide-y divide-border/40">
            {group.items.slice(0, CONDENSED_PREVIEW_ITEMS).map((change, i) => (
              <ChangeRow key={i} change={change} />
            ))}
          </ul>
          {more > 0 && (
            <Link
              href={`${permalink}#${slug}-${group.category}`}
              className="flex min-h-11 items-center gap-2 rounded-sm border-t border-border/40 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronRight
                aria-hidden="true"
                className="h-3.5 w-3.5 shrink-0"
              />
              Show {more} more {group.noun}
            </Link>
          )}
        </section>
      )}
      <div className="mt-5 flex flex-wrap gap-2.5">
        <Button asChild className="max-sm:h-11">
          <Link href={permalink} data-primary-action>
            Read all {total} changes
            <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        </Button>
        <Button asChild variant="outline">
          <a href={`#${slug}`}>
            <Link2 aria-hidden="true" className="h-4 w-4" />
            Permalink
          </a>
        </Button>
      </div>
    </>
  );
}

/**
 * One release card.
 *
 * Deliberately not a client component. `Change.icon` is a lucide component
 * reference, which cannot cross the server/client boundary as data, so the
 * release is rendered to HTML on the server and only the markup reaches the
 * browser. That is what keeps lib/changelog/data.ts (about 550 KB of release
 * records, and growing by a block per change) out of the /changelog client
 * bundle.
 *
 * The entries are grouped under a heading per category with the count on the
 * heading, so the heading says what the whole run is instead of every row
 * carrying its own badge. The per-type counts take two shapes on purpose
 * (owner, 2026-12-08): outlined chips in a list, where they sit under a
 * summary, and the older coloured dot, bold count and label on the release's
 * own page, where each one is a way down the page.
 */
export function ChangelogRelease({
  release,
  isLatest,
  full = false,
}: {
  release: Release;
  isLatest: boolean;
  /**
   * Render every entry. Lists leave this off, and a release too large to sit
   * in a list renders as a summary card that links to its own page, which is
   * where `full` is set.
   */
  full?: boolean;
}) {
  const slug = releaseSlug(release.version);
  const groups = groupByCategory(release.changes);
  const total = release.changes.length;
  const machineDate = releaseIsoDate(release.date);
  const condensed = !full && isOversizeRelease(release);
  const permalink = releaseHref(release.version);
  const showTypes = groups.length > 1 && total >= GROUP_PREVIEW;
  const tag = isLatest ? "Latest" : release.highlights ? "Highlights" : null;

  return (
    <article
      id={slug}
      aria-labelledby={`${slug}-heading`}
      className="scroll-mt-24 min-w-0 rounded-xl border border-border bg-card p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        {full ? (
          <span className="font-mono text-xl font-semibold tracking-tight text-foreground sm:text-[22px]">
            {release.version}
          </span>
        ) : (
          <Link
            href={permalink}
            aria-label={`Open version ${release.version} on its own page`}
            className="-my-1.5 inline-block rounded-sm py-1.5 font-mono text-xl font-semibold tracking-tight text-foreground hover:text-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:text-[22px]"
          >
            {release.version}
          </Link>
        )}
        {tag && (
          <span className="inline-flex items-center rounded-md border border-primary/20 bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
            {tag}
          </span>
        )}
        <time
          className="text-[13.5px] text-muted-foreground"
          dateTime={machineDate}
        >
          {release.date}
        </time>
        <span className="text-xs tabular-nums text-muted-foreground">
          {pluralize(total, "change")}
        </span>
        {full && (
          <a
            href={`#${slug}`}
            aria-label={`Link to version ${release.version}`}
            className="-my-1 ml-auto inline-flex size-8 min-h-8 items-center justify-center self-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Link2 aria-hidden="true" className="h-4 w-4" />
          </a>
        )}
      </div>
      <h2
        id={`${slug}-heading`}
        className="mt-1.5 text-lg sm:text-xl font-semibold tracking-tight text-foreground text-balance"
      >
        <span className="sr-only">
          {APP_NAME} {release.version}:{" "}
        </span>
        {release.title}
      </h2>
      {release.summary && (
        <p
          className={cn(
            "mt-3 max-w-[72ch] text-[14.5px] leading-relaxed text-muted-foreground",
            !full && "line-clamp-5 sm:line-clamp-none",
          )}
        >
          {release.summary}
        </p>
      )}

      {/* The shape of the release. In a list the counts are outlined chips;
          on the release's own page below lg they are the dot form, and from
          lg the rail beside the card takes over. Each one jumps to its
          group. */}
      {showTypes && !full && (
        <nav
          aria-label={`Changes in ${release.version} by type`}
          className="mt-4 flex flex-wrap gap-1.5"
        >
          {groups.map((group) => (
            <a
              key={group.category}
              href={`${condensed ? permalink : ""}#${slug}-${group.category}`}
              className={cn(
                "inline-flex min-h-7 items-center gap-1.5 rounded-md border border-border px-2.5 text-[12.5px] text-muted-foreground transition-colors hover:text-foreground",
                "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                group.category !== "other" && CHIP_BORDER[group.category],
              )}
            >
              {group.label}
              <b className="font-semibold tabular-nums text-foreground">
                {group.items.length}
              </b>
            </a>
          ))}
        </nav>
      )}
      {full && showTypes && (
        <nav
          aria-label={`Changes in ${release.version} by type`}
          className="mt-4 flex flex-wrap gap-x-5 gap-y-1 lg:hidden"
        >
          {groups.map((group) => (
            <a
              key={group.category}
              href={`#${slug}-${group.category}`}
              className="group/link flex min-h-9 items-center gap-1.5 rounded-sm text-[13.5px] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span
                aria-hidden="true"
                className={cn("h-2 w-2 shrink-0 rounded-full", group.accent)}
              />
              <b className="font-semibold tabular-nums text-foreground">
                {group.items.length}
              </b>
              <span className="text-muted-foreground group-hover/link:text-foreground">
                {group.label}
              </span>
            </a>
          ))}
        </nav>
      )}
      {full && (
        <p className="mt-4 text-xs text-muted-foreground">
          {pluralize(total, "change")} in {pluralize(groups.length, "group")}.
          Breaking changes first, then security, then the rest by type.
        </p>
      )}

      {condensed ? (
        <CondensedBody
          group={groups[0]}
          total={total}
          slug={slug}
          permalink={permalink}
        />
      ) : (
        <div className="mt-6 flex flex-col gap-7">
          {groups.map((group) => (
            <CategorySection key={group.category} group={group} slug={slug} />
          ))}
        </div>
      )}
    </article>
  );
}
