import Link from "next/link";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";

import { CHANGELOG } from "@/lib/changelog/data";
import { ChangelogList } from "@/components/changelog/changelog-list";
import {
  CHANGELOG_PAGES,
  CHANGELOG_PAGE_COUNT,
  changelogPageHref,
} from "@/components/changelog/pagination";
import {
  releaseIsoDate,
  releaseSlug,
} from "@/components/changelog/release-meta";

const LINK_CLASS =
  "rounded-sm text-primary underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

/** The body of page 1 of the changelog and of every numbered page after it. */
export function ChangelogIndex({ page }: { page: number }) {
  const t = useTranslations("changelog");
  const fmt = useFormatters({ timeZone: "UTC" });
  const unreleased = (date: string) =>
    date === "Unreleased" ? t("unreleased") : date;
  const latest = CHANGELOG[0];
  const onPage = CHANGELOG_PAGES[page - 1] ?? [];

  return (
    <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_232px]">
      <div className="min-w-0">
        <header className="mb-8">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-4 text-balance text-foreground">
            {page === 1
              ? t("title")
              : t("pageTitle", { page, total: CHANGELOG_PAGE_COUNT })}
          </h1>
          <p className="max-w-[62ch] text-[15.5px] text-muted-foreground leading-relaxed">
            {t.rich("intro", {
              feed: (chunks) => (
                <a href="/changelog/feed.xml" className={LINK_CLASS}>
                  {chunks}
                </a>
              ),
            })}
          </p>

          {/* Which version is current and when it shipped, without scrolling
              into the first card to find out. Calm inline stats: the number
              in the foreground colour, the label muted, no colour per number. */}
          {page === 1 && latest && (
            <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-b border-border pb-4 text-[13px] sm:flex sm:flex-wrap sm:gap-x-8">
              <div className="flex flex-col-reverse gap-0.5 sm:flex-row-reverse sm:items-baseline sm:justify-end sm:gap-1.5">
                <dt className="text-muted-foreground">{t("current")}</dt>
                <dd className="font-mono text-[15px] font-semibold text-foreground">
                  v{latest.version}
                </dd>
              </div>
              <div className="flex flex-col-reverse gap-0.5 sm:flex-row-reverse sm:items-baseline sm:justify-end sm:gap-1.5">
                <dt className="text-muted-foreground">{t("released")}</dt>
                <dd className="text-[15px] font-semibold text-foreground">
                  {fmt.longDate(releaseIsoDate(latest.date)) ??
                    unreleased(latest.date)}
                </dd>
              </div>
              <div className="flex flex-col-reverse gap-0.5 sm:flex-row-reverse sm:items-baseline sm:justify-end sm:gap-1.5">
                <dt className="text-muted-foreground">{t("published")}</dt>
                <dd className="text-[15px] font-semibold tabular-nums text-foreground">
                  {CHANGELOG.length}
                </dd>
              </div>
            </dl>
          )}
        </header>

        <ChangelogList page={page} />
      </div>

      {/* The releases on this page, as a way to jump to one without scrolling
          past the others. From lg only: on a phone the cards are short enough
          to scroll. */}
      <aside aria-label={t("releasesOnPage")} className="hidden lg:block">
        <div className="sticky top-24">
          <h2 className="mb-2 px-2.5 text-base font-semibold tracking-tight text-foreground">
            {t("releases")}
          </h2>
          <ul className="flex flex-col gap-px">
            {onPage.map((release) => (
              <li key={release.version}>
                <a
                  href={`#${releaseSlug(release.version)}`}
                  className="flex min-h-9 items-center justify-between gap-2 rounded-md px-2.5 text-[13.5px] text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <b className="font-mono font-medium text-foreground">
                    {release.version}
                  </b>
                  <span>
                    {fmt.monthDay(releaseIsoDate(release.date)) ??
                      unreleased(release.date)}
                  </span>
                </a>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-col border-t border-border/70 pt-3 text-[13.5px]">
            <a
              href="/changelog/feed.xml"
              className={`block py-1.5 ${LINK_CLASS}`}
            >
              {t("feed")}
            </a>
            {page < CHANGELOG_PAGE_COUNT && (
              <Link
                href={changelogPageHref(page + 1)}
                className={`block py-1.5 ${LINK_CLASS}`}
              >
                {t("olderPage", {
                  page: page + 1,
                  total: CHANGELOG_PAGE_COUNT,
                })}
              </Link>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
