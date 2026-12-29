import { afterAll, it, expect, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { describeIntegration, createUser, unique, verifyDomain } from "./_db";

// The badge route's per-IP limiter reads the caller's address from
// next/headers, which only exists inside a request.
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "203.0.113.41",
}));

const { GET: getShared } =
  await import("@/app/api/internal/shared/[token]/route");
const { GET: getScreenshot } =
  await import("@/app/api/internal/shared/[token]/screenshot/route");
const { GET: getBadge } = await import("@/app/api/badge/[token]/route");
const { getShareSummary } = await import("@/app/shared/[token]/share-summary");

/**
 * What a badge token publishes, judged by Postgres (sec-authz-1, sec-authz-7,
 * bug-api-6).
 *
 * A site badge's token has no scan of its own: every reader follows it to the
 * newest completed scan of the badge's URL. That used to match ANY scan the
 * badge owner ran, so a later private rescan, or one run behind a login, was
 * served to anyone holding the badge link: its findings, notes, headers and
 * screenshot. The unit tier can only show that the predicate's text is in the
 * SQL; these show which row Postgres actually picks.
 *
 * The routes are public, so nothing here needs a session.
 */

interface ScanFixture {
  userId: number;
  url: string;
  scannedAt: string;
  isPublic?: boolean;
  authenticated?: boolean;
  status?: string;
  notes?: string;
  findings?: unknown[];
  shareToken?: string | null;
  screenshot?: string;
}

async function insertScan(s: ScanFixture): Promise<number> {
  const findings = s.findings ?? [];
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO scan_history
       (user_id, url, status, started_at, scanned_at, scan_type, summary,
        findings, findings_count, duration, notes, is_public, authenticated,
        share_token)
     VALUES ($1, $2, $3, $4, $4, 'web', $5::jsonb, $6::jsonb, $7, 1, $8, $9,
             $10, $11)
     RETURNING id`,
    [
      s.userId,
      s.url,
      s.status ?? "completed",
      s.scannedAt,
      JSON.stringify({
        critical: 0,
        high: findings.length,
        medium: 0,
        low: 0,
        info: 0,
        total: findings.length,
      }),
      JSON.stringify(findings),
      findings.length,
      s.notes ?? null,
      s.isPublic ?? true,
      s.authenticated ?? false,
      s.shareToken ?? null,
    ],
  );
  const id = rows[0].id;
  if (s.screenshot) {
    await pool.query(
      `INSERT INTO scan_screenshots (scan_id, image_data, content_type)
       VALUES ($1, $2, 'image/jpeg')`,
      [id, Buffer.from(s.screenshot)],
    );
  }
  return id;
}

/** The opaque id the shared route answers with, in place of the numeric one. */
async function publicIdOf(id: number): Promise<string> {
  const { rows } = await pool.query<{ public_id: string }>(
    "SELECT public_id FROM scan_history WHERE id = $1",
    [id],
  );
  return rows[0].public_id;
}

/** A badge row for (userId, url); badge_token_hash is generated from it. */
async function insertBadge(
  userId: number,
  url: string,
  scope: "user" | "global" = "user",
): Promise<string> {
  const token = randomBytes(32).toString("hex");
  await pool.query(
    `INSERT INTO host_badges (user_id, url, badge_token, scope)
     VALUES ($1, $2, $3, $4)`,
    [userId, url, token, scope],
  );
  return token;
}

function ctx(token: string) {
  return { params: Promise.resolve({ token }) };
}

function req(path: string) {
  return new NextRequest(`http://localhost/api/v3/${path}`);
}

const OLD = "2026-01-10T12:00:00Z";
const NEW = "2026-03-20T12:00:00Z";

