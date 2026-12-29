import pool from "@/lib/database/db";
import { APP_NAME, APP_VERSION, ROUTES } from "@/lib/config/constants";
import { getSetting } from "@/lib/config/runtime-config";
import { serverAppUrl } from "@/lib/config/server-app-url";
import { logError } from "@/lib/logging/log";
import { safeFetch, validateScanTarget } from "@/lib/scanner/safe-fetch";
import { compareSemver } from "@/lib/updater/semver";
import type { Release } from "@/lib/changelog/data";

const DELIVERY_TIMEOUT_MS = 10_000;

/** Discord refuses the whole message past either of these. */
const EMBED_TITLE_MAX = 256;
const EMBED_DESCRIPTION_MAX = 4096;

const cut = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 3)}...`;

/** One release note as a Discord message that cannot mention anyone. */
export function releaseMessage(release: Release, url: string) {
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
    embeds: [
      {
        title: cut(
          `${APP_NAME} ${release.version}: ${release.title}`,
          EMBED_TITLE_MAX,
        ),
        url,
        description: description.trimEnd(),
      },
    ],
    allowed_mentions: { parse: [] },
  };
}

/**
 * Posts this version's release note to DISCORD_CHANGELOG_WEBHOOK_URL when the
 * server has just been updated. `previousVersion` is what the last boot ran.
 *
 * The version is claimed in vulnradar_schema_meta before anything is sent, so
 * several processes, a restart, or going back and forward again post it once.
 * Never throws: an update must not fail over a chat message.
 *
 * shortcut: one attempt, so a note Discord refused or missed is not sent
 * later. Post it by hand, or add a retry if that happens often.
 */
export async function announceRelease(previousVersion: string): Promise<void> {
  try {
    if (compareSemver(APP_VERSION, previousVersion) <= 0) return;
    const webhook = await getSetting("DISCORD_CHANGELOG_WEBHOOK_URL");
    if (!webhook) return;
    const { CHANGELOG } = await import("@/lib/changelog/data");
    const release = CHANGELOG.find((r) => r.version === APP_VERSION);
    if (!release) return;

    const claimed = await pool.query(
      `UPDATE vulnradar_schema_meta SET announced_version = $1
        WHERE id = 1 AND announced_version IS DISTINCT FROM $1
        RETURNING id`,
      [APP_VERSION],
    );
    if (claimed.rows.length === 0) return;

    const safety = await validateScanTarget(webhook);
    if (!safety.safe) throw new Error(`blocked: ${safety.reason}`);
    const url = `${await serverAppUrl()}${ROUTES.CHANGELOG}`;
    const res = await safeFetch(webhook, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": `${APP_NAME}-Changelog/1.0`,
      },
      body: JSON.stringify(releaseMessage(release, url)),
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (err) {
    logError("changelog", "could not post the release note to Discord", err);
  }
}
