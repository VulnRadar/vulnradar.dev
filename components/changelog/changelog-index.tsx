import Link from "next/link";
import { CHANGELOG } from "@/lib/changelog/data";
import { ChangelogList } from "@/components/changelog/changelog-list";
import {
  CHANGELOG_PAGES,
  CHANGELOG_PAGE_COUNT,
  changelogPageHref,
} from "@/components/changelog/pagination";
import {
  releaseSlug,
  shortReleaseDate,
} from "@/components/changelog/release-meta";

const LINK_CLASS =
  "rounded-sm text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

/** The body of page 1 of the changelog and of every numbered page after it. */
export function ChangelogIndex({ page }: { page: number }) {
  const latest = CHANGELOG[0];
  const onPage = CHANGELOG_PAGES[page - 1] ?? [];

  return (
    <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_232px]">
      <div className="min-w-0">
        <header className="mb-8">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-4 text-balance text-foreground">
            {page === 1
              ? "Changelog"
              : `Changelog, page ${page} of ${CHANGELOG_PAGE_COUNT}`}
          </h1>
          <p className="max-w-[62ch] text-[15.5px] text-muted-foreground leading-relaxed">
            Every release in order, including the security fixes, not just the
            features. Each release is grouped by what kind of change it is, so
            you can read only the part you came for.{" "}
            <a href="/changelog/feed.xml" className={LINK_CLASS}>
              Atom feed
            </a>
            .
          </p>

          {/* Which version is current and when it shipped, without scrolling
              into the first card to find out. Calm inline stats: the number
              in the foreground colour, the label muted, no colour per number. */}
          {page === 1 && latest && (
            <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-b border-border pb-4 text-[13px] sm:flex sm:flex-wrap sm:gap-x-8">
              <div className="flex flex-col-reverse gap-0.5 sm:flex-row-reverse sm:items-baseline sm:justify-end sm:gap-1.5">
                <dt className="text-muted-foreground">Current</dt>
                <dd className="font-mono text-[15px] font-semibold text-foreground">
                  v{latest.version}
                </dd>
              </div>
              <div className="flex flex-col-reverse gap-0.5 sm:flex-row-reverse sm:items-baseline sm:justify-end sm:gap-1.5">
                <dt className="text-muted-foreground">Released</dt>
                <dd className="text-[15px] font-semibold text-foreground">
                  {latest.date}
                </dd>
              </div>
              <div className="flex flex-col-reverse gap-0.5 sm:flex-row-reverse sm:items-baseline sm:justify-end sm:gap-1.5">
                <dt className="text-muted-foreground">Releases published</dt>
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
      <aside aria-label="Releases on this page" className="hidden lg:block">
        <div className="sticky top-24">
          <h2 className="mb-2 px-2.5 text-base font-semibold tracking-tight text-foreground">
            Releases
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
                  <span>{shortReleaseDate(release.date)}</span>
                </a>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-col border-t border-border/70 pt-3 text-[13.5px]">
            <a
              href="/changelog/feed.xml"
              className={`block py-1.5 ${LINK_CLASS}`}
            >
              Atom feed
            </a>
            {page < CHANGELOG_PAGE_COUNT && (
              <Link
                href={changelogPageHref(page + 1)}
                className={`block py-1.5 ${LINK_CLASS}`}
              >
                Page {page + 1} of {CHANGELOG_PAGE_COUNT}, older releases
              </Link>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
