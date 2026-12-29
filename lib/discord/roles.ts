/**
 * Badges shown as roles in the project's own Discord server.
 *
 * Off until the person turns it on in Profile > Social. A badge gives the
 * role with the same name; the owner creates the roles and this never creates,
 * renames or edits one. The first match is kept by id (badges.discord_role_id),
 * so a role can be renamed; the name counts again only once that role is
 * deleted. A role that carries any power on the server is ignored whatever it
 * is called, so a badge can never hand out moderation rights.
 *
 * Two rules hold everything else up:
 *
 *   - Only a role this app added is ever removed. Its id is written to
 *     discord_connections.synced_role_ids BEFORE Discord is asked to add it,
 *     so a crash in between cannot leave a role nobody will take off. A role
 *     the member already had from elsewhere is not written down and not
 *     touched.
 *   - The database queues the roles of a connection that goes away
 *     (vulnradar_queue_discord_roles in lib/database/schema/01-core.mjs), so
 *     an unlink and an account deletion need no call from here.
 *
 * One pass every five minutes empties that queue and then compares what each
 * person's badges ask for with what was added, in our own database. Discord is
 * called only for the people where the two differ, which is why the code that
 * awards and takes away badges knows nothing about any of this.
 */
import pool from "@/lib/database/db";
import { withAdvisoryLock } from "@/lib/database/advisory-lock";
import { DISCORD_TOKEN_TIMEOUT_MS } from "@/lib/discord/discord-utils";
import { logError } from "@/lib/logging/log";
import { globalSingleton } from "@/lib/runtime/global-singleton";

// Versioned on purpose: the unversioned path still answers as v6, whose role
// permissions leave out the newer moderation bits.
const API = "https://discord.com/api/v10";

export const DISCORD_ROLE_SYNC_INTERVAL_MS = 5 * 60 * 1000;
/** How long the server's role list is reused before Discord is asked again. */
const ROLE_LIST_TTL_MS = 10 * 60 * 1000;
const ROLE_LIST_RETRY_MS = 60 * 1000;
/** What Discord clearly refuses (a 4xx) is tried again this much later. */
const REFUSED_RETRY_MS = 24 * 60 * 60 * 1000;
/** After a bad bot token there is nothing to gain from asking every pass. */
const BAD_TOKEN_PAUSE_MS = 60 * 60 * 1000;

/** badges.name -> role name, where the role is not called what the badge is. */
const ROLE_NAMES: Record<string, string> = { founder: "Founding Member" };

/** Discord permission bits no badge may ever hand out. */
const POWERFUL = [
  1, // kick members
  2, // ban members
  3, // administrator
  4, // manage channels
  5, // manage server
  7, // view audit log
  13, // manage messages
  17, // mention everyone
  22, // mute members
  23, // deafen members
  24, // move members
  27, // manage nicknames
  28, // manage roles
  29, // manage webhooks
  30, // manage expressions
  33, // manage events
  34, // manage threads
  40, // moderate members
].reduce((mask, bit) => mask | (BigInt(1) << BigInt(bit)), BigInt(0));

interface GuildRole {
  id: string;
  name: string;
  permissions: string;
  managed: boolean;
}

/** The server role a badge gives. */
interface BadgeRole {
  roleId: string;
  badge: string;
}

const state = globalSingleton("vulnradar.discord-roles", () => ({
  roles: null as GuildRole[] | null,
  rolesUntil: 0,
  pausedUntil: 0,
  /** People whose last attempt was cut short, so the next pass looks again. */
  unfinished: new Set<number>(),
  /** What was refused, or already there, and when to look at it again. */
  settled: new Map<string, { wanted: string; until: number }>(),
  timer: null as NodeJS.Timeout | null,
}));

/** Discord asked for a pause, or the bot token is not accepted. */
class DiscordPaused extends Error {}

function botConfig(): { token: string; guildId: string } | null {
  const token = process.env.DISCORD_BOT_TOKEN;
  const guildId = process.env.DISCORD_GUILD_ID;
  return token && guildId ? { token, guildId } : null;
}

