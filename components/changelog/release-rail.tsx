import { useTranslations } from "next-intl";
import { cn } from "@/lib/ui/utils";
import type { Release } from "@/lib/changelog/data";
import { groupByCategory } from "@/components/changelog/changelog-release";
import { releaseSlug } from "@/components/changelog/release-meta";

/**
 * The groups of one release as a sticky list beside its card, from lg up. Each
 * row jumps to its group. Below lg the card carries the same counts itself as
 * the dot row, so nothing is reachable from one and not the other.
 */
export function ReleaseRail({ release }: { release: Release }) {
  const t = useTranslations("changelog");
  const slug = releaseSlug(release.version);
  const groups = groupByCategory(release.changes);
  if (groups.length < 2) return null;

  return (
    <aside aria-label={t("inThisRelease")} className="hidden lg:block">
      <div className="sticky top-24">
        <h2 className="mb-2 px-2.5 text-base font-semibold tracking-tight text-foreground">
          {t("inThisRelease")}
        </h2>
        <ul className="flex flex-col gap-px">
          {groups.map((group) => (
            <li key={group.category}>
              <a
                href={`#${slug}-${group.category}`}
                className="flex min-h-8 items-center gap-2 rounded-md px-2.5 text-[13.5px] text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  aria-hidden="true"
                  className={cn("h-2 w-2 shrink-0 rounded-full", group.accent)}
                />
                <span className="min-w-0 flex-1">
                  {t(`category.${group.category}.label`)}
                </span>
                <b className="font-mono text-[12.5px] font-medium tabular-nums text-foreground">
                  {group.items.length}
                </b>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
