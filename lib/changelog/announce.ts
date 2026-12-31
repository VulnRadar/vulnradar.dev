import pool from "@/lib/database/db";
import { APP_NAME, APP_VERSION, ROUTES } from "@/lib/config/constants";
import { getSetting } from "@/lib/config/runtime-config";
import { serverAppUrl } from "@/lib/config/server-app-url";
import { logError } from "@/lib/logging/log";
import { safeFetch, validateScanTarget } from "@/lib/scanner/safe-fetch";
import { compareSemver } from "@/lib/updater/semver";
import type { ChangeCategory, Release } from "@/lib/changelog/data";

const DELIVERY_TIMEOUT_MS = 10_000;

/** Discord refuses the whole message past any of these. */
const EMBED_TITLE_MAX = 256;
const EMBED_DESCRIPTION_MAX = 4096;
const MESSAGE_EMBEDS_MAX = 10;
const MESSAGE_CHARS_MAX = 6000;

/** How many versions one update posts. Older ones are counted and linked. */
const RELEASES_MAX = 10;

/**
 * The colours /changelog gives these kinds of change, as Discord wants them.
 * Everything else, the product areas included, is the brand blue.
 */
const BRAND_COLOR = 0x60a5fa;
const CATEGORY_COLOR: Partial<Record<ChangeCategory, number>> = {
  breaking: 0xf97316,
  security: 0xef4444,
  added: 0x22c55e,
  fixed: 0xf59e0b,
};

const cut = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 3)}...`;

/** The colour most of the changes have. On a tie the blue, then the first. */
function releaseColor(release: Release): number {
  const counts = new Map<number, number>();
  for (const { category } of release.changes) {
    const color = (category && CATEGORY_COLOR[category]) ?? BRAND_COLOR;
    counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  let best = BRAND_COLOR;
  for (const [color, count] of counts) {
    if (count > (counts.get(best) ?? 0)) best = color;
  }
  return best;
}

/**
 * One release note as a Discord embed. It links to its own page: Discord may
 * join embeds of one message that share an address.
 */
export function releaseEmbed(release: Release, changelogUrl: string) {
  let description = cut(release.summary ?? "", 1500);
  if (description) description += "\n\n";
  for (const [i, change] of release.changes.entries()) {
    const line = `- ${change.label}\n`;
    const rest = `and ${release.changes.length - i} more`;
    if (
      description.length + line.length + rest.length >
      EMBED_DESCRIPTION_MAX
    ) {
      description += rest;
      break;
    }
    description += line;
  }
  return {
    title: cut(
      `${APP_NAME} ${release.version}: ${release.title}`,
      EMBED_TITLE_MAX,
    ),
    url: `${changelogUrl}/${release.version}`,
    description: description.trimEnd(),
    color: releaseColor(release),
  };
}

/** What DISCORD_CHANGELOG_PING puts in the message, and who it may reach. */
function pingFor(setting: string) {
  if (setting === "everyone" || setting === "here") {
    return { text: `@${setting}`, allowed: { parse: ["everyone"] } };
  }
  return { text: `<@&${setting}>`, allowed: { parse: [], roles: [setting] } };
}

/**
 * The messages for these releases (newest first, as CHANGELOG has them),
 * oldest first so the channel reads in order. Only the first message can
 * mention anyone, and only whoever `ping` names.
 */
export function releaseMessages(
  releases: Release[],
  changelogUrl: string,
  ping = "",
) {
  const shown = releases.slice(0, RELEASES_MAX).reverse();
  const older = releases.length - shown.length;

  const groups: ReturnType<typeof releaseEmbed>[][] = [];
  let chars = 0;
  for (const release of shown) {
    const embed = releaseEmbed(release, changelogUrl);
    const size = embed.title.length + embed.description.length;
    const group = groups.at(-1);
    if (
      group &&
      group.length < MESSAGE_EMBEDS_MAX &&
      chars + size <= MESSAGE_CHARS_MAX
    ) {
      group.push(embed);
      chars += size;
    } else {
      groups.push([embed]);
      chars = size;
    }
  }

  const mention = ping ? pingFor(ping) : null;
  return groups.map((embeds, i) => {
    const content =
      i === 0
        ? [
            mention?.text,
            older > 0 &&
              `This update also brings ${older} older ${older === 1 ? "version" : "versions"}: <${changelogUrl}>`,
          ]
            .filter(Boolean)
            .join(" ")
        : "";
    return {
      ...(content && { content }),
      embeds,
      allowed_mentions: (i === 0 && mention?.allowed) || { parse: [] },
    };
  });
}

/**
 * Posts the release notes an update brought to DISCORD_CHANGELOG_WEBHOOK_URL:
 * this version's, and those of every version it skipped. `previousVersion` is
 * what the last boot ran.
 *
 * The version is claimed in vulnradar_schema_meta before anything is sent, so
 * several processes, a restart, or going back and forward again post it once.
 * The claim also gives the version announced before, so going back and then
 * past it does not post the ones in between a second time.
 * Never throws: an update must not fail over a chat message.
 *
 * shortcut: one attempt, so a note Discord refused or missed is not sent
 * later. Post it by hand, or add a retry if that happens often.
 */
export async function announceRelease(previousVersion: string): Promise<void> {
  try {
    if (compareSemver(APP_VERSION, previousVersion) <= 0) return;
    const [webhook, ping] = await Promise.all([
      getSetting("DISCORD_CHANGELOG_WEBHOOK_URL"),
      getSetting("DISCORD_CHANGELOG_PING"),
    ]);
    if (!webhook) return;
    const { CHANGELOG } = await import("@/lib/changelog/data");
    if (!CHANGELOG.some((r) => r.version === APP_VERSION)) return;

    const claimed = await pool.query<{ before: string | null }>(
      `UPDATE vulnradar_schema_meta m SET announced_version = $1
         FROM (SELECT id, announced_version AS before
                 FROM vulnradar_schema_meta WHERE id = 1 FOR UPDATE) old
        WHERE m.id = old.id AND old.before IS DISTINCT FROM $1
        RETURNING old.before`,
      [APP_VERSION],
    );
    if (claimed.rows.length === 0) return;
    const { before } = claimed.rows[0];
    const since =
      before && compareSemver(before, previousVersion) > 0
        ? before
        : previousVersion;
    const releases = CHANGELOG.filter(
      (r) =>
        r.version === APP_VERSION ||
        (compareSemver(r.version, since) > 0 &&
          compareSemver(r.version, APP_VERSION) < 0),
    );

    const safety = await validateScanTarget(webhook);
    if (!safety.safe) throw new Error(`blocked: ${safety.reason}`);
    const url = `${await serverAppUrl()}${ROUTES.CHANGELOG}`;
    // One after the other: Discord shows them in the order they arrive.
    for (const message of releaseMessages(releases, url, ping)) {
      const res = await safeFetch(webhook, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": `${APP_NAME}-Changelog/1.0`,
        },
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    }
  } catch (err) {
    logError("changelog", "could not post the release notes to Discord", err);
  }
}
