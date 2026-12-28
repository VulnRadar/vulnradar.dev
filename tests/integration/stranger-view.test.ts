import { randomBytes } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { describeIntegration, createUser, unique } from "./_db";

vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "203.0.113.61",
}));

const { GET: hostGET } =
  await import("@/app/api/internal/host/[hostname]/route");
const { GET: publicScansGET } =
  await import("@/app/api/internal/public-scans/route");
const { getExactUrlReputation } = await import("@/lib/scanner/host-reputation");
const { getHostSummary } = await import("@/app/host/[hostname]/host-summary");
const { getShareSummary } = await import("@/app/shared/[token]/share-summary");
const { loadSharedScan } = await import("@/lib/shared/load-shared-scan");
const { scanScreenshot } = await import("@/lib/history/scan-screenshot");

/**
 * Who counts as a stranger, judged by Postgres on every public surface: a scan
 * of a site its owner never verified shows the grade and the header, TLS and
 * DNS results, and nothing it holds back leaks through a count, a tag or a
 * preview card. The unit tier covers which findings those are.
 */
const LEAK = "exposed-env-file";
const FINDINGS = [
  {
    id: `${LEAK}--1`,
    title: "Exposed .env file",
    severity: "critical",
    category: "information-disclosure",
    evidence: "DB_PASSWORD=leaked",
  },
  {
    id: "csp-missing--1",
    title: "Missing CSP",
    severity: "medium",
    category: "headers",
    evidence: "none sent",
  },
];

type Verified = "none" | "pending" | "someone-else" | "lookalike" | "parent";

