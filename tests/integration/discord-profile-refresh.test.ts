import { it, expect } from "vitest";
import pool from "@/lib/database/db";
import { refreshDiscordProfile } from "@/lib/discord/discord-utils";
import { describeIntegration, createUser } from "./_db";

const cdn = (id: string, hash: string) =>
  `https://cdn.discordapp.com/avatars/${id}/${hash}.png?size=256`;

async function linked(profilePicture: string) {
  const user = await createUser();
  const discordId = String(9_000_000_000 + user.id);
  await pool.query(
    "UPDATE users SET discord_id = $2, discord_avatar_url = $3, avatar_url = $4 WHERE id = $1",
    [
      user.id,
      discordId,
      cdn(discordId, "old"),
      profilePicture.replace("ID", discordId),
    ],
  );
  await pool.query(
    `INSERT INTO discord_connections (user_id, discord_id, discord_username, discord_avatar, access_token, refresh_token, token_expires_at)
     VALUES ($1, $2, 'before', 'old', 'x', 'x', now())`,
    [user.id, discordId],
  );
  const read = async () =>
    (
      await pool.query(
        `SELECT u.avatar_url, u.discord_avatar_url, c.discord_avatar, c.discord_username
           FROM users u JOIN discord_connections c ON c.user_id = u.id WHERE u.id = $1`,
        [user.id],
      )
    ).rows[0];
  return { discordId, read };
}

describeIntegration("a new Discord picture", () => {
  it("replaces the old one everywhere it is stored", async () => {
    const { discordId, read } = await linked(cdn("ID", "old"));
    await refreshDiscordProfile(discordId, "after", "new");
    expect(await read()).toEqual({
      avatar_url: cdn(discordId, "new"),
      discord_avatar_url: cdn(discordId, "new"),
      discord_avatar: "new",
      discord_username: "after",
    });
    // Removed on Discord: no picture beats a broken one.
    await refreshDiscordProfile(discordId, null, null);
    expect(await read()).toEqual({
      avatar_url: null,
      discord_avatar_url: null,
      discord_avatar: null,
      discord_username: "after",
    });
  });

  it("leaves an uploaded profile picture alone", async () => {
    const { discordId, read } = await linked("/api/avatar/1?v=1");
    await refreshDiscordProfile(discordId, "after", "new");
    expect(await read()).toMatchObject({
      avatar_url: "/api/avatar/1?v=1",
      discord_avatar: "new",
    });
  });
});
