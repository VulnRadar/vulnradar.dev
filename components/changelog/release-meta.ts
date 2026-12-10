import type { Release } from "@/lib/changelog/data";

/** Anchor id for a release, so a version can be linked directly. */
export function releaseSlug(version: string): string {
  return `v${version.replace(/[^a-zA-Z0-9]+/g, "-")}`;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/**
 * "February 9, 2026" as "2026-02-09". Read from the month name, day and year,
 * never through new Date(), whose parsing of a free-form string is
 * engine-specific. "Unreleased" and anything else that is not a date gives
 * undefined. The one parser for the sitemap, the release page, the Atom feed
 * and the <time> element, so they cannot disagree.
 */
export function releaseIsoDate(date: string): string | undefined {
  const match = /^([A-Za-z]+) (\d{1,2}), (\d{4})$/.exec(date.trim());
  const month = match ? MONTHS.indexOf(match[1]) + 1 : 0;
  const day = match ? Number(match[2]) : 0;
  if (!match || month === 0 || day < 1 || day > 31) return undefined;
  return `${match[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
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
 * What a condensed card adds on top of the title and summary: the first
 * group's opening entries (CONDENSED_PREVIEW_ITEMS in changelog-release.tsx),
 * the version
 * chip, the per-type counts and the link to the full release. Generous on
 * purpose, and asserted against the real render in the tests.
 */
export const CONDENSED_CHROME = 5_000;

export function isOversizeRelease(release: Release): boolean {
  return releaseTextSize(release) > INLINE_RELEASE_MAX;
}

/** The text a release contributes to a list page, which is what pages are packed by. */
export function listingTextSize(release: Release): number {
  return isOversizeRelease(release)
    ? release.title.length + (release.summary?.length ?? 0) + CONDENSED_CHROME
    : releaseTextSize(release);
}

/** "September 8, 2026" as "Sep 8" for a narrow list; anything else as written. */
export function shortReleaseDate(date: string): string {
  const match = /^([A-Za-z]+) (\d{1,2}), \d{4}$/.exec(date.trim());
  return match ? `${match[1].slice(0, 3)} ${match[2]}` : date;
}