// domain-reverify-rotation.test.ts checks every verified domain it finds.
const verified: string[] = [];
async function verify(userId: number, url: string): Promise<void> {
  const host = new URL(url).hostname;
  verified.push(host);
  await verifyDomain(userId, host);
}
afterAll(async () => {
  if (verified.length > 0)
    await pool.query("DELETE FROM domains WHERE domain = ANY($1)", [verified]);
});

describeIntegration("badge fallback publishes only publishable scans", () => {
  it.each([
    ["private and logged in", { isPublic: false, authenticated: true }],
    ["private", { isPublic: false, authenticated: false }],
    ["public but logged in", { isPublic: true, authenticated: true }],
  ])(
    "never follows the owner's badge to a later scan that is %s",
    async (_label, later) => {
      const owner = await createUser();
      const url = `https://${unique("badge")}.example.test/`;
      await verify(owner.id, url);
      const s1 = await insertScan({
        userId: owner.id,
        url,
        scannedAt: OLD,
        notes: "public note",
        screenshot: "S1-BYTES",
      });
      await insertScan({
        userId: owner.id,
        url,
        scannedAt: NEW,
        notes: "S2 SECRET NOTE",
        findings: [{ severity: "high", title: "S2 ONLY FINDING" }],
        screenshot: "S2-BYTES",
        ...later,
      });
      const token = await insertBadge(owner.id, url);

      const shared = await getShared(req(`shared/${token}`), ctx(token));
      expect(shared.status).toBe(200);
      const body = await shared.json();
      expect(body.publicId).toBe(await publicIdOf(s1));
      expect(JSON.stringify(body)).not.toContain("S2");

      const shot = await getScreenshot(
        req(`shared/${token}/screenshot`),
        ctx(token),
      );
      expect(shot.status).toBe(200);
      expect(Buffer.from(await shot.arrayBuffer()).toString()).toBe("S1-BYTES");

      const svg = await (
        await getBadge(req(`badge/${token}`), ctx(token))
      ).text();
      expect(svg).toContain("Jan 10, 2026");
      expect(svg).not.toContain("Mar 20, 2026");

      const summary = await getShareSummary(token);
      expect(summary?.total).toBe(0);
      expect(summary?.scannedAt?.toISOString()).toBe(
        new Date(OLD).toISOString(),
      );
    },
  );

  it("answers 404 when the owner's only scan of the URL is not publishable", async () => {
    const owner = await createUser();
    const url = `https://${unique("badge")}.example.test/`;
    await insertScan({
      userId: owner.id,
      url,
      scannedAt: NEW,
      isPublic: false,
      notes: "S2 SECRET NOTE",
      screenshot: "S2-BYTES",
    });
    const token = await insertBadge(owner.id, url);

    const shared = await getShared(req(`shared/${token}`), ctx(token));
    expect(shared.status).toBe(404);
    expect(await shared.text()).not.toContain("S2");
    expect(
      (await getScreenshot(req(`shared/${token}/screenshot`), ctx(token)))
        .status,
    ).toBe(404);
    expect(
      await (await getBadge(req(`badge/${token}`), ctx(token))).text(),
    ).toContain("Link Expired");
    expect(await getShareSummary(token)).toBeNull();
  });

  it("keeps a per-scan share link working on a private scan, because the owner chose to share it", async () => {
    const owner = await createUser();
    const url = `https://${unique("share")}.example.test/`;
    const shareToken = randomBytes(32).toString("hex");
    const id = await insertScan({
      userId: owner.id,
      url,
      scannedAt: NEW,
      isPublic: false,
      shareToken,
    });

    const res = await getShared(req(`shared/${shareToken}`), ctx(shareToken));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.publicId).toBe(await publicIdOf(id));
    // Anyone holding the link reads this body; the sequential id is not in it.
    expect(body).not.toHaveProperty("scanId");
  });
});