async function call(method: string, path: string): Promise<Response> {
  const config = botConfig();
  if (!config || Date.now() < state.pausedUntil) throw new DiscordPaused();
  const res = await fetch(`${API}/guilds/${config.guildId}${path}`, {
    method,
    headers: { Authorization: `Bot ${config.token}` },
    signal: AbortSignal.timeout(DISCORD_TOKEN_TIMEOUT_MS),
  });
  if (res.status === 429) {
    const seconds = Number(res.headers.get("retry-after"));
    state.pausedUntil = Date.now() + (seconds > 0 ? seconds : 60) * 1000;
    throw new DiscordPaused();
  }
  if (res.status === 401) {
    state.pausedUntil = Date.now() + BAD_TOKEN_PAUSE_MS;
    logError("discord", "Discord does not accept DISCORD_BOT_TOKEN");
    throw new DiscordPaused();
  }
  return res;
}

const normalized = (name: string) => name.trim().toLowerCase();

function isHarmless(role: GuildRole, guildId: string): boolean {
  // @everyone has the server's own id. A managed role belongs to a bot, an
  // integration or the server boosts, and Discord refuses to hand it out.
  if (role.id === guildId || role.managed) return false;
  try {
    return (BigInt(role.permissions) & POWERFUL) === BigInt(0);
  } catch {
    return false;
  }
}

/** The server's roles, or null when they are not known right now. */
async function guildRoles(): Promise<GuildRole[] | null> {
  if (Date.now() < state.rolesUntil) return state.roles;
  try {
    const res = await call("GET", "/roles");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.roles = (await res.json()) as GuildRole[];
    state.rolesUntil = Date.now() + ROLE_LIST_TTL_MS;
  } catch (err) {
    if (!(err instanceof DiscordPaused)) {
      logError("discord", "could not read the server's roles", err);
    }
    state.rolesUntil = Date.now() + ROLE_LIST_RETRY_MS;
  }
  return state.roles;
}

/** Which badge gives which role, by badge id. Null when Discord is not known. */
async function badgeRoles(): Promise<Map<number, BadgeRole> | null> {
  const config = botConfig();
  const roles = config && (await guildRoles());
  if (!roles) return null;
  const byName = new Map<string, string>();
  for (const role of roles) {
    const name = normalized(role.name);
    if (!byName.has(name) && isHarmless(role, config.guildId)) {
      byName.set(name, role.id);
    }
  }
  const { rows } = await pool.query<{
    id: number;
    name: string;
    display_name: string;
    discord_role_id: string | null;
  }>("SELECT id, name, display_name, discord_role_id FROM badges");
  const map = new Map<number, BadgeRole>();
  for (const badge of rows) {
    const known = roles.find((role) => role.id === badge.discord_role_id);
    if (known && !isHarmless(known, config.guildId)) continue;
    const roleId =
      known?.id ??
      byName.get(normalized(ROLE_NAMES[badge.name] ?? badge.display_name));
    if (!roleId) continue;
    if (!known) {
      await pool.query("UPDATE badges SET discord_role_id = $2 WHERE id = $1", [
        badge.id,
        roleId,
      ]);
    }
    map.set(badge.id, { roleId, badge: badge.display_name });
  }
  return map;
}

export interface DiscordRoleStatus {
  on: boolean;
  /** The person's badges that have a role, by the badge's name. */
  badges: string[];
}

/**
 * What to show somebody about this, or null when there is nothing to offer: no
 * bot, no role named after a badge, or Discord not answering. Never throws.
 */
export async function discordRoleStatus(
  userId: number,
): Promise<DiscordRoleStatus | null> {
  try {
    const roles = await badgeRoles();
    if (!roles?.size) return null;
    const { rows } = await pool.query<{ on: boolean; badge_ids: number[] }>(
      `SELECT EXISTS (SELECT 1 FROM discord_connections
                       WHERE user_id = $1 AND role_sync) AS on,
              ARRAY(SELECT badge_id FROM user_badges
                     WHERE user_id = $1 ORDER BY awarded_at) AS badge_ids`,
      [userId],
    );
    return {
      on: rows[0].on,
      badges: rows[0].badge_ids.flatMap((id) => roles.get(id)?.badge ?? []),
    };
  } catch (err) {
    logError("discord", "could not read the role sync status", err, { userId });
    return null;
  }
}

