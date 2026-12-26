import { useTranslations } from "next-intl";
import { APP_NAME } from "@/lib/config/client-constants";
import { CHANGELOG } from "@/lib/changelog/data";
import { ChangelogRelease } from "@/components/changelog/changelog-release";
import { ChangelogLoadMore } from "@/components/changelog/changelog-load-more";
import { ChangelogPager } from "@/components/changelog/changelog-pager";
import {
  CHANGELOG_PAGES,
  pageStartIndex,
} from "@/components/changelog/pagination";

/**
 * One page of the changelog.
 *
 * This used to be one `"use client"` component that imported CHANGELOG
 * directly, which serialised the entire release history into the route's
 * client chunk: 89 KB gzipped downloaded to render four entries, growing with
 * every release appended under the project's changelog-per-change rule. The
 * data now stays on the server. This component renders the page's releases
 * as HTML and hands the reveal behaviour to a client child that knows only an
 * offset and a total.
 *
 * Every release is reachable without script: the pager under the list links
 * to the neighbouring pages, and the button is the enhancement that appends
 * the next releases in place.
 */
export function ChangelogList({ page }: { page: number }) {
  const t = useTranslations("changelog");
  // An empty CHANGELOG (a fork that has not written one yet) used to fall
  // straight through to "The beginning of VulnRadar" under a blank list,
  // which reads as the page having failed to load rather than as there
  // being nothing to show.
  if (CHANGELOG.length === 0) {
    return (
      <p className="text-sm text-muted-foreground text-center py-12">
        {t("none")}
      </p>
    );
  }

  const releases = CHANGELOG_PAGES[page - 1] ?? [];
  const start = pageStartIndex(page);
  const end = start + releases.length;

  return (
    <>
      <div className="flex flex-col gap-5">
        {releases.map((release, index) => (
          <ChangelogRelease
            key={release.version}
            release={release}
            isLatest={start + index === 0}
          />
        ))}
      </div>

      {CHANGELOG.length > end ? (
        <ChangelogLoadMore initialOffset={end} total={CHANGELOG.length} />
      ) : (
        <p className="text-sm text-muted-foreground text-center mt-12 pt-8 border-t border-border/50">
          {t("beginning", { app: APP_NAME })}
        </p>
      )}

      <ChangelogPager page={page} pageCount={CHANGELOG_PAGES.length} />
    </>
  );
}
