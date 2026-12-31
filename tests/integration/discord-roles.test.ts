/**
 * Badges as Discord roles against the real schema: the trigger that queues the
 * roles of a connection that goes away, and the SQL that finds who changed.
 * Only Discord itself is faked.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import pool from "@/lib/database/db";
import {
  clearSettings,
  createUser,
  describeIntegration,
  setSettings,
  unique,
} from "./_db";

vi.mock("server-only", () => ({}));
const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/scanner/safe-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scanner/safe-fetch")>()),
  validateScanTarget: async () => ({ safe: true }),
  safeFetch: send,
}));

const { deleteUserAccountData } = await import("@/lib/auth/account-deletion");
const { runDiscordRolePass, setDiscordRoleSync, discordRoleStatus } =
  await import("@/lib/discord/roles");
const { announceRelease } = await import("@/lib/changelog/announce");
const { CHANGELOG } = await import("@/lib/changelog/data");

/** What each Discord member has, by discord id. */
const members = new Map<string, Set<string>>();
const calls: string[] = [];
const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
  const path = url.split("/guilds/900")[1];
  calls.push(`${init.method} ${path}`);
  if (path === "/roles") {
    return Response.json([
      { id: "10", name: "Founding Member", permissions: "0", managed: false },
      { id: "20", name: "Premium", permissions: "0", managed: false },
    ]);
  }
  const [, , discordId, , roleId] = path.split("/");
  const has = members.get(discordId);
  if (!has) return new Response(null, { status: 404 });
  if (init.method === "GET") return Response.json({ roles: [...has] });
  if (init.method === "PUT") has.add(roleId);
  else has.delete(roleId);
  return new Response(null, { status: 204 });
});

async function award(userId: number, badge: string) {
  await pool.query(
    `INSERT INTO user_badges (user_id, badge_id)
     SELECT $1, id FROM badges WHERE name = $2`,
    [userId, badge],
  );
}

async function connect(userId: number, discordId: string) {
  await pool.query(
    `INSERT INTO discord_connections (user_id, discord_id, discord_username, access_token, refresh_token, token_expires_at, guild_joined)
     VALUES ($1, $2, 'member', 'x', 'x', NOW(), true)`,
    [userId, discordId],
  );
}

/** A connected member of the server with both badges and the switch on. */
async function syncing() {
  const { id } = await createUser();
  const discordId = unique("discord");
  members.set(discordId, new Set());
  await connect(id, discordId);
  await award(id, "founder");
  await award(id, "premium");
  expect(await setDiscordRoleSync(id, true)).toBe("done");
  return { id, discordId, roles: () => [...members.get(discordId)!].sort() };
}

async function connection(userId: number) {
  const { rows } = await pool.query(
    `SELECT role_sync, guild_joined, synced_role_ids
       FROM discord_connections WHERE user_id = $1`,
    [userId],
  );
  return rows[0];
}

async function queue() {
  const { rows } = await pool.query(
    "SELECT discord_id, role_id FROM discord_role_removals ORDER BY role_id",
  );
  return rows;
}

