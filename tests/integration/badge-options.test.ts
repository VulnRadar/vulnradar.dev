import { it, expect, vi, beforeEach } from "vitest";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { SCHEMA_STEPS, stepQueries } from "@/lib/database/schema/index.mjs";
import { describeIntegration, createUser, unique } from "./_db";

// The badge route's per-IP limiter reads the caller's address from
// next/headers, which only exists inside a request.
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "203.0.113.44",
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSession: () => mockGetSession() };
});

// The audit queue writes on its own timer; the row it was handed is what
// this suite checks.
const mockEmitAudit = vi.fn();
vi.mock("@/lib/audit/record", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audit/record")>()),
  emitAuditEvent: (...args: unknown[]) => mockEmitAudit(...args),
}));

const { GET: getBadge } = await import("@/app/api/badge/[token]/route");
const site = await import("@/app/api/internal/badge/site/route");
const { upgrade } =
  await import("@/scripts/migrate/versions/2.0.0-to-3.0.0.mjs");
const { BADGE_PRESETS } = await import("@/lib/badge/options");

/**
 * Saved badge options against a real PostgreSQL: the column the boot and the
 * migration add, a row from before options still drawing its old bytes, the
 * options surviving a turn-off and re-issue, the PATCH reading the old value
 * it replaces, and a stranger's scan behind a global badge graded from its
 * findings. Each is a question about what Postgres does with the DDL or the
 * statement, which the unit tier's faked pool cannot answer.
 */

const NOV_29 = "2026-11-29T12:00:00Z";
const CRITICAL = [{ severity: "critical", id: "sql-injection-error-based--t" }];

const golden = (name: string) =>
  readFileSync(
    resolve(process.cwd(), "tests/lib/badge/legacy-golden", `${name}.svg`),
    "utf8",
  );

async function insertScan(
  userId: number,
  url: string,
  meta: Record<string, unknown>,
  findings: unknown[] = [],
): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO scan_history
       (user_id, url, status, started_at, scanned_at, scan_type, summary,
        findings, findings_count, duration, is_public, authenticated,
        result_meta)
     VALUES ($1, $2, 'completed', $3, $3, 'web', '{}'::jsonb, $4::jsonb, $5,
             1, true, false, $6::jsonb)
     RETURNING id`,
    [
      userId,
      url,
      NOV_29,
      JSON.stringify(findings),
      findings.length,
      JSON.stringify(meta),
    ],
  );
  return rows[0].id;
}

async function insertBadge(
  userId: number,
  url: string,
  scope: "user" | "global",
  options: unknown,
): Promise<string> {
  const token = randomBytes(32).toString("hex");
  await pool.query(
    `INSERT INTO host_badges (user_id, url, badge_token, scope, options)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [
      userId,
      url,
      token,
      scope,
      options === null ? null : JSON.stringify(options),
    ],
  );
  return token;
}

async function badgeSvg(token: string): Promise<string> {
  const res = await getBadge(
    new NextRequest(`http://localhost/api/v3/badge/${token}`),
    { params: Promise.resolve({ token }) },
  );
  return res.text();
}

function json(method: string, body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/internal/badge/site", {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function storedOptions(userId: number, url: string): Promise<unknown> {
  const { rows } = await pool.query<{ options: unknown }>(
    "SELECT options FROM host_badges WHERE user_id = $1 AND url = $2",
    [userId, url],
  );
  return rows[0]?.options;
}

beforeEach(() => {
  mockGetSession.mockReset();
  mockEmitAudit.mockReset();
});