/** Whether a mail or notice about this badge should offer the Discord role. */
export async function offersDiscordRole(
  userId: number,
  badge: string,
): Promise<boolean> {
  const status = await discordRoleStatus(userId);
  return status !== null && !status.on && status.badges.includes(badge);
}

const MEMBER_SQL = `
  SELECT dc.role_sync, dc.synced_role_ids,
         ARRAY(SELECT badge_id FROM user_badges WHERE user_id = dc.user_id) AS badge_ids
    FROM discord_connections dc
   WHERE dc.user_id = $1 AND dc.discord_id = $2`;

/**
 * A role still queued for removal from an earlier link is one this app added,
 * so a new link that wants it takes it over: otherwise the member would look
 * like they had it from elsewhere, and the queue would then take it away.
 */
const RECLAIM_SQL = `
  WITH mine AS (
    SELECT user_id FROM discord_connections
     WHERE user_id = $1 AND discord_id = $2 AND role_sync FOR UPDATE
  ), taken AS (
    DELETE FROM discord_role_removals r USING mine
     WHERE r.discord_id = $2 AND r.role_id = ANY($3::text[])
    RETURNING r.role_id
  )
  UPDATE discord_connections dc
     SET synced_role_ids = ARRAY(
           SELECT unnest(dc.synced_role_ids) UNION SELECT role_id FROM taken)
    FROM mine
   WHERE dc.user_id = mine.user_id AND EXISTS (SELECT 1 FROM taken)
  RETURNING dc.synced_role_ids`;

/** No row back means the connection is gone or the sync was switched off. */
const REMEMBER_SQL = `
  UPDATE discord_connections
     SET synced_role_ids = array_append(array_remove(synced_role_ids, $3), $3)
   WHERE user_id = $1 AND discord_id = $2 AND role_sync
  RETURNING user_id`;

const FORGET_SQL = `
  UPDATE discord_connections
     SET synced_role_ids = array_remove(synced_role_ids, $3)
   WHERE user_id = $1 AND discord_id = $2`;

/** Discord drops a member's roles when they leave, so none are ours any more. */
const LEFT_SQL = `
  UPDATE discord_connections
     SET guild_joined = false, synced_role_ids = '{}'
   WHERE user_id = $1 AND discord_id = $2`;

/** "later" means the next pass finishes it. */
export type MemberSync = "done" | "left" | "later";

