import pool from "@/lib/database/db";
import { FROZEN, V3_ADDRESSES } from "@/lib/api/frozen-paths";
import { currentSchedule, sunsetDay } from "@/lib/api/deprecation";
import { logError } from "@/lib/logging/log";
import { globalSingleton } from "@/lib/runtime/global-singleton";

// The v3 addresses an operator registered somewhere this app cannot reach: a
// Stripe endpoint, a redirect URI in a provider console, the IPv4 echo URL in
// the environment. Each still answers until v3 retires, and a request that
// still arrives at one means the outside registration was never changed. The
// operator is told twice: one warning in the server log per address per hour,
// and a row in the admin Overview while any of them was used in the last
// OLD_ADDRESS_WINDOW_DAYS days (old_address_use).
//
// Keyed by the exact old path, so a caller cannot grow the table: an OAuth
// provider name that is not in this list is never recorded.

export interface OldCaller {
  /** Who is still calling, as the sentence starts. */
  who: string;
  /** What the operator changes, and where. */
  where: string;
  /** The address to change it to. */
  to: string;
}

export const OLD_CALLERS: Readonly<Record<string, OldCaller>> = {
  [V3_ADDRESSES.STRIPE_WEBHOOK]: {
    who: "Stripe",
    where: "the webhook endpoint URL in the Stripe dashboard",
    to: FROZEN.STRIPE_WEBHOOK,
  },
  [V3_ADDRESSES.DISCORD_CALLBACK]: {
    who: "Discord (Profile connections)",
    where: "the redirect URI in the Discord developer portal",
    to: FROZEN.DISCORD_CALLBACK,
  },
  [V3_ADDRESSES.OAUTH_CALLBACK("discord")]: {
    who: "Discord sign-in",
    where: "the redirect URI in the Discord developer portal",
    to: FROZEN.OAUTH_CALLBACK("discord"),
  },
  [V3_ADDRESSES.OAUTH_CALLBACK("github")]: {
    who: "GitHub sign-in",
    where: "the callback URL of the GitHub OAuth app",
    to: FROZEN.OAUTH_CALLBACK("github"),
  },
  [V3_ADDRESSES.STAFF_OIDC_CALLBACK]: {
    who: "Staff single sign-on",
    where: "the redirect URI registered with your identity provider",
    to: FROZEN.STAFF_OIDC_CALLBACK,
  },
  [V3_ADDRESSES.WHOAMI_IP]: {
    who: "The IPv4 echo",
    where: "NEXT_PUBLIC_IPV4_ECHO_URL (and the proxy on the IPv4-only host)",
    to: FROZEN.WHOAMI_IP,
  },
};

export const OLD_ADDRESS_WINDOW_DAYS = 30;

/** One warning and one database write per address per process, per hour. */
const NOTE_EVERY_MS = 60 * 60 * 1000;
const lastNoted = globalSingleton(
  "vulnradar.api.old-addresses.last-noted",
  () => new Map<string, number>(),
);

/** "before 2027-06-01", or a pointer at the schedule while the date is unset. */
function deadline(): string {
  const { sunset } = currentSchedule();
  return sunset
    ? `before ${sunsetDay(sunset)}, when API v3 retires`
    : "before API v3 retires (see /docs/api/versioning)";
}

export function oldAddressWarning(path: string): string | null {
  if (!Object.hasOwn(OLD_CALLERS, path)) return null;
  const caller = OLD_CALLERS[path];
  return `${caller.who} is still calling ${path}: change ${caller.where} to ${caller.to} ${deadline()}.`;
}

/**
 * Called with the path a request came in at, by the handlers an outside
 * system registered, once the request has proved it came from there (a valid
 * signature or sign-in state). Any path off the list is ignored. Never throws
 * and never delays the answer: the write is not awaited.
 */
export function noteOldAddress(path: string, now = Date.now()): void {
  const warning = oldAddressWarning(path);
  if (!warning) return;
  const last = lastNoted.get(path);
  if (last !== undefined && now - last < NOTE_EVERY_MS) return;
  lastNoted.set(path, now);
  console.warn(`[old-address] ${warning}`);
  void pool
    .query(
      `INSERT INTO old_address_use (address, last_used_at)
       VALUES ($1, NOW())
       ON CONFLICT (address) DO UPDATE SET last_used_at = NOW()`,
      [path],
    )
    .catch((error) =>
      logError("old-address", "Could not record an old address", error),
    );
}

export interface OldAddressUse extends OldCaller {
  from: string;
  lastUsedAt: string;
}

/** The old addresses used in the window, most recent first, for the admin Overview. */
export async function readOldAddressUse(): Promise<OldAddressUse[]> {
  const { rows } = await pool.query<{ address: string; last_used_at: Date }>(
    `SELECT address, last_used_at FROM old_address_use
     WHERE last_used_at > NOW() - make_interval(days => $1)
     ORDER BY last_used_at DESC`,
    [OLD_ADDRESS_WINDOW_DAYS],
  );
  return rows.flatMap((row) => {
    const caller = Object.hasOwn(OLD_CALLERS, row.address)
      ? OLD_CALLERS[row.address]
      : undefined;
    return caller
      ? [
          {
            ...caller,
            from: row.address,
            lastUsedAt: new Date(row.last_used_at).toISOString(),
          },
        ]
      : [];
  });
}

/**
 * The callback path a sign-in came back to: the v3 one for a flow that was
 * started before 4.0 sent its users there, otherwise the current one. The
 * token exchange has to repeat the redirect URI the flow began with, so a
 * sign-in in flight across the upgrade still completes.
 */
export function callbackPathFor(
  request: Request,
  current: string,
  old: string,
): string {
  if (new URL(request.url).pathname !== old) return current;
  noteOldAddress(old);
  return old;
}