describeIntegration("host_badges.options", () => {
  it("exists after boot as a nullable JSONB that only takes an object", async () => {
    const { rows } = await pool.query<{
      data_type: string;
      is_nullable: string;
    }>(
      `SELECT data_type, is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'host_badges'
          AND column_name = 'options'`,
    );
    expect(rows).toEqual([{ data_type: "jsonb", is_nullable: "YES" }]);

    const user = await createUser();
    await expect(
      insertBadge(
        user.id,
        `https://${unique("arr")}.example.test/`,
        "user",
        [1],
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it.each([
    [
      "the boot step",
      () =>
        stepQueries(
          (SCHEMA_STEPS as readonly { id: string; sql?: string }[]).find(
            (s) => s.id === "host-badges-options",
          )!,
        ),
    ],
    [
      "the 2.0.0 to 3.0.0 migration",
      () => {
        const c = (
          upgrade.addColumns as {
            table: string;
            column: string;
            definition: string;
          }[]
        ).find((c) => c.table === "host_badges" && c.column === "options")!;
        return [
          `ALTER TABLE "${c.table}" ADD COLUMN IF NOT EXISTS ${c.column} ${c.definition}`,
        ];
      },
    ],
  ])("is added to a table that predates it by %s", async (_label, sql) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("ALTER TABLE host_badges DROP COLUMN options");
      for (const q of sql()) await client.query(q);
      const { rows } = await client.query(
        `SELECT data_type FROM information_schema.columns
          WHERE table_name = 'host_badges' AND column_name = 'options'`,
      );
      expect(rows).toEqual([{ data_type: "jsonb" }]);
      // Running it again on the upgraded table does nothing.
      for (const q of sql()) await client.query(q);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("draws a badge with no saved options exactly as before", async () => {
    const owner = await createUser();
    const url = `https://${unique("legacy")}.example.test/`;
    await insertScan(owner.id, url, { safetyRating: "safe", siteGrade: "A" });
    const token = await insertBadge(owner.id, url, "user", null);

    expect(await badgeSvg(token)).toBe(golden("safe"));
  });

  it("saves a new badge on the grade and date preset and keeps edited options through turn-off and re-issue", async () => {
    const owner = await createUser();
    mockGetSession.mockResolvedValue({ userId: owner.id });
    const url = `https://${unique("reissue")}.example.test/`;
    const scanId = await insertScan(owner.id, url, {
      safetyRating: "caution",
      siteGrade: "C",
      checksRun: 312,
    });

    expect((await site.POST(json("POST", { scanId }))).status).toBe(200);
    expect(await storedOptions(owner.id, url)).toEqual(
      BADGE_PRESETS["grade-date"],
    );

    const custom = {
      ...BADGE_PRESETS.status,
      parts: ["status", "checks"],
      style: "flat",
    };
    const patched = await site.PATCH(json("PATCH", { url, options: custom }));
    expect(patched.status).toBe(200);
    // The UPDATE ... FROM read the value it replaced.
    expect(mockEmitAudit.mock.calls[0][0].metadata).toMatchObject({
      before: "grade-date",
      after: "custom",
    });

    const off = await site.DELETE(
      new NextRequest(
        `http://localhost/api/internal/badge/site?scanId=${scanId}`,
        { method: "DELETE" },
      ),
    );
    expect(off.status).toBe(200);
    const again = await site.POST(json("POST", { scanId }));
    const { token } = (await again.json()) as { token: string };

    expect(await storedOptions(owner.id, url)).toEqual(custom);
    expect(await badgeSvg(token)).toContain("Caution - 312 checks");
  });

  it("grades a stranger's scan behind a global badge from its findings", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const url = `https://${unique("global")}.example.test/`;
    await insertScan(
      stranger.id,
      url,
      { safetyRating: "safe", siteGrade: "A", dangerScore: 0 },
      CRITICAL,
    );
    const token = await insertBadge(owner.id, url, "global", {
      ...BADGE_PRESETS["grade-date"],
      parts: ["grade"],
    });
    const legacy = await insertBadge(stranger.id, url, "global", null);

    const svg = await badgeSvg(token);
    expect(svg).toContain(">F</text>");
    expect(svg).not.toContain(">A</text>");
    // The stranger's own badge reads their stored grade: it is their scan.
    expect(await badgeSvg(legacy)).toContain("A - Nov 29, 2026");
  });

  it("shows a Baseline grade only while the owner has the domain verified", async () => {
    const owner = await createUser();
    const host = `${unique("baseline")}.example.test`;
    const url = `https://${host}/`;
    await insertScan(
      owner.id,
      url,
      { gradeRules: { version: "1.0" } },
      CRITICAL,
    );
    await pool.query(
      `UPDATE scan_history SET scanned_at = NOW() WHERE user_id = $1`,
      [owner.id],
    );
    const token = await insertBadge(
      owner.id,
      url,
      "user",
      BADGE_PRESETS.baseline,
    );

    expect(await badgeSvg(token)).toContain("Domain not verified");

    const { rows } = await pool.query(
      `INSERT INTO domains (user_id, domain, verification_token, status)
       VALUES ($1, $2, $3, 'verified') RETURNING id`,
      [owner.id, host, unique("tok")],
    );
    expect(await badgeSvg(token)).toMatch(/>F - /);

    // A newer scan of a few chosen categories does not take the badge over.
    await insertScan(owner.id, url, {
      gradeRules: { version: "1.0" },
      scanners: ["headers"],
    });
    await pool.query(
      `UPDATE scan_history SET scanned_at = NOW() + interval '1 minute'
        WHERE user_id = $1 AND result_meta ? 'scanners'`,
      [owner.id],
    );
    expect(await badgeSvg(token)).toMatch(/>F - /);

    await pool.query(`DELETE FROM domains WHERE id = $1`, [rows[0].id]);
    expect(await badgeSvg(token)).toContain("Domain not verified");
  });
});
