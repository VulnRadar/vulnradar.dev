import { afterAll, beforeAll, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client, Pool } from "pg";
import { applySchema } from "@/lib/database/schema/index.mjs";
import { describeIntegration } from "./_db";
import {
  getDatabaseSummary,
  getExistingTables,
} from "../../scripts/_lib/_lib.schema.mjs";
import { getForeignKeys } from "../../scripts/_lib/_lib.schema-introspect.mjs";
import {
  bootSchemaStatements,
  moduleStepStatements,
} from "../../scripts/_lib/_lib.schema-parity.mjs";
import {
  META_TABLE,
  planTableCopy,
} from "../../scripts/_lib/_lib.table-copy.mjs";
import {
  carryLegacyTriageMark,
  copyTableData,
  planCloneCopy,
  schemaTableNames,
  verifyCopiedCounts,
} from "../../scripts/create-fresh-db/copy-table-data.mjs";

const run = promisify(execFile);

/**
 * `npm run db:create` is the documented way to move to another database, and on
 * a real 3.x database it did not work. Both failures need Postgres to show:
 *
 *   - scan_history and host_badges have GENERATED columns. Inserting into one
 *     is an error, so every row failed, and then every row referencing them
 *     failed its foreign key.
 *   - node-pg sends a JavaScript array as a Postgres array literal. Into JSONB,
 *     `[]` becomes `{}` and a non-empty array fails the INSERT, and the row
 *     count alone cannot tell.
 *
 * Source and target are both scratch databases built by the real boot schema,
 * so the plan and the verify run over exactly the rows this file wrote and not
 * whatever the rest of the tier left in the shared one.
 */

const ssl =
  process.env.INTEGRATION_DATABASE_SSL === "true"
    ? { rejectUnauthorized: true }
    : false;

let admin: Client | undefined;
let source: Pool | undefined;
let target: Pool | undefined;
const scratchNames: string[] = [];
let shortfalls: unknown[] = [];
let refused: string[] = [];
let copiedTables: string[] = [];

/** The same application db:create performs. */
async function buildSchema(pool: Pool): Promise<void> {
  await applySchema(pool, {
    runModuleStep: async (step: unknown) => {
      const statements = moduleStepStatements(step) as string[];
      for (const stmt of statements) await pool.query(stmt);
      return statements;
    },
  });
}

async function createScratch(
  url: URL,
  base: string,
  suffix: string,
): Promise<Pool> {
  const name = `${base}_${suffix}_${randomBytes(4).toString("hex")}`;
  // Ours (a fixed prefix plus hex), but still an identifier in DDL, so quoted.
  await admin!.query(`CREATE DATABASE "${name}"`);
  scratchNames.push(name);
  const scratchUrl = new URL(url);
  scratchUrl.pathname = `/${name}`;
  const pool = new Pool({
    connectionString: scratchUrl.toString(),
    ssl,
    max: 2,
  });
  // pool.end() resolves before its sockets have closed, so the forced drop in
  // afterAll can terminate a connection that is still on its way out. With no
  // listener the pool rethrows that FATAL as an uncaught exception, and the run
  // fails with every test passed.
  pool.on("error", () => {});
  return pool;
}

async function seedSource(pool: Pool): Promise<void> {
  const users = await pool.query<{ id: number }>(
    `INSERT INTO users (email, password_hash)
     VALUES ('one@example.test', 'not-a-real-hash'),
            ('two@example.test', 'not-a-real-hash')
     RETURNING id`,
  );
  const [first, second] = users.rows.map((r) => r.id);

  await pool.query(
    `INSERT INTO scan_history (user_id, url, findings, share_token, response_headers)
     VALUES ($1, 'https://a.example.test/', '[{"id":"x"}]', 'share-token-one', 'null'),
            ($1, 'https://b.example.test/', '[]', NULL, NULL)`,
    [first],
  );
  await pool.query(
    `INSERT INTO host_badges (user_id, url, badge_token)
     VALUES ($1, 'https://a.example.test/', 'badge-token-one')`,
    [first],
  );
  await pool.query(
    `INSERT INTO github_connections
       (user_id, github_user_id, github_username, access_token_encrypted, selected_repos)
     VALUES ($1, 11, 'one', 'cipher', '[]'),
            ($2, 22, 'two', 'cipher', '["a/b"]')`,
    [first, second],
  );
  await pool.query(
    `INSERT INTO api_keys (user_id, key_hash, key_prefix, scopes)
     VALUES ($1, 'hash-one', 'vr_one', '["scan:read","scan:write"]'),
            ($1, 'hash-two', 'vr_two', '[]'),
            ($1, 'hash-three', 'vr_thr', NULL)`,
    [first],
  );
  await pool.query(
    `INSERT INTO ai_conversations (session_id, user_id, messages)
     VALUES ($1, $3, '[{"role":"user","content":"hi"}]'),
            ($2, $3, '[]')`,
    [randomUUID(), randomUUID(), first],
  );
}