describeIntegration("global badge tags", () => {
  it("drops the scanning user's own tags from a stranger's scan, and keeps the derived ones", async () => {
    const badgeOwner = await createUser();
    const stranger = await createUser();
    const url = `https://${unique("global")}.example.test/`;
    await verify(badgeOwner.id, url);
    const foreign = await insertScan({
      userId: stranger.id,
      url,
      scannedAt: NEW,
    });
    await pool.query(
      `INSERT INTO scan_tags (scan_id, user_id, tag, source) VALUES
         ($1, $2, 'acme-client', 'user'),
         ($1, $2, 'wordpress', 'auto'),
         ($1, $2, 'needs-hardening', 'ai')`,
      [foreign, stranger.id],
    );
    const token = await insertBadge(badgeOwner.id, url, "global");

    const res = await getShared(req(`shared/${token}`), ctx(token));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.publicId).toBe(await publicIdOf(foreign));
    const tags = (body.tags as Array<{ tag: string }>).map((t) => t.tag);
    expect(tags).not.toContain("acme-client");
    expect(tags).toEqual(
      expect.arrayContaining(["wordpress", "needs-hardening"]),
    );
  });

  // A global badge follows anyone's scan, and anyone can scan the badge's URL
  // as 'dns-only' or with one category picked. That narrowed scan is its
  // own account's view, not the site's.
  it.each([
    ["a target type they chose", "target_type_source = 'user'"],
    ["categories they picked", `result_meta = '{"scanners":["dns"]}'::jsonb`],
    [
      "a type they chose, recorded only in result_meta",
      `result_meta = '{"target":{"type":"dns-only","source":"user"}}'::jsonb`,
    ],
  ])(
    "skips a stranger's newer scan narrowed by %s",
    async (_label, narrowing) => {
      const badgeOwner = await createUser();
      const stranger = await createUser();
      const url = `https://${unique("narrow")}.example.test/`;
      const whole = await insertScan({
        userId: stranger.id,
        url,
        scannedAt: OLD,
      });
      const narrowed = await insertScan({
        userId: stranger.id,
        url,
        scannedAt: NEW,
      });
      await pool.query(`UPDATE scan_history SET ${narrowing} WHERE id = $1`, [
        narrowed,
      ]);
      const token = await insertBadge(badgeOwner.id, url, "global");

      const res = await getShared(req(`shared/${token}`), ctx(token));
      expect((await res.json()).publicId).toBe(await publicIdOf(whole));
    },
  );

  it("keeps every tag on the owner's own share link", async () => {
    const owner = await createUser();
    const url = `https://${unique("own")}.example.test/`;
    const shareToken = randomBytes(32).toString("hex");
    const id = await insertScan({
      userId: owner.id,
      url,
      scannedAt: NEW,
      shareToken,
    });
    await pool.query(
      `INSERT INTO scan_tags (scan_id, user_id, tag, source) VALUES
         ($1, $2, 'acme-client', 'user'),
         ($1, $2, 'wordpress', 'auto')`,
      [id, owner.id],
    );

    const res = await getShared(req(`shared/${shareToken}`), ctx(shareToken));
    const tags = ((await res.json()).tags as Array<{ tag: string }>).map(
      (t) => t.tag,
    );
    expect(tags).toEqual(expect.arrayContaining(["acme-client", "wordpress"]));
  });
});

describeIntegration("unfinished scans", () => {
  it("draws the unavailable badge for a failed scan that holds a share token, not an A+", async () => {
    const owner = await createUser();
    const shareToken = randomBytes(32).toString("hex");
    await insertScan({
      userId: owner.id,
      url: `https://${unique("failed")}.example.test/`,
      scannedAt: NEW,
      status: "failed",
      shareToken,
    });

    const svg = await (
      await getBadge(req(`badge/${shareToken}`), ctx(shareToken))
    ).text();
    expect(svg).toContain("Link Expired");
    expect(svg).not.toContain("A+");

    const shared = await getShared(
      req(`shared/${shareToken}`),
      ctx(shareToken),
    );
    expect(shared.status).toBe(404);
  });
});
