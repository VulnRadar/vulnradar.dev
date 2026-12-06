import type { Release } from "@/lib/changelog/data";

/** Anchor id for a release, so a version can be linked directly. */
export function releaseSlug(version: string): string {
  return `v${version.replace(/[^a-zA-Z0-9]+/g, "-")}`;
}

/** "August 29, 2026" as a machine-readable date, or nothing if it will not parse. */
export function releaseIsoDate(date: string): string | undefined {
  const parsed = new Date(`${date} UTC`);
  return Number.isNaN(parsed.getTime())
    ? undefined
    : parsed.toISOString().slice(0, 10);
}

/** Characters of text a release puts on the page when rendered in full. */
export function releaseTextSize(release: Release): number {
  return (
    release.title.length +
    (release.summary?.length ?? 0) +
    release.changes.reduce(
      (total, change) => total + change.label.length + change.desc.length,
      0,
    )
  );
}

/**
 * A release longer than this is shown as a summary card in the lists and
 * pages, with its full text on its own permalink page. One release can be
 * larger than the whole budget of a page (the 4.0.0 block is 250,000
 * characters of text), and Googlebot reads only the first 2 MB of a page's
 * HTML, which the flight payload roughly doubles.
 */
export const INLINE_RELEASE_MAX = 50_000;

/**
 * What a condensed card adds on top of the title and summary: the version
 * chip, the per-type counts and the link to the full release. Generous on
 * purpose, and asserted against the real render in the tests.
 */
export const CONDENSED_CHROME = 1_500;

export function isOversizeRelease(release: Release): boolean {
  return releaseTextSize(release) > INLINE_RELEASE_MAX;
}

/** The text a release contributes to a list page, which is what pages are packed by. */
export function listingTextSize(release: Release): number {
  return isOversizeRelease(release)
    ? release.title.length + (release.summary?.length ?? 0) + CONDENSED_CHROME
    : releaseTextSize(release);
}