describeIntegration("the public view of an unverified site", () => {
  const users: number[] = [];
  const hosts: string[] = [];

  afterAll(async () => {
    await pool.query("DELETE FROM host_reputation WHERE host = ANY($1)", [
      hosts,
    ]);
    await pool.query("DELETE FROM users WHERE id = ANY($1::int[])", [users]);
  });

  async function user(): Promise<number> {
    const { id } = await createUser();
    users.push(id);
    return id;
  }

  async function verify(userId: number, domain: string, status = "verified") {
    await pool.query(
      `INSERT INTO domains (user_id, domain, status, verification_token)
       VALUES ($1, $2, $3, $4)`,
      [userId, domain, status, unique("tok").slice(-60)],
    );
  }

  async function seed(verified: Verified, opts: { listed?: boolean } = {}) {
    const label = unique("sv").replace(/[^a-z0-9]/g, "");
    const parent = `${label}.example.test`;
    const host = `app.${parent}`;
    const url = `https://${host}/`;
    const token = randomBytes(32).toString("hex");
    hosts.push(host);
    const owner = await user();
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO scan_history
         (user_id, url, status, started_at, scanned_at, scan_type, summary,
          findings, findings_count, duration, is_public, result_meta,
          response_headers, share_token, share_publicly_listed)
       VALUES ($1, $2, 'completed', NOW(), NOW(), 'web',
               '{"critical":1,"high":0,"medium":1,"low":0,"info":0,"total":2}',
               $3::jsonb, 2, 1, true,
               '{"siteGrade":"F","aiSummary":"An .env file is open."}',
               '{"server":"nginx/1.2.3"}', $4, $5)
       RETURNING id`,
      [owner, url, JSON.stringify(FINDINGS), token, opts.listed ?? false],
    );
    const scanId = rows[0].id;
    await pool.query(
      `INSERT INTO scan_tags (scan_id, user_id, tag, source)
       VALUES ($1, $2, 'Secrets Exposed', 'auto')`,
      [scanId, owner],
    );
    await pool.query(
      `INSERT INTO host_reputation
         (host, danger_score, source_scan_id, severity_counts, findings, result_meta)
       VALUES ($1, 9, $2, '{"critical":1,"high":0,"medium":1,"low":0,"info":0}',
               $3::jsonb, '{"siteGrade":"F"}')`,
      [host, scanId, JSON.stringify(FINDINGS)],
    );
    if (verified === "parent") await verify(owner, parent);
    if (verified === "pending") await verify(owner, parent, "pending");
    if (verified === "someone-else") await verify(await user(), parent);
    // "xample.test" is a suffix of the text and not a parent of the host.
    if (verified === "lookalike") await verify(owner, parent.slice(1));
    return { host, url, token, owner, scanId };
  }

  async function hostReport(host: string) {
    const res = await hostGET(new NextRequest(`http://localhost/${host}`), {
      params: Promise.resolve({ hostname: host }),
    });
    return res.json();
  }

  async function listed(token: string) {
    const res = await publicScansGET(
      new NextRequest("http://localhost/api?limit=100"),
    );
    const { scans } = await res.json();
    return scans.find((s: { token: string }) => s.token === token);
  }

  it.each(["none", "pending", "someone-else", "lookalike"] as const)(
    "limits every surface when the verification is %s",
    async (verified) => {
      const s = await seed(verified, { listed: true });
      await pool.query(
        "UPDATE scan_history SET notes = 'the .env is open' WHERE id = $1",
        [s.scanId],
      );
      await pool.query(
        `INSERT INTO scan_tags (scan_id, user_id, tag, source)
         VALUES ($1, $2, 'leaked-env', 'user')`,
        [s.scanId, s.owner],
      );
      await pool.query(
        `INSERT INTO finding_remediation
           (user_id, finding_url, finding_id, status, note, note_public)
         VALUES ($1, $2, 'csp-missing--1', 'wont_fix', 'like the .env', true)`,
        [s.owner, s.url],
      );

      const report = await hostReport(s.host);
      expect(report.limited).toEqual({ verdict: "unsafe" });
      expect(report.siteGrade).toBe("F");
      expect(report.findings.map((f: { id: string }) => f.id)).toEqual([
        "csp-missing--1",
      ]);

      const shared = await loadSharedScan(s.token);
      expect(shared).toMatchObject({
        limited: { verdict: "unsafe" },
        notes: "",
        tags: [],
      });
      const row = await listed(s.token);
      for (const body of [report, shared, row]) {
        expect(JSON.stringify(body)).not.toMatch(
          /env|leaked|nginx|Secrets Exposed|"critical":1/,
        );
      }
      expect(row).toMatchObject({ findingsCount: 1, limited: true });

      expect(await getHostSummary(s.host)).toMatchObject({
        limited: true,
        grade: "F",
        critical: 0,
        medium: 1,
      });
      expect(await getShareSummary(s.token)).toMatchObject({ limited: true });
      expect(
        (await getExactUrlReputation(s.url))?.severityCounts,
      ).toMatchObject({ critical: 0, medium: 1 });
      expect(
        (await getExactUrlReputation(s.url, s.owner))?.severityCounts,
      ).toMatchObject({ critical: 1 });
    },
  );

  it("shows the whole report once the scan's owner verified the domain", async () => {
    const s = await seed("parent", { listed: true });
    const report = await hostReport(s.host);
    expect(report.limited).toBeUndefined();
    expect(report.findings).toHaveLength(2);
    expect(JSON.stringify(await loadSharedScan(s.token))).toContain(LEAK);
    expect(await listed(s.token)).toMatchObject({ findingsCount: 2 });
    expect(await getHostSummary(s.host)).toMatchObject({
      limited: false,
      critical: 1,
    });
  });

  it("leaves an unlisted share link whole: its owner picks who gets it", async () => {
    const s = await seed("none");
    expect(JSON.stringify(await loadSharedScan(s.token))).toContain(LEAK);
    expect(await getShareSummary(s.token)).toMatchObject({ limited: false });
  });

  it("limits a badge page until the badge's or the scan's owner verified the site", async () => {
    const s = await seed("none");
    const token = randomBytes(32).toString("hex");
    await pool.query(
      `INSERT INTO host_badges (user_id, url, badge_token) VALUES ($1, $2, $3)`,
      [s.owner, s.url, token],
    );
    expect(JSON.stringify(await loadSharedScan(token))).not.toContain(LEAK);
    await verify(s.owner, s.host);
    expect(JSON.stringify(await loadSharedScan(token))).toContain(LEAK);
  });

  it("serves a public scan's screenshot to a stranger only on a verified site", async () => {
    const shot = async (verified: Verified) => {
      const s = await seed(verified);
      const { rows } = await pool.query(
        "SELECT * FROM scan_history WHERE id = $1",
        [s.scanId],
      );
      const spy = vi.spyOn(pool, "query");
      const res = await scanScreenshot(rows[0], null);
      const asked = spy.mock.calls.length;
      spy.mockRestore();
      return { res, asked };
    };
    // No picture is stored, so both answer null. A refusal stops at the
    // verification question; a verified site goes on to look for the picture.
    const refused = await shot("none");
    const allowed = await shot("parent");
    expect(refused.res).toBeNull();
    expect(allowed.asked).toBeGreaterThan(refused.asked);
  });
});
