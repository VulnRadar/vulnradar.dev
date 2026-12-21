import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client, Pool } from "pg";
import { applySchema } from "@/lib/database/schema/index.mjs";
import { describeIntegration } from "./_db";
import { moduleStepStatements } from "../../scripts/_lib/_lib.schema-parity.mjs";

const run = promisify(execFile);

/**
 * The 4.0 cutover clones the 3.9 production database with db:create. On a
 * scrambled production copy, 7 users holding pre-4.0 plan ids were refused by
 * the 4.0 users_plan_check, then every row referencing them was skipped as a
 * WARN (admin_audit_log 0/397, user_badges 0/56, system_settings 0/2, ...),
 * each table printed [OK], and only the final count check said anything.
 *
 * Each source here is built by the real boot schema and then put back at the
 * pre-4.0 shape (the CHECKs that refuse the old values dropped), seeded with
 * old values, and cloned by running the script itself. Every database this
 * file makes is named freshdb_test_* and dropped afterwards.
 */

const ssl =
  process.env.INTEGRATION_DATABASE_SSL === "true"
    ? { rejectUnauthorized: true }
    : false;
const SCRIPT = fileURLToPath(
  new URL("../../scripts/create-fresh-db/create-fresh-db.mjs", import.meta.url),
);

let admin: Client | undefined;
let url: URL;
const databases: string[] = [];
const pools: Pool[] = [];

const urlOf = (name: string) => {
  const at = new URL(url);
  at.pathname = `/${name}`;
  return at.toString();
};

function newName(kind: string): string {
  const name = `freshdb_test_${kind}_${randomBytes(4).toString("hex")}`;
  databases.push(name);
  return name;
}

function connect(name: string): Pool {
  const pool = new Pool({ connectionString: urlOf(name), ssl, max: 2 });
  // The forced drop in afterAll can end a socket still closing; without a
  // listener that FATAL is rethrown as an uncaught exception.
  pool.on("error", () => {});
  pools.push(pool);
  return pool;
}

/** A source database at the pre-4.0 shape: 4.0 schema, old CHECKs. */
async function createSource(
  kind: string,
): Promise<{ name: string; pool: Pool }> {
  const name = newName(kind);
  await admin!.query(`CREATE DATABASE "${name}"`);
  const pool = connect(name);
  await applySchema(pool, {
    runModuleStep: async (step: unknown) => {
      const statements = moduleStepStatements(step) as string[];
      for (const stmt of statements) await pool.query(stmt);
      return statements;
    },
  });
  for (const [table, constraint] of [
    ["users", "users_plan_check"],
    ["gifted_subscriptions", "gifted_subscriptions_plan_check"],
    ["domains", "domains_status_check"],
  ]) {
    await pool.query(
      `ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${constraint}`,
    );
  }
  return { name, pool };
}

