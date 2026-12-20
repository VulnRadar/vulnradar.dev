import { it, expect, vi } from "vitest";
import pool from "@/lib/database/db";
import { moveStoredAvatarUrls } from "@/lib/database/boot/backfills";
import { describeIntegration, createUser } from "./_db";

/**
 * The boot rewrite of stored avatar addresses from /api/v3/avatar/<id> to
 * /api/avatar/<id>, run against a real PostgreSQL. starts_with, substr and the
 * concatenation are evaluated by the server, so a faked pool would pass a
 * rewrite that cut one character too many or matched another host's URL.
 */

async function avatarOf(id: number): Promise<string | null> {
  const { rows } = await pool.query<{ avatar_url: string | null }>(
    "SELECT avatar_url FROM users WHERE id = $1",
    [id],
  );
  return rows[0].avatar_url;
}

async function withAvatar(url: string | null): Promise<number> {
  const { id } = await createUser();
  await pool.query("UPDATE users SET avatar_url = $1 WHERE id = $2", [url, id]);
  return id;
}

describeIntegration("stored avatar URL move", () => {
  it("moves this app's v3 avatar paths, keeps the cache buster, and leaves every other value alone", async () => {
    const own = await withAvatar("/api/v3/avatar/7?v=1734600000000");
    const bare = await withAvatar("/api/v3/avatar/8");
    const moved = await withAvatar("/api/avatar/9?v=1");
    const discord = await withAvatar(
      "https://cdn.discordapp.com/avatars/1/abc.png",
    );
    const lookalike = await withAvatar(
      "https://evil.example.test/api/v3/avatar/7",
    );
    const empty = await withAvatar(null);

    await moveStoredAvatarUrls(pool);

    expect(await avatarOf(own)).toBe("/api/avatar/7?v=1734600000000");
    expect(await avatarOf(bare)).toBe("/api/avatar/8");
    expect(await avatarOf(moved)).toBe("/api/avatar/9?v=1");
    expect(await avatarOf(discord)).toBe(
      "https://cdn.discordapp.com/avatars/1/abc.png",
    );
    expect(await avatarOf(lookalike)).toBe(
      "https://evil.example.test/api/v3/avatar/7",
    );
    expect(await avatarOf(empty)).toBeNull();
  });

  it("changes nothing on a second boot", async () => {
    const own = await withAvatar("/api/v3/avatar/11?v=2");
    await moveStoredAvatarUrls(pool);
    await moveStoredAvatarUrls(pool);
    expect(await avatarOf(own)).toBe("/api/avatar/11?v=2");

    const { rows } = await pool.query<{ n: number }>(
      "SELECT COUNT(*)::int AS n FROM users WHERE starts_with(avatar_url, '/api/v3/avatar/')",
    );
    expect(rows[0].n).toBe(0);
  });
});

describeIntegration("old address use", () => {
  it("keeps one row per address, moves its time forward, and reads only the last 30 days", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const address = "/api/v3/webhooks/stripe";
    await pool.query("DELETE FROM old_address_use WHERE address = $1", [
      address,
    ]);
    const { noteOldAddress, readOldAddressUse } =
      await import("@/lib/api/old-addresses");
    const rowCount = async () =>
      (
        await pool.query<{ n: number }>(
          "SELECT COUNT(*)::int AS n FROM old_address_use WHERE address = $1",
          [address],
        )
      ).rows[0].n;

    noteOldAddress(address, 0);
    await vi.waitFor(async () => expect(await rowCount()).toBe(1));
    await pool.query(
      "UPDATE old_address_use SET last_used_at = NOW() - INTERVAL '40 days' WHERE address = $1",
      [address],
    );
    expect(
      (await readOldAddressUse()).some((row) => row.from === address),
    ).toBe(false);

    noteOldAddress(address, 60 * 60 * 1000);
    await vi.waitFor(async () =>
      expect(
        (await readOldAddressUse()).find((row) => row.from === address),
      ).toMatchObject({ who: "Stripe", to: "/api/webhooks/stripe" }),
    );
    expect(await rowCount()).toBe(1);
    vi.restoreAllMocks();
  });
});
