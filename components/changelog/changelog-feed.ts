import type { Release } from "@/lib/changelog/data";
import { releaseIsoDate } from "@/components/changelog/release-meta";

/** How many of the newest dated releases the feed carries. */
export const FEED_ENTRY_LIMIT = 20;

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * An Atom 1.0 feed of the newest releases. Atom requires an author on the
 * feed when its entries carry none, so the product is named once at the top.
 *
 * A release whose date does not parse ("Unreleased", the block still being
 * written) is left out: an entry needs an `updated` timestamp, and announcing
 * a version that has not shipped would be wrong in a feed reader.
 */
export function buildChangelogFeed(
  releases: readonly Release[],
  appUrl: string,
  appName: string,
): string {
  const dated = releases
    .flatMap((release) => {
      const date = releaseIsoDate(release.date);
      return date ? [{ release, date }] : [];
    })
    .slice(0, FEED_ENTRY_LIMIT);

  const feedUpdated = `${dated[0]?.date ?? "1970-01-01"}T00:00:00Z`;

  const entries = dated.map(({ release, date }) => {
    const url = `${appUrl}/changelog/${release.version}`;
    const count = release.changes.length;
    const summary =
      release.summary ?? `${count} ${count === 1 ? "change" : "changes"}.`;
    return `  <entry>
    <title>${escapeXml(`${appName} ${release.version}: ${release.title}`)}</title>
    <id>${escapeXml(url)}</id>
    <link rel="alternate" type="text/html" href="${escapeXml(url)}"/>
    <updated>${date}T00:00:00Z</updated>
    <summary>${escapeXml(summary)}</summary>
  </entry>`;
  });

  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${escapeXml(`${appName} changelog`)}</title>
  <id>${escapeXml(`${appUrl}/changelog`)}</id>
  <link rel="self" type="application/atom+xml" href="${escapeXml(`${appUrl}/changelog/feed.xml`)}"/>
  <link rel="alternate" type="text/html" href="${escapeXml(`${appUrl}/changelog`)}"/>
  <updated>${feedUpdated}</updated>
  <author><name>${escapeXml(appName)}</name></author>
${entries.join("\n")}
</feed>
`;
}
