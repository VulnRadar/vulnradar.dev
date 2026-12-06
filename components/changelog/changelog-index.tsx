import { CHANGELOG } from "@/lib/changelog/data";
import { ChangelogList } from "@/components/changelog/changelog-list";
import { CHANGELOG_PAGE_COUNT } from "@/components/changelog/pagination";

/** The body of page 1 of the changelog and of every numbered page after it. */
export function ChangelogIndex({ page }: { page: number }) {
  const latest = CHANGELOG[0];

  return (
    <>
      {/* Changelog is a reading page, not a dashboard -- a centered column
          reads better than stretching cards across the full nav-matching
          shell width. */}
      <div className="mx-auto max-w-3xl">
        <header className="mb-10">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-5 text-balance text-foreground">
            {page === 1
              ? "Changelog"
              : `Changelog, page ${page} of ${CHANGELOG_PAGE_COUNT}`}
          </h1>
          <p className="max-w-[68ch] text-muted-foreground leading-relaxed">
            Every release in order, including the security fixes, not just the
            features. Each release is grouped by what kind of change it is, so
            you can read only the part you came for.{" "}
            <a
              href="/changelog/feed.xml"
              className="rounded-sm text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              Atom feed
            </a>
            .
          </p>

          {/* Which version is current and when it shipped, without scrolling
              into the first card to find out. */}
          {page === 1 && latest && (
            <dl className="mt-6 flex flex-wrap gap-x-8 gap-y-4 border-t border-border/50 pt-4">
              <div className="flex flex-col-reverse gap-0.5">
                <dt className="text-xs text-muted-foreground">Current</dt>
                <dd className="font-mono text-lg font-semibold leading-none text-foreground">
                  v{latest.version}
                </dd>
              </div>
              <div className="flex flex-col-reverse gap-0.5">
                <dt className="text-xs text-muted-foreground">Released</dt>
                <dd className="text-lg font-semibold leading-none text-foreground">
                  {latest.date}
                </dd>
              </div>
              <div className="flex flex-col-reverse gap-0.5">
                <dt className="text-xs text-muted-foreground">
                  Releases published
                </dt>
                <dd className="text-lg font-semibold leading-none tabular-nums text-foreground">
                  {CHANGELOG.length}
                </dd>
              </div>
            </dl>
          )}
        </header>

        <ChangelogList page={page} />
      </div>
    </>
  );
}
