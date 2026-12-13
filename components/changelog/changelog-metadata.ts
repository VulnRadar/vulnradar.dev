import type { Metadata } from "next";
import { APP_NAME, APP_URL } from "@/lib/config/constants";
import { clampText, pageMetadata } from "@/lib/seo/metadata";
import type { Release } from "@/lib/changelog/data";
import {
  CHANGELOG_PAGE_COUNT,
  changelogPageHref,
  releaseHref,
} from "@/components/changelog/pagination";
import { releaseIsoDate } from "@/components/changelog/release-meta";

export const CHANGELOG_FEED_PATH = "/changelog/feed.xml";

/** The Atom feed link every changelog page advertises to readers and crawlers. */
function withFeed(metadata: Metadata): Metadata {
  return {
    ...metadata,
    alternates: {
      ...metadata.alternates,
      types: { "application/atom+xml": `${APP_URL}${CHANGELOG_FEED_PATH}` },
    },
  };
}

/** Metadata for page `page` of the history, with the prev and next links. */
export function changelogPageMetadata(page: number): Metadata {
  const base = pageMetadata({
    title:
      page === 1
        ? "Changelog: New Checks and Fixed Detectors"
        : `Changelog, Page ${page}: Older Releases`,
    description:
      page === 1
        ? "Every release, in order: new checks, fixed detectors, security patches, and what changed underneath the scanner."
        : `Older ${APP_NAME} releases, page ${page} of ${CHANGELOG_PAGE_COUNT}: new checks, fixed detectors and security patches.`,
    path: changelogPageHref(page),
    keywords: ["changelog", "release notes", "vulnerability scanner updates"],
  });
  return withFeed({
    ...base,
    pagination: {
      previous: page > 1 ? `${APP_URL}${changelogPageHref(page - 1)}` : null,
      next:
        page < CHANGELOG_PAGE_COUNT
          ? `${APP_URL}${changelogPageHref(page + 1)}`
          : null,
    },
  });
}

/** Metadata for one release's own page. */
export function releaseMetadata(release: Release): Metadata {
  return withFeed(
    pageMetadata({
      title: `${APP_NAME} ${release.version} Release Notes: ${release.title}`,
      // A summary runs to a thousand characters; a search snippet holds 160.
      description:
        release.summary && release.summary.length >= 50
          ? clampText(release.summary)
          : `What changed in ${APP_NAME} ${release.version}: ${release.changes.length} changes, grouped by type.`,
      path: releaseHref(release.version),
      keywords: [
        `${APP_NAME} ${release.version}`,
        "release notes",
        "changelog",
      ],
      type: "article",
      publishedTime: releaseIsoDate(release.date),
    }),
  );
}