beforeEach(async () => {
  vi.stubEnv("DISCORD_BOT_TOKEN", "bot-token");
  vi.stubEnv("DISCORD_GUILD_ID", "900");
  vi.stubGlobal("fetch", fetchMock);
  members.clear();
  await pool.query("DELETE FROM discord_connections");
  await pool.query("DELETE FROM discord_role_removals");
  calls.length = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describeIntegration("badges as Discord roles", () => {
  it("is off until it is turned on, then gives the roles and settles", async () => {
    const member = await syncing();
    expect(member.roles()).toEqual(["10", "20"]);
    expect(await discordRoleStatus(member.id)).toEqual({
      on: true,
      badges: expect.arrayContaining(["Premium"]),
    });
    const { rows } = await pool.query(
      "SELECT name, discord_role_id FROM badges WHERE discord_role_id IS NOT NULL ORDER BY name",
    );
    expect(rows).toEqual([
      { name: "founder", discord_role_id: "10" },
      { name: "premium", discord_role_id: "20" },
    ]);
    calls.length = 0;
    await runDiscordRolePass();
    expect(calls).toEqual([]);

    const other = await createUser();
    await connect(other.id, unique("discord"));
    await award(other.id, "premium");
    expect((await connection(other.id)).role_sync).toBe(false);
    await runDiscordRolePass();
    expect(calls).toEqual([]);
  });

  it("takes the Premium role off when the plan ends", async () => {
    const member = await syncing();
    await pool.query(
      `DELETE FROM user_badges WHERE user_id = $1
          AND badge_id = (SELECT id FROM badges WHERE name = 'premium')`,
      [member.id],
    );
    await runDiscordRolePass();
    expect(member.roles()).toEqual(["10"]);
    expect((await connection(member.id)).synced_role_ids).toEqual(["10"]);
  });

  it("takes every role off after an unlink", async () => {
    const member = await syncing();
    await pool.query("DELETE FROM discord_connections WHERE user_id = $1", [
      member.id,
    ]);
    expect(await queue()).toEqual([
      { discord_id: member.discordId, role_id: "10" },
      { discord_id: member.discordId, role_id: "20" },
    ]);
    await runDiscordRolePass();
    expect(member.roles()).toEqual([]);
    expect(await queue()).toEqual([]);
  });

  it("takes every role off after the account is deleted, whichever way", async () => {
    const purged = await syncing();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await deleteUserAccountData(client, purged.id);
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    const cascaded = await syncing();
    await pool.query("DELETE FROM users WHERE id = $1", [cascaded.id]);
    expect(await queue()).toHaveLength(4);
    await runDiscordRolePass();
    expect(purged.roles()).toEqual([]);
    expect(cascaded.roles()).toEqual([]);
  });

  it("moving to another Discord account cleans the old one and asks again", async () => {
    const member = await syncing();
    const next = unique("discord");
    members.set(next, new Set());
    await pool.query(
      "UPDATE discord_connections SET discord_id = $2 WHERE user_id = $1",
      [member.id, next],
    );
    expect(await connection(member.id)).toMatchObject({
      role_sync: false,
      synced_role_ids: [],
    });
    await runDiscordRolePass();
    expect(member.roles()).toEqual([]);
    expect([...members.get(next)!]).toEqual([]);

    // The same id written again is not a move.
    expect(await setDiscordRoleSync(member.id, true)).toBe("done");
    await pool.query(
      "UPDATE discord_connections SET discord_id = discord_id WHERE user_id = $1",
      [member.id],
    );
    expect(await queue()).toEqual([]);
    expect((await connection(member.id)).role_sync).toBe(true);
  });

  it("does not let an old queue entry take a role that was given again", async () => {
    const member = await syncing();
    await pool.query("DELETE FROM discord_connections WHERE user_id = $1", [
      member.id,
    ]);
    await connect(member.id, member.discordId);
    expect(await setDiscordRoleSync(member.id, true)).toBe("done");
    expect(await queue()).toEqual([]);
    await runDiscordRolePass();
    expect(member.roles()).toEqual(["10", "20"]);
    expect((await connection(member.id)).synced_role_ids.sort()).toEqual([
      "10",
      "20",
    ]);
  });

  it("forgets the roles of somebody who left the server", async () => {
    const member = await syncing();
    members.delete(member.discordId);
    await pool.query("DELETE FROM user_badges WHERE user_id = $1", [member.id]);
    await runDiscordRolePass();
    expect(await connection(member.id)).toEqual({
      role_sync: true,
      guild_joined: false,
      synced_role_ids: [],
    });
  });

  it("never blocks a removal when the queue cannot be written", async () => {
    const member = await syncing();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "ALTER TABLE discord_role_removals RENAME TO discord_role_removals_gone",
      );
      const { rowCount } = await client.query(
        "DELETE FROM discord_connections WHERE user_id = $1",
        [member.id],
      );
      expect(rowCount).toBe(1);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});

describeIntegration("the release note posted to Discord", () => {
  it("is claimed once per version, by however many processes start", async () => {
    await pool.query(
      `INSERT INTO vulnradar_schema_meta (id, schema_version, app_version, applied_at)
       VALUES (1, '0.0.0', '0.0.0', NOW()) ON CONFLICT (id) DO NOTHING`,
    );
    await setSettings({
      DISCORD_CHANGELOG_WEBHOOK_URL: "https://discord.com/api/webhooks/1/abc",
    });
    send.mockResolvedValue({ ok: true, status: 204 });
    try {
      const last = CHANGELOG[1].version;
      await Promise.all([announceRelease(last), announceRelease(last)]);
      await announceRelease(last);
      expect(send).toHaveBeenCalledTimes(1);

      // Announced once, gone back, then past it: only what is new is posted.
      send.mockClear();
      await pool.query(
        "UPDATE vulnradar_schema_meta SET announced_version = $1",
        [CHANGELOG[2].version],
      );
      await announceRelease(CHANGELOG[4].version);
      const { embeds } = JSON.parse(send.mock.calls[0][1].body);
      expect(embeds).toHaveLength(2);
    } finally {
      await clearSettings();
      await pool.query(
        "UPDATE vulnradar_schema_meta SET announced_version = NULL",
      );
    }
  });
});
