import { afterAll, expect, it } from "vitest";
import pool from "@/lib/database/db";
import { deleteUserAccountData } from "@/lib/auth/account-deletion";
import { findVerifiedDomainForHost } from "@/lib/domains/scope";
import { blockDomain } from "@/lib/domains/owner-control";
import { createTeam, createUser, describeIntegration, unique } from "./_db";

/**
 * Who keeps a verified domain's grant when the thing that carried it goes:
 * the team it was shared with, the account that verified it, or a role that
 * was never allowed to use it. Each is a join or an ON DELETE rule, and a
 * faked pool answers all of them as scripted.
 */
const domainIds: number[] = [];
const blockedDomains: string[] = [];

async function addMember(teamId: number, userId: number, role: string) {
  await pool.query(
    `INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, $3)`,
    [teamId, userId, role],
  );
}

async function verifiedDomain(userId: number, teamId: number | null) {
  const host = `${unique("zone")}.example.test`;
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO domains (user_id, team_id, domain, status, verification_token, verified_at)
     VALUES ($1, $2, $3, 'verified', $4, NOW())
     RETURNING id`,
    [userId, teamId, host, unique("tok").slice(-60)],
  );
  domainIds.push(rows[0].id);
  return { id: rows[0].id, host };
}

describeIntegration("a verified domain's grant", () => {
  afterAll(async () => {
    // domain-reverify-rotation counts rows, so leave none behind.
    await pool.query(`DELETE FROM domains WHERE id = ANY($1::int[])`, [
      domainIds,
    ]);
    await pool.query(
      `DELETE FROM access_rules
        WHERE rule_type = 'blacklist' AND value_type = 'url' AND value = ANY($1::text[])`,
      [blockedDomains],
    );
  });

  it("outlives the team it was shared with, un-shared, and the former teammate loses it", async () => {
    const owner = await createUser();
    const u = await createUser();
    const x = await createUser();
    const teamId = await createTeam(owner.id);
    await addMember(teamId, owner.id, "owner");
    await addMember(teamId, u.id, "member");
    await addMember(teamId, x.id, "member");
    const d = await verifiedDomain(u.id, teamId);
    expect((await findVerifiedDomainForHost(d.host, x.id))?.id).toBe(d.id);

    await pool.query(`DELETE FROM teams WHERE id = $1`, [teamId]);

    const { rows } = await pool.query<{ team_id: number | null }>(
      `SELECT team_id FROM domains WHERE id = $1`,
      [d.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].team_id).toBeNull();
    expect(await findVerifiedDomainForHost(d.host, x.id)).toBeNull();
    expect((await findVerifiedDomainForHost(d.host, u.id))?.id).toBe(d.id);
  });

  it("does not reach a teammate whose role cannot manage scans", async () => {
    const owner = await createUser();
    const u = await createUser();
    const viewer = await createUser();
    const teamId = await createTeam(owner.id);
    await addMember(teamId, owner.id, "owner");
    await addMember(teamId, u.id, "member");
    await addMember(teamId, viewer.id, "viewer");
    const d = await verifiedDomain(u.id, teamId);

    expect(await findVerifiedDomainForHost(d.host, viewer.id)).toBeNull();
    expect(
      (await findVerifiedDomainForHost(`app.${d.host}`, owner.id))?.id,
    ).toBe(d.id);
  });

  it("is erased with the account that verified it", async () => {
    const user = await createUser();
    const d1 = await verifiedDomain(user.id, null);
    const d2 = await verifiedDomain(user.id, null);
    const block = `${unique("blk").replace(/[^a-z0-9]/g, "")}.example`;
    blockedDomains.push(block);
    await blockDomain(block, user.id, "we scan it ourselves");

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await deleteUserAccountData(client, user.id);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    const { rows } = await pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM domains WHERE id = ANY($1::int[])`,
      [[d1.id, d2.id]],
    );
    expect(rows[0].n).toBe(0);
  });
});
