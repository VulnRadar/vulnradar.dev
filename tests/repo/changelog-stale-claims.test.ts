import { describe, it, expect } from "vitest";
import { CHANGELOG } from "@/lib/changelog/data";

/**
 * The 4.0.0 notes are appended to as waves land, so an entry written in one
 * wave can be made untrue by a later one. These phrases were each true when
 * written and false by the end of wave 3; an entry that repeats one has to be
 * rewritten to the end state rather than left beside the entry that
 * contradicts it.
 */
const STALE_PHRASES: [RegExp, string][] = [
  [
    /Only the bot challenge result changes a scan so far/,
    "refused pages (401, 403, 407, 429, 451, 5xx, redirects) are no longer graded",
  ],
  [
    /take effect once those endpoints start using them/,
    "the reputation and auth/me routes enforce their limits",
  ],
  [
    /still covers every request/,
    "the AI verification probe sends VulnRadar-AI/1.0, not VulnRadar/1.0",
  ],
  [
    /Unread and Earlier groups|Mark all read, a link to your notification preferences and Load more/,
    "GET /notifications returns unread rows only (at most a page of 20), so Earlier holds only what was read on this visit and Load more never appears for inbox rows",
  ],
  [
    /ready for the badge builder/,
    "the badge builder shipped in the same release",
  ],
  [
    /The small card that offered a page tour/,
    "the per-page tour card was added and removed inside the same unreleased 4.0.0, so Page Tours says no card appears and nothing released had one to remove",
  ],
  [
    /a calm inline line/,
    "history shows a bar line, shares and assets a summary bar and repos cards",
  ],
  [
    /Firebase Storage buckets that list their files\. Nine new checks/,
    "that entry describes the six listing and Firebase checks; the three deleted-bucket checks have their own entry",
  ],
  [
    /A new check reports a script, stylesheet or frame/,
    "there are three deleted-bucket checks, for Amazon S3, Google Cloud and S3-compatible storage",
  ],
  [
    /200 on a deep scan/,
    "the deep pack probe budget is 150 (owner decision C6), and a scan at the limit leaves out the least severe",
  ],
  [
    /backups until they are pruned, which is up to 90 days/,
    "the 14 and 90 day windows are server defaults and an off-site copy follows its own storage retention, newest copy kept (0f16a38d)",
  ],
  [
    /January 1(?!\d)|December 28/,
    "4.0.0 shipped on December 23, 2026; no other release day is right",
  ],
];

describe("the 4.0.0 changelog", () => {
  const release = CHANGELOG.find((r) => r.version === "4.0.0");

  it("finds the release", () => {
    expect(release).toBeDefined();
  });

  it.each(STALE_PHRASES)("does not say %s", (phrase, why) => {
    const hits = release!.changes
      .filter((c) => phrase.test(c.desc))
      .map((c) => c.label);
    expect(hits, `now untrue because ${why}`).toEqual([]);
  });
});