/** Brings one member's roles in line with their badges. */
async function syncMember(
  userId: number,
  discordId: string,
): Promise<MemberSync> {
  state.unfinished.add(userId);
  const outcome = await withAdvisoryLock(
    `discord-roles:${discordId}`,
    async (): Promise<MemberSync> => {
      const { rows } = await pool.query<{
        role_sync: boolean;
        synced_role_ids: string[];
        badge_ids: number[];
      }>(MEMBER_SQL, [userId, discordId]);
      const row = rows[0];
      if (!row) return "done";

      let wanted: string[] = [];
      let ours = row.synced_role_ids;
      if (row.role_sync) {
        const roles = await badgeRoles();
        if (!roles) return "later";
        wanted = [
          ...new Set(row.badge_ids.flatMap((b) => roles.get(b)?.roleId ?? [])),
        ].sort();
        const reclaimed = await pool.query<{ synced_role_ids: string[] }>(
          RECLAIM_SQL,
          [userId, discordId, wanted],
        );
        ours = reclaimed.rows[0]?.synced_role_ids ?? ours;
      }
      if (wanted.length === 0 && ours.length === 0) return "done";
      const leaveForADay = () =>
        state.settled.set(`member:${userId}`, {
          wanted: wanted.join(),
          until: Date.now() + REFUSED_RETRY_MS,
        });

      const member = await call("GET", `/members/${discordId}`);
      if (member.status === 404) {
        await pool.query(LEFT_SQL, [userId, discordId]);
        return "left";
      }
      if (!member.ok) {
        logError("discord", "could not read a server member", undefined, {
          userId,
          status: member.status,
        });
        if (member.status >= 500) return "later";
        leaveForADay();
        return "done";
      }
      const { roles: current } = (await member.json()) as { roles: string[] };

      let failed = false;
      let settle = false;
      const refused = (roleId: string, status: number) => {
        logError(
          "discord",
          "Discord did not change a role. The bot needs Manage Roles, and its own role has to sit above this one",
          undefined,
          { userId, roleId, status },
        );
        if (status < 500) settle = true;
        else failed = true;
      };

      for (const roleId of ours.filter((id) => !wanted.includes(id))) {
        if (current.includes(roleId)) {
          const res = await call(
            "DELETE",
            `/members/${discordId}/roles/${roleId}`,
          );
          if (!res.ok && res.status !== 404) {
            refused(roleId, res.status);
            continue;
          }
        }
        await pool.query(FORGET_SQL, [userId, discordId, roleId]);
      }

      for (const roleId of wanted) {
        if (current.includes(roleId)) {
          if (!ours.includes(roleId)) settle = true;
          continue;
        }
        const kept = await pool.query(REMEMBER_SQL, [
          userId,
          discordId,
          roleId,
        ]);
        if (kept.rows.length === 0) return "later";
        const res = await call("PUT", `/members/${discordId}/roles/${roleId}`);
        if (res.ok) continue;
        refused(roleId, res.status);
        // Only a clear no is certain. After a 5xx the role may be there.
        if (res.status < 500) {
          await pool.query(FORGET_SQL, [userId, discordId, roleId]);
        }
      }

      if (settle) leaveForADay();
      else state.settled.delete(`member:${userId}`);
      return failed ? "later" : "done";
    },
  );
  if (outcome === null || outcome === "later") return "later";
  state.unfinished.delete(userId);
  return outcome;
}

function isSettled(key: string, wanted: string): boolean {
  const entry = state.settled.get(key);
  return entry?.wanted === wanted && Date.now() < entry.until;
}

/**
 * Stores the person's choice and applies it at once. Null when no Discord
 * account is connected. When Discord does not answer, the choice is kept and
 * the next pass applies it.
 */
export async function setDiscordRoleSync(
  userId: number,
  on: boolean,
): Promise<MemberSync | null> {
  const { rows } = await pool.query<{ discord_id: string }>(
    `UPDATE discord_connections SET role_sync = $2
      WHERE user_id = $1 RETURNING discord_id`,
    [userId, on],
  );
  if (!rows[0]) return null;
  try {
    return await syncMember(userId, rows[0].discord_id);
  } catch (err) {
    if (!(err instanceof DiscordPaused)) {
      logError("discord", "could not apply a role choice at once", err, {
        userId,
      });
    }
    return "later";
  }
}

const QUEUE_SQL = `
  SELECT discord_id, role_id, created_at < NOW() - INTERVAL '7 days' AS expired
    FROM discord_role_removals ORDER BY created_at`;

const DEQUEUE_SQL =
  "DELETE FROM discord_role_removals WHERE discord_id = $1 AND role_id = $2";

