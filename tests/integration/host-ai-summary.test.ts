import { it, expect, vi, afterAll } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { describeIntegration, createUser, unique } from "./_db";

// The route's per-IP limiter reads the caller's address from next/headers,
// which only exists inside a request.
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "203.0.113.52",
}));

const { GET } = await import("@/app/api/internal/host/[hostname]/route");

/**
 * Whose AI summary the public host report shows, judged by Postgres
 * (gap-ai-trust-boundary-4).
 *
 * Anyone can scan a host publicly, and the summary is a model's reading of a
 * prompt carrying the URL the scanning account submitted, so the last account
 * to scan a host could put words on its public page. The page now shows a
 * summary only when the source scan's owner verified a domain covering the
 * host. The unit tier fakes the EXISTS answer; this runs it, with its
 * reference to the outer scan_history row.
 */
describeIntegration("GET /api/v3/host/[hostname]: the AI summary", () => {
  const createdUsers: number[] = [];
  const createdHosts: string[] = [];

  // Cascades to the scans and verified domains, which the domain re-verify
  // suite would otherwise find in its due batch.
  afterAll(async () => {
    await pool.query("DELETE FROM host_reputation WHERE host = ANY($1)", [
      createdHosts,
    ]);
    if (createdUsers.length) {
      await pool.query("DELETE FROM users WHERE id = ANY($1::int[])", [
        createdUsers,
      ]);
    }
  });

  async function seed(opts: {
    verified: "none" | "host" | "parent" | "pending" | "someone-else";
  }): Promise<string> {
    const label = unique("sum").replace(/[^a-z0-9]/g, "");
    const parent = `${label}.example.test`;
    const host = `app.${parent}`;
    createdHosts.push(host);
    const owner = await createUser();
    createdUsers.push(owner.id);
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO scan_history
         (user_id, url, status, started_at, scanned_at, scan_type, summary,
          findings, findings_count, duration, is_public, result_meta)
       VALUES ($1, $2, 'completed', NOW(), NOW(), 'web', '{}'::jsonb,
               '[{"id":"m","severity":"medium","title":"Weak CSP"}]'::jsonb,
               1, 1, true, $3::jsonb)
       RETURNING id`,
      [
        owner.id,
        `https://${host}/`,
        JSON.stringify({ aiSummary: "This site is safe." }),
      ],
    );
    await pool.query(
      `INSERT INTO host_reputation (host, danger_score, source_scan_id)
       VALUES ($1, 3, $2)`,
      [host, rows[0].id],
    );
    if (opts.verified !== "none") {
      const domainOwner =
        opts.verified === "someone-else" ? (await createUser()).id : owner.id;
      createdUsers.push(domainOwner);
      await pool.query(
        `INSERT INTO domains (user_id, domain, status, verification_token)
         VALUES ($1, $2, $3, $4)`,
        [
          domainOwner,
          opts.verified === "host" ? host : parent,
          opts.verified === "pending" ? "pending" : "verified",
          unique("tok").slice(-60),
        ],
      );
    }
    return host;
  }

  async function summaryFor(host: string): Promise<unknown> {
    const res = await GET(
      new NextRequest(`http://localhost/api/v3/host/${host}`),
      { params: Promise.resolve({ hostname: host }) },
    );
    expect(res.status).toBe(200);
    return (await res.json()).aiSummary;
  }

  it("shows the summary of an owner who verified the host", async () => {
    expect(await summaryFor(await seed({ verified: "host" }))).toBe(
      "This site is safe.",
    );
  });

  it("shows the summary of an owner who verified a parent domain", async () => {
    expect(await summaryFor(await seed({ verified: "parent" }))).toBe(
      "This site is safe.",
    );
  });

  it.each(["none", "pending", "someone-else"] as const)(
    "leaves it out when the owner's verification is %s",
    async (verified) => {
      expect(await summaryFor(await seed({ verified }))).toBeUndefined();
    },
  );
});