describeIntegration("db:create clones a 3.x database", () => {
  beforeAll(async () => {
    const url = new URL(process.env.INTEGRATION_DATABASE_URL as string);
    const base =
      decodeURIComponent(url.pathname.replace(/^\//, "")) || "postgres";
    admin = new Client({ connectionString: url.toString(), ssl });
    await admin.connect();

    source = await createScratch(url, base, "copy_src");
    target = await createScratch(url, base, "copy_dst");
    await buildSchema(source);
    await buildSchema(target);
    await seedSource(source);

    const summary = await getDatabaseSummary(source);
    const plan = planTableCopy({
      sourceTables: summary.tables,
      targetTables: summary.tables,
      counts: summary.counts as Record<string, number>,
      fkEdges: await getForeignKeys(target),
    });
    const copied: { table: string; count: number }[] = [];
    for (const { table, count } of plan.copy) {
      if (await copyTableData(source, target, table, count)) {
        copied.push({ table, count });
      } else {
        refused.push(table);
      }
    }
    copiedTables = copied.map((c) => c.table);
    shortfalls = await verifyCopiedCounts(source, target, copied);
  }, 180_000);

  afterAll(async () => {
    await source?.end().catch(() => {});
    await target?.end().catch(() => {});
    for (const name of scratchNames) {
      await admin
        ?.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
        .catch(() => {});
    }
    await admin?.end().catch(() => {});
  }, 60_000);

  const db = (pool: Pool | undefined) => pool as Pool;

  async function rows(pool: Pool | undefined, sql: string) {
    return (await db(pool).query(sql)).rows;
  }

  it("copies every seeded table, with nothing refused and nothing short", () => {
    expect(refused).toEqual([]);
    expect(copiedTables).toEqual(
      expect.arrayContaining([
        "users",
        "scan_history",
        "host_badges",
        "github_connections",
        "api_keys",
        "ai_conversations",
      ]),
    );
    expect(shortfalls).toEqual([]);
  });

  it.each([
    ["scan_history", 2],
    ["host_badges", 1],
    ["github_connections", 2],
    ["api_keys", 3],
    ["ai_conversations", 2],
  ])("%s has the same rows in the target", async (table, expected) => {
    const [row] = await rows(target, `SELECT COUNT(*)::int AS n FROM ${table}`);
    expect(row.n).toBe(expected);
  });

  it("recomputes generated hashes from the tokens it copied", async () => {
    const [scan] = await rows(
      target,
      `SELECT share_token_hash, encode(sha256('share-token-one'::bytea), 'hex') AS expected
       FROM scan_history WHERE share_token = 'share-token-one'`,
    );
    expect(scan.share_token_hash).toBe(scan.expected);
    const [badge] = await rows(
      target,
      `SELECT badge_token_hash, encode(sha256('badge-token-one'::bytea), 'hex') AS expected
       FROM host_badges`,
    );
    expect(badge.badge_token_hash).toBe(badge.expected);
  });

  it.each([
    ["github_connections", "selected_repos", "github_user_id"],
    ["api_keys", "scopes", "key_hash"],
    ["ai_conversations", "messages", "jsonb_typeof(messages), id"],
    ["scan_history", "findings", "url"],
  ])(
    "%s.%s keeps its JSON exactly, arrays included",
    async (table, column, order) => {
      const query = `SELECT ${column}::text AS doc, jsonb_typeof(${column}) AS kind
                     FROM ${table} ORDER BY ${order}`;
      const before = await rows(source, query);
      expect(before.length).toBeGreaterThan(0);
      expect(await rows(target, query)).toEqual(before);
    },
  );

  it("clones a v1 scan_history with a renamed column and missing NOT NULL ones", async () => {
    const url = new URL(process.env.INTEGRATION_DATABASE_URL as string);
    const base =
      decodeURIComponent(url.pathname.replace(/^\//, "")) || "postgres";
    const v1 = await createScratch(url, base, "copy_v1");
    const clone = await createScratch(url, base, "copy_v1_dst");
    try {
      await buildSchema(v1);
      await buildSchema(clone);
      await v1.query(
        "ALTER TABLE scan_history RENAME COLUMN findings TO results",
      );
      await v1.query(
        "ALTER TABLE scan_history DROP COLUMN summary, DROP COLUMN source",
      );
      for (const pool of [v1, clone]) {
        await pool.query(
          `INSERT INTO users (id, email, password_hash)
           VALUES (7, 'v1@example.test', 'not-a-real-hash')`,
        );
      }
      await v1.query(
        `INSERT INTO scan_history (user_id, url, results)
         VALUES (7, 'https://v1.example.test/', '[{"id":"x"}]')`,
      );

      expect(await copyTableData(v1, clone, "scan_history", 1)).toBe(true);

      const copied = await clone.query(
        `SELECT findings::text AS findings, summary::text AS summary, source
         FROM scan_history`,
      );
      expect(copied.rows).toEqual([
        { findings: '[{"id": "x"}]', summary: "{}", source: "web" },
      ]);
    } finally {
      await v1.end().catch(() => {});
      await clone.end().catch(() => {});
    }
  }, 120_000);

  it("does not collapse a JSON null into SQL NULL", async () => {
    const query = `SELECT response_headers IS NULL AS sql_null,
                          jsonb_typeof(response_headers) AS kind
                   FROM scan_history ORDER BY url`;
    expect(await rows(target, query)).toEqual([
      { sql_null: false, kind: "null" },
      { sql_null: true, kind: null },
    ]);
  });

  // The triage tables came across as they were, so a source that had already
  // carried its triage over to the new finding ids must not have the clone do
  // it again: a second pass copies legacy statuses back over findings that
  // were reopened since (carryOverLegacyTriage in lib/database/boot/backfills.ts).
  it("keeps the record that the source already carried its triage over", async () => {
    for (const pool of [source, target]) {
      await db(pool).query(
        `INSERT INTO vulnradar_schema_meta (id, schema_version, app_version)
         VALUES (1, '3.0.0', '4.0.0')
         ON CONFLICT (id) DO NOTHING`,
      );
    }
    await db(source).query(
      `UPDATE vulnradar_schema_meta
          SET legacy_triage_done_at = '2026-11-14T22:18:45.123456Z'
        WHERE id = 1`,
    );

    await expect(carryLegacyTriageMark(source, target)).resolves.toBe(true);

    const [row] = await rows(
      target,
      `SELECT legacy_triage_done_at = '2026-11-14T22:18:45.123456Z'::timestamptz AS same
         FROM vulnradar_schema_meta WHERE id = 1`,
    );
    expect(row.same).toBe(true);
  });
});

/**
 * Cloning the sandbox database beta_v3 for the 4.0.0 preview lost 3 support
 * replies and 2 team memberships. The tables existed in the new database, but
 * the list the copy was planned against held only the first CREATE TABLE of
 * each schema step, so team_members, team_invites, support_ticket_messages and
 * support_ticket_shares were "not in the target schema" and skipped with a
 * warning, while the dry run had promised to copy them.
 */
describeIntegration(
  "db:create copies every table of a multi-table step",
  () => {
    let src: Pool | undefined;
    let dst: Pool | undefined;
    let srcName = "";
    let url: URL;

    const urlOf = (name: string) => {
      const at = new URL(url);
      at.pathname = `/${name}`;
      return at.toString();
    };
    const SEEDED: Record<string, number> = {
      team_members: 2,
      team_invites: 1,
      support_ticket_messages: 3,
      support_ticket_shares: 1,
    };

    async function seedTeamsAndTickets(pool: Pool): Promise<void> {
      const users = await pool.query<{ id: number }>(
        `INSERT INTO users (email, password_hash)
       VALUES ('owner@example.test', 'not-a-real-hash'),
              ('member@example.test', 'not-a-real-hash')
       RETURNING id`,
      );
      const [owner, member] = users.rows.map((r) => r.id);
      const team = await pool.query<{ id: number }>(
        `INSERT INTO teams (name, slug, owner_id) VALUES ('Team', 'team', $1)
       RETURNING id`,
        [owner],
      );
      const teamId = team.rows[0].id;
      await pool.query(
        `INSERT INTO team_members (team_id, user_id, role)
       VALUES ($1, $2, 'owner'), ($1, $3, 'viewer')`,
        [teamId, owner, member],
      );
      await pool.query(
        `INSERT INTO team_invites (team_id, email, token, invited_by, expires_at)
       VALUES ($1, 'invitee@example.test', 'invite-token-one', $2, NOW() + INTERVAL '7 days')`,
        [teamId, owner],
      );
      const ticket = await pool.query<{ id: number }>(
        `INSERT INTO support_tickets (user_id, subject) VALUES ($1, 'Help')
       RETURNING id`,
        [owner],
      );
      const ticketId = ticket.rows[0].id;
      await pool.query(
        `INSERT INTO support_ticket_messages (ticket_id, author_user_id, is_staff, body)
       VALUES ($1, $2, false, 'one'), ($1, $2, true, 'two'), ($1, $2, false, 'three')`,
        [ticketId, owner],
      );
      await pool.query(
        `INSERT INTO support_ticket_shares (ticket_id, shared_with_user_id, shared_by_user_id)
       VALUES ($1, $2, $3)`,
        [ticketId, member, owner],
      );
    }

    async function countsIn(pool: Pool): Promise<Record<string, number>> {
      const out: Record<string, number> = {};
      for (const table of Object.keys(SEEDED)) {
        const { rows } = await pool.query<{ n: number }>(
          `SELECT COUNT(*)::int AS n FROM ${table}`,
        );
        out[table] = rows[0].n;
      }
      return out;
    }

    beforeAll(async () => {
      url = new URL(process.env.INTEGRATION_DATABASE_URL as string);
      const base =
        decodeURIComponent(url.pathname.replace(/^\//, "")) || "postgres";
      admin = new Client({ connectionString: url.toString(), ssl });
      await admin.connect();

      src = await createScratch(url, base, "multi_src");
      srcName = scratchNames.at(-1) as string;
      dst = await createScratch(url, base, "multi_dst");
      await buildSchema(src);
      await buildSchema(dst);
      await seedTeamsAndTickets(src);
    }, 180_000);

    afterAll(async () => {
      await src?.end().catch(() => {});
      await dst?.end().catch(() => {});
      for (const name of scratchNames) {
        await admin
          ?.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
          .catch(() => {});
      }
      await admin?.end().catch(() => {});
    }, 60_000);

    it("plans against the new database's own tables and finds every row in the target", async () => {
      const source = await getDatabaseSummary(src as Pool);
      const plan = await planCloneCopy(
        source,
        dst as Pool,
        await getForeignKeys(dst as Pool),
      );

      expect(plan.missingInTarget).toEqual([]);
      const copied: { table: string; count: number }[] = [];
      for (const { table, count } of plan.copy) {
        expect(await copyTableData(src, dst, table, count)).toBe(true);
        copied.push({ table, count });
      }
      expect(copied.map((c) => c.table)).toEqual(
        expect.arrayContaining(Object.keys(SEEDED)),
      );
      expect(await verifyCopiedCounts(src, dst, copied)).toEqual([]);
      expect(await countsIn(dst as Pool)).toEqual(SEEDED);
    });

    it("lists in the dry run exactly the tables the real run creates", async () => {
      const promised = schemaTableNames(bootSchemaStatements()).filter(
        (t: string) => t !== META_TABLE,
      );
      const created = (await getExistingTables(dst as Pool)).filter(
        (t: string) => t !== META_TABLE,
      );
      expect([...promised].sort()).toEqual([...created].sort());
    });

    it("names the new database from --target when nothing can be asked, and copies into it", async () => {
      const name = `${srcName}_target`;
      scratchNames.push(name);
      const script = fileURLToPath(
        new URL(
          "../../scripts/create-fresh-db/create-fresh-db.mjs",
          import.meta.url,
        ),
      );

      // No terminal and --yes: every prompt takes its default, which used to
      // mean the name was always <source>_v<major>.
      const result = await run(
        process.execPath,
        [script, "--yes", "--target", name],
        {
          env: {
            ...process.env,
            DATABASE_URL: urlOf(srcName),
            DATABASE_SSL: process.env.INTEGRATION_DATABASE_SSL ?? "false",
          },
          timeout: 170_000,
          maxBuffer: 16 * 1024 * 1024,
        },
      );
      expect(result.stdout).toContain(`Created database: ${name}`);

      const clone = new Pool({ connectionString: urlOf(name), ssl, max: 1 });
      clone.on("error", () => {});
      try {
        expect(await countsIn(clone)).toEqual(SEEDED);
        const meta = await clone.query(
          "SELECT schema_version FROM vulnradar_schema_meta WHERE id = 1",
        );
        expect(meta.rows).toHaveLength(1);
      } finally {
        await clone.end().catch(() => {});
      }
    }, 180_000);
  },
);
