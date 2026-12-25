import { expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { GET } from "@/app/api/internal/admin/content/route";
import { createUser, describeIntegration, unique } from "./_db";

const staff = vi.hoisted(() => ({ userId: 0 }));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getSession: async () => ({ userId: staff.userId }),
}));

const get = async (type: string, search: string) => {
  const params = new URLSearchParams({ type, search, limit: "10" });
  const res = await GET(
    new NextRequest(`http://localhost/api/internal/admin/content?${params}`),
  );
  expect(res.status).toBe(200);
  return res.json();
};

describeIntegration("searching the public hosts and shares", () => {
  it("finds a part of the name on any page, and takes % and _ literally", async () => {
    const admin = await createUser();
    staff.userId = admin.id;
    await pool.query(
      "UPDATE users SET role = 'admin', totp_enabled = true WHERE id = $1",
      [admin.id],
    );
    const tag = unique("hosts").replaceAll("_", "-").toLowerCase();
    const names = Array.from({ length: 12 }, (_, i) => `n${i}.${tag}.test`);
    await pool.query(
      `INSERT INTO host_reputation (host, danger_score, last_scanned_at)
       SELECT h, 1, NOW() - INTERVAL '1 year' FROM unnest($1::text[]) h`,
      [names],
    );

    const all = await get("hosts", tag.toUpperCase());
    expect(all).toMatchObject({ total: 12, totalPages: 2 });
    expect(all.hosts).toHaveLength(10);

    const one = await get("hosts", ` n11.${tag} `);
    expect(one.hosts.map((h: { host: string }) => h.host)).toEqual([
      `n11.${tag}.test`,
    ]);
    expect((await get("hosts", `n_.${tag}`)).total).toBe(0);
    expect((await get("hosts", `n%${tag}`)).total).toBe(0);
  });

  it("finds a share by its URL or its owner, and only shares", async () => {
    const admin = await createUser();
    const owner = await createUser();
    staff.userId = admin.id;
    await pool.query(
      "UPDATE users SET role = 'admin', totp_enabled = true WHERE id = $1",
      [admin.id],
    );
    const { rows } = await pool.query("SELECT email FROM users WHERE id = $1", [
      owner.id,
    ]);
    const tag = unique("shares").toLowerCase();
    await pool.query(
      `INSERT INTO scan_history (user_id, url, share_token)
       VALUES ($1, $2, $3), ($1, $2, NULL)`,
      [owner.id, `https://${tag}.test/`, unique("token")],
    );

    for (const search of [tag, rows[0].email]) {
      const found = await get("shares", search);
      expect(found.total, search).toBe(1);
      expect(found.shares[0]).toMatchObject({
        url: `https://${tag}.test/`,
        user_email: rows[0].email,
      });
    }
  });
});