/** Takes off the roles of connections that are gone. */
async function emptyRemovalQueue(): Promise<void> {
  const { rows } = await pool.query<{
    discord_id: string;
    role_id: string;
    expired: boolean;
  }>(QUEUE_SQL);
  for (const { discord_id: discordId, role_id: roleId, expired } of rows) {
    const key = `removal:${discordId}:${roleId}`;
    if (expired) {
      logError(
        "discord",
        "gave up taking off a Discord role after 7 days; remove it by hand",
        undefined,
        { discordId, roleId },
      );
      state.settled.delete(key);
      await pool.query(DEQUEUE_SQL, [discordId, roleId]);
      continue;
    }
    if (isSettled(key, "")) continue;
    await withAdvisoryLock(`discord-roles:${discordId}`, async () => {
      // The same Discord account is linked again and has the role in its own
      // right, so it is no longer this queue's to remove.
      const again = await pool.query(
        `SELECT 1 FROM discord_connections
          WHERE discord_id = $1 AND $2 = ANY(synced_role_ids)`,
        [discordId, roleId],
      );
      if (again.rows.length === 0) {
        const res = await call(
          "DELETE",
          `/members/${discordId}/roles/${roleId}`,
        );
        if (!res.ok && res.status !== 404) {
          logError("discord", "could not take off a Discord role", undefined, {
            discordId,
            roleId,
            status: res.status,
          });
          if (res.status < 500) {
            state.settled.set(key, {
              wanted: "",
              until: Date.now() + REFUSED_RETRY_MS,
            });
          }
          return;
        }
      }
      state.settled.delete(key);
      await pool.query(DEQUEUE_SQL, [discordId, roleId]);
    });
  }
}

/**
 * Everybody whose badges ask for something other than what was added, plus the
 * ones an earlier attempt left unfinished. $1 and $2 are the badge ids and the
 * role each gives.
 */
const CHANGED_SQL = `
  WITH badge_role AS (
    SELECT * FROM unnest($1::int[], $2::text[]) AS r(badge_id, role_id)
  ), wanted AS (
    SELECT dc.user_id, dc.discord_id, dc.synced_role_ids,
           ARRAY(SELECT DISTINCT br.role_id
                   FROM user_badges ub JOIN badge_role br USING (badge_id)
                  WHERE ub.user_id = dc.user_id AND dc.role_sync) AS role_ids
      FROM discord_connections dc
     WHERE (dc.role_sync AND dc.guild_joined)
        OR cardinality(dc.synced_role_ids) > 0
  )
  SELECT user_id, discord_id, role_ids FROM wanted
   WHERE user_id = ANY($3::int[])
      OR NOT (role_ids @> synced_role_ids AND role_ids <@ synced_role_ids)
   ORDER BY user_id`;

async function syncChangedMembers(): Promise<void> {
  const anybody = await pool.query(
    `SELECT 1 FROM discord_connections
      WHERE role_sync OR cardinality(synced_role_ids) > 0 LIMIT 1`,
  );
  if (anybody.rows.length === 0) return;
  // Not known is not the same as empty: an empty list would take every role off.
  const roles = await badgeRoles();
  if (!roles) return;

  const { rows } = await pool.query<{
    user_id: number;
    discord_id: string;
    role_ids: string[];
  }>(CHANGED_SQL, [
    [...roles.keys()],
    [...roles.values()].map((r) => r.roleId),
    [...state.unfinished],
  ]);
  const found = new Set(rows.map((r) => r.user_id));
  for (const id of state.unfinished) {
    if (!found.has(id)) state.unfinished.delete(id);
  }
  for (const row of rows) {
    if (
      !state.unfinished.has(row.user_id) &&
      isSettled(`member:${row.user_id}`, [...row.role_ids].sort().join())
    ) {
      continue;
    }
    await syncMember(row.user_id, row.discord_id);
  }
}

/** One pass. Another process already running one makes this a no-op. */
export async function runDiscordRolePass(): Promise<void> {
  if (!botConfig()) return;
  await withAdvisoryLock("discord-role-pass", async () => {
    try {
      await emptyRemovalQueue();
      await syncChangedMembers();
    } catch (err) {
      // A pause ends the pass; the next one carries on where it stopped.
      if (!(err instanceof DiscordPaused)) throw err;
    }
  });
}

export function schedulePeriodicDiscordRoles(): void {
  stopPeriodicDiscordRoles();
  state.timer = setInterval(() => {
    runDiscordRolePass().catch((err) =>
      logError("discord", "the role pass failed", err),
    );
  }, DISCORD_ROLE_SYNC_INTERVAL_MS);
  state.timer.unref?.();
}

export function stopPeriodicDiscordRoles(): void {
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
}