/** Run db:create from `source` into a new freshdb_test_ database. */
async function clone(source: string, target: string, extra: string[] = []) {
  const options = {
    env: {
      ...process.env,
      DATABASE_URL: urlOf(source),
      DATABASE_SSL: process.env.INTEGRATION_DATABASE_SSL ?? "false",
    },
    timeout: 170_000,
    maxBuffer: 32 * 1024 * 1024,
  };
  try {
    const { stdout } = await run(
      process.execPath,
      [SCRIPT, "--yes", "--target", target, ...extra],
      options,
    );
    return { code: 0, stdout };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return { code: e.code ?? -1, stdout: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

async function count(pool: Pool, table: string): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM ${table}`,
  );
  return rows[0].n;
}

describeIntegration("db:create across the 4.0 cutover", () => {
  beforeAll(async () => {
    url = new URL(process.env.INTEGRATION_DATABASE_URL as string);
    admin = new Client({ connectionString: url.toString(), ssl });
    await admin.connect();
  });

  afterAll(async () => {
    for (const pool of pools) await pool.end().catch(() => {});
    for (const name of databases) {
      await admin
        ?.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
        .catch(() => {});
    }
    await admin?.end().catch(() => {});
  }, 60_000);

  describe("db:create converts pre-4.0 values on the way in", () => {
    let source: Pool;
    let target: Pool;
    let result: { code: number; stdout: string };
    const ids: Record<string, number> = {};
    const CHILD_TABLES = [
      "users",
      "badges",
      "domains",
      "admin_audit_log",
      "system_settings",
      "user_badges",
      "scan_history",
      "api_keys",
      "device_trust",
      "gifted_subscriptions",
      "mrr_snapshots",
    ];

    beforeAll(async () => {
      const src = await createSource("src");
      source = src.pool;

      const users = await source.query<{ id: number; email: string }>(
        `INSERT INTO users (email, password_hash, role, plan, pre_staff_plan) VALUES
         ('owner@example.test', 'x', 'super_admin', 'elite_supporter', 'pro_supporter'),
         ('staff@example.test', 'x', 'admin', 'pro_supporter', 'core_supporter'),
         ('supporter@example.test', 'x', 'user', 'pro_supporter', NULL),
         ('free@example.test', 'x', 'user', 'free', NULL)
       RETURNING id, email`,
      );
      for (const u of users.rows) ids[u.email.split("@")[0]] = u.id;

      await source.query(
        `INSERT INTO domains (user_id, domain, verification_token, status, verified_at) VALUES
         ($1, 'never.example.test', $2, 'failed', NULL),
         ($1, 'once.example.test', $2, 'failed', '2026-08-01T00:00:00Z')`,
        [ids.owner, "f".repeat(64)],
      );
      await source.query(
        `INSERT INTO admin_audit_log (admin_id, target_user_id, action)
       VALUES ($1, $2, 'user.plan_changed'), ($2, $3, 'user.note')`,
        [ids.owner, ids.staff, ids.supporter],
      );
      await source.query(
        `INSERT INTO system_settings (key, value, updated_by)
       VALUES ('ENFORCE_STAFF_2FA', 'true', $1), ('SCHEDULED_BACKUP_ENABLED', 'false', $1)
       ON CONFLICT (key) DO UPDATE SET updated_by = EXCLUDED.updated_by`,
        [ids.owner],
      );
      const badge = await source.query<{ id: number }>(
        `INSERT INTO badges (name, display_name) VALUES ('freshdb_test', 'Test') RETURNING id`,
      );
      await source.query(
        `INSERT INTO user_badges (user_id, badge_id, awarded_by) VALUES ($1, $3, $2), ($2, $3, $1)`,
        [ids.owner, ids.staff, badge.rows[0].id],
      );
      // A crawl parent rewritten after its child, so a plain read returns the
      // child first and its self-referencing foreign key has to wait for it.
      const parent = await source.query<{ id: number }>(
        `INSERT INTO scan_history (user_id, url) VALUES ($1, 'https://p.example.test/') RETURNING id`,
        [ids.supporter],
      );
      await source.query(
        `INSERT INTO scan_history (user_id, url, crawl_parent_id) VALUES ($1, 'https://c.example.test/', $2)`,
        [ids.supporter, parent.rows[0].id],
      );
      await source.query(
        `UPDATE scan_history SET url = 'https://parent.example.test/' WHERE id = $1`,
        [parent.rows[0].id],
      );
      await source.query(
        `INSERT INTO api_keys (user_id, key_hash, key_prefix) VALUES ($1, 'h1', 'vr_one'), ($2, 'h2', 'vr_two')`,
        [ids.staff, ids.supporter],
      );
      await source.query(
        `INSERT INTO device_trust (user_id, expires_at, device_fingerprint)
       VALUES ($1, NOW() + INTERVAL '1 day', 'fp-owner')`,
        [ids.owner],
      );
      await source.query(
        `INSERT INTO gifted_subscriptions (user_id, plan, expires_at, gifted_by)
       VALUES ($1, 'core_supporter', NOW() + INTERVAL '30 days', $2)`,
        [ids.supporter, ids.owner],
      );
      await source.query(
        `INSERT INTO mrr_snapshots (snapshot_date, mrr_cents, subscribers, past_due, canceling, at_risk_cents, leaving_cents, by_plan)
       VALUES ('1999-01-01', 4500, 4, 0, 0, 0, 0, $1::jsonb)`,
        [
          JSON.stringify({
            core_supporter: { subscribers: 1, mrrCents: 500 },
            pro_supporter: { subscribers: 2, mrrCents: 2000 },
            elite_supporter: { subscribers: 1, mrrCents: 2000 },
          }),
        ],
      );

      const targetName = newName("dst");
      result = await clone(src.name, targetName);
      target = connect(targetName);
    }, 240_000);

    it("exits 0 with nothing refused and nothing skipped", () => {
      expect(result.stdout).not.toMatch(/^\[ERR\]/m);
      expect(result.stdout).not.toMatch(
        /SKIPPED|orphaned in the source|skipped due to/,
      );
      expect(result.stdout).toContain("Data migration complete.");
      expect(result.code, result.stdout.slice(-3000)).toBe(0);
    });

    it("says per table how many values it converted", () => {
      expect(result.stdout).toMatch(
        /users: 5 pre-4\.0 value\(s\) converted to the 4\.0 ones \(plan 3, pre_staff_plan 2\)/,
      );
      expect(result.stdout).toMatch(/domains: 2 pre-4\.0 value\(s\) converted/);
      expect(result.stdout).toMatch(
        /gifted_subscriptions: 1 pre-4\.0 value\(s\) converted/,
      );
      expect(result.stdout).toMatch(
        /mrr_snapshots: 1 pre-4\.0 value\(s\) converted/,
      );
    });

    it("copies every row of every seeded table", async () => {
      for (const table of CHILD_TABLES) {
        expect(await count(target, table), table).toBe(
          await count(source, table),
        );
      }
    });

    it("maps the plan ids, staff pre_staff_plan included", async () => {
      const { rows } = await target.query<{
        email: string;
        plan: string;
        pre_staff_plan: string | null;
      }>("SELECT email, plan, pre_staff_plan FROM users ORDER BY id");
      expect(rows).toEqual([
        { email: "owner@example.test", plan: "team", pre_staff_plan: "pro" },
        { email: "staff@example.test", plan: "pro", pre_staff_plan: "pro" },
        { email: "supporter@example.test", plan: "pro", pre_staff_plan: null },
        { email: "free@example.test", plan: "free", pre_staff_plan: null },
      ]);
      const gift = await target.query("SELECT plan FROM gifted_subscriptions");
      expect(gift.rows).toEqual([{ plan: "pro" }]);
    });

    it("merges the snapshot buckets two old ids now share", async () => {
      const { rows } = await target.query(
        "SELECT by_plan FROM mrr_snapshots WHERE snapshot_date = '1999-01-01'",
      );
      expect(rows[0].by_plan).toEqual({
        pro: { subscribers: 3, mrrCents: 2500 },
        team: { subscribers: 1, mrrCents: 2000 },
      });
    });

    it("moves a 'failed' domain by whether it was ever verified", async () => {
      const { rows } = await target.query(
        "SELECT domain, status FROM domains ORDER BY domain",
      );
      expect(rows).toEqual([
        { domain: "never.example.test", status: "pending" },
        { domain: "once.example.test", status: "reverify_failed" },
      ]);
    });

    it("keeps the rows that reference the converted users pointing at them", async () => {
      const settings = await target.query(
        "SELECT key, updated_by FROM system_settings WHERE key IN ('ENFORCE_STAFF_2FA', 'SCHEDULED_BACKUP_ENABLED') ORDER BY key",
      );
      expect(settings.rows).toEqual([
        { key: "ENFORCE_STAFF_2FA", updated_by: ids.owner },
        { key: "SCHEDULED_BACKUP_ENABLED", updated_by: ids.owner },
      ]);
      const crawl = await target.query(
        "SELECT COUNT(*)::int AS n FROM scan_history WHERE crawl_parent_id IS NOT NULL",
      );
      expect(crawl.rows[0].n).toBe(1);
    });
  });

  describe("db:create stops on a row it cannot convert", () => {
    let result: { code: number; stdout: string };
    let refusedId: number;

    beforeAll(async () => {
      const src = await createSource("bad");
      const { rows } = await src.pool.query<{ id: number }>(
        `INSERT INTO users (email, password_hash, plan) VALUES
         ('fine@example.test', 'x', 'pro_supporter'),
         ('odd@example.test', 'x', 'platinum')
       RETURNING id`,
      );
      refusedId = rows[1].id;
      await src.pool.query(
        `INSERT INTO api_keys (user_id, key_hash, key_prefix) VALUES ($1, 'h', 'vr_odd')`,
        [refusedId],
      );
      result = await clone(src.name, newName("bad_dst"));
    }, 240_000);

    it("exits non-zero with an [ERR] naming the table, constraint and key", () => {
      expect(result.code).not.toBe(0);
      expect(result.stdout).toMatch(
        new RegExp(
          `\\[ERR\\]\\s+users row id=${refusedId} refused by users_plan_check`,
        ),
      );
    });

    it("does not carry on to the rows that reference it, or call the copy complete", () => {
      expect(result.stdout).not.toMatch(/api_keys: \d+\/\d+ rows copied/);
      expect(result.stdout).not.toContain("Data migration complete.");
      expect(result.stdout).not.toContain("Next steps:");
    });

    it("says the new database must be dropped and the run repeated", () => {
      expect(result.stdout).toContain("INCOMPLETE");
      expect(result.stdout).toMatch(
        /DROP DATABASE "freshdb_test_bad_dst_\w+";/,
      );
      expect(result.stdout).toContain("Run this command again.");
    });
  });

  describe("db:create skips only rows orphaned in the source", () => {
    let source: Pool;
    let target: Pool;
    let result: { code: number; stdout: string };
    let orphanScan: number;

    beforeAll(async () => {
      const src = await createSource("orphan");
      source = src.pool;
      const user = await source.query<{ id: number }>(
        `INSERT INTO users (email, password_hash) VALUES ('kept@example.test', 'x') RETURNING id`,
      );
      const userId = user.rows[0].id;
      // What a NOT VALID foreign key lets a real database hold: a scan whose
      // user is gone, and a tag on that scan.
      await source.query(
        "ALTER TABLE scan_history DROP CONSTRAINT scan_history_user_id_fkey",
      );
      const scans = await source.query<{ id: number }>(
        `INSERT INTO scan_history (user_id, url) VALUES
         ($1, 'https://kept.example.test/'),
         (987654, 'https://orphan.example.test/')
       RETURNING id`,
        [userId],
      );
      orphanScan = scans.rows[1].id;
      await source.query(
        `ALTER TABLE scan_history ADD CONSTRAINT scan_history_user_id_fkey
         FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE NOT VALID`,
      );
      await source.query(
        `INSERT INTO scan_tags (user_id, scan_id, tag) VALUES ($1, $2, 'kept'), ($1, $3, 'on-orphan')`,
        [userId, scans.rows[0].id, orphanScan],
      );
      const targetName = newName("orphan_dst");
      result = await clone(src.name, targetName);
      target = connect(targetName);
    }, 240_000);

    it("exits 0 and lists every skipped row, with the reason, by table", () => {
      expect(result.code, result.stdout.slice(-3000)).toBe(0);
      expect(result.stdout).toMatch(
        new RegExp(
          `SKIPPED scan_history row id=${orphanScan}: orphaned in the source \\(scan_history_user_id_fkey: no users row id=987654 in the source either\\)`,
        ),
      );
      expect(result.stdout).toMatch(
        new RegExp(
          `SKIPPED scan_tags row id=\\d+: orphaned in the source \\(scan_tags_scan_id_fkey: its scan_history row id=${orphanScan} was skipped as an orphan\\)`,
        ),
      );
      expect(result.stdout).toMatch(
        /2 row\(s\) already orphaned in the source were skipped .*scan_history 1, scan_tags 1/,
      );
    });

    it("copies everything else", async () => {
      const scans = await target.query("SELECT url FROM scan_history");
      expect(scans.rows).toEqual([{ url: "https://kept.example.test/" }]);
      const tags = await target.query("SELECT tag FROM scan_tags");
      expect(tags.rows).toEqual([{ tag: "kept" }]);
    });
  });

  describe("the target database guards", () => {
    it("refuses the source as the target and leaves it untouched", async () => {
      const { name, pool } = await createSource("self");
      await pool.query(
        "INSERT INTO users (email, password_hash, plan) VALUES ('keep@example.test', 'x', 'free')",
      );
      for (const extra of [[], ["--replace-target"]]) {
        const result = await clone(name, name, extra);
        expect(result.code).not.toBe(0);
        expect(result.stdout).toMatch(/same as the source|is the source/);
      }
      expect(await count(pool, "users")).toBe(1);
    });

    it("refuses an existing target without --replace-target and changes nothing in it", async () => {
      const { name } = await createSource("exists_src");
      const target = newName("exists_dst");
      await admin!.query(`CREATE DATABASE "${target}"`);
      const dst = connect(target);
      await dst.query("CREATE TABLE marker (id int)");
      await dst.query("INSERT INTO marker VALUES (1)");

      const result = await clone(name, target);
      expect(result.code).not.toBe(0);
      expect(result.stdout).toMatch(/already exists.*--replace-target/s);
      expect(await count(dst, "marker")).toBe(1);
    });

    it("drops and recreates an existing target with --replace-target", async () => {
      const { name } = await createSource("replace_src");
      const target = newName("replace_dst");
      await admin!.query(`CREATE DATABASE "${target}"`);
      const before = connect(target);
      await before.query("CREATE TABLE marker (id int)");
      await before.end();

      const result = await clone(name, target, ["--replace-target"]);
      expect(result.code, result.stdout).toBe(0);
      const after = connect(target);
      const { rows } = await after.query(
        "SELECT to_regclass('public.marker') AS t",
      );
      expect(rows[0].t).toBeNull();
    });
  });
});
