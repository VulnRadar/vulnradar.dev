import { describe, it, expect, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { bootSchemaStatements } from "../../../scripts/_lib/_lib.schema-parity.mjs";
import {
  newDatabaseNameProblem,
  targetDatabasePlan,
  planCloneCopy,
  schemaTableNames,
} from "../../../scripts/create-fresh-db/copy-table-data.mjs";

/**
 * Which tables `npm run db:create` believes the new database has, and what it
 * may be called.
 *
 * Cloning the sandbox database for the 4.0.0 preview lost three support
 * replies and two team memberships: the table list the copy was planned
 * against held only the first CREATE TABLE of each schema step, so every
 * table after it was "not in the target schema" and its rows were left
 * behind. tests/integration/db-create-copy.test.ts proves the fix against a
 * real database; this pins the parts that need none.
 */

const SCRIPT = fileURLToPath(
  new URL(
    "../../../scripts/create-fresh-db/create-fresh-db.mjs",
    import.meta.url,
  ),
);

describe("schemaTableNames", () => {
  it("lists every table a multi-table step creates, not only the first", () => {
    expect(
      schemaTableNames([
        `CREATE TABLE IF NOT EXISTS email_verification_tokens (id SERIAL);
         CREATE TABLE IF NOT EXISTS email_2fa_codes (id SERIAL);
         CREATE TABLE IF NOT EXISTS billing_verification_codes (id SERIAL);`,
      ]),
    ).toEqual([
      "email_verification_tokens",
      "email_2fa_codes",
      "billing_verification_codes",
    ]);
  });

  it("does not read a comment as a table", () => {
    expect(
      schemaTableNames([
        `-- created by the CREATE TABLE above
         /* CREATE TABLE IF NOT EXISTS for the record */
         CREATE TABLE teams (id SERIAL)`,
      ]),
    ).toEqual(["teams"]);
  });

  it("takes a table a later statement drops back out", () => {
    expect(
      schemaTableNames([
        "CREATE TABLE scan_credentials (id SERIAL)",
        "CREATE TABLE users (id SERIAL)",
        "DROP TABLE IF EXISTS scan_credentials CASCADE",
      ]),
    ).toEqual(["users"]);
  });

  it("finds the tables the clone of beta_v3 lost in the live schema", () => {
    const names = schemaTableNames(bootSchemaStatements());
    expect(names).toEqual(
      expect.arrayContaining([
        "email_verification_tokens",
        "email_2fa_codes",
        "billing_verification_codes",
        "team_members",
        "team_invites",
        "support_ticket_messages",
        "support_ticket_shares",
      ]),
    );
    expect(names).not.toContain("above");
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("planCloneCopy", () => {
  it("plans against the tables the new database reports, not a parse", async () => {
    const target = {
      query: vi.fn(async () => ({
        rows: [{ table_name: "teams" }, { table_name: "team_members" }],
      })),
    };

    const plan = await planCloneCopy(
      {
        tables: ["teams", "team_members", "legacy_widgets"],
        counts: { teams: 1, team_members: 2, legacy_widgets: 3 },
      },
      target,
    );

    expect(plan.copy.map((c: { table: string }) => c.table)).toEqual([
      "team_members",
      "teams",
    ]);
    expect(plan.missingInTarget).toEqual([
      { table: "legacy_widgets", count: 3 },
    ]);
  });
});

describe("newDatabaseNameProblem", () => {
  it.each(["beta_v4", "_preview", "vulnradar-4-0-0", "a".repeat(63)])(
    "accepts %s",
    (name) => {
      expect(newDatabaseNameProblem(name, "beta_v3")).toBeNull();
    },
  );

  it.each([
    ["an empty name", ""],
    [
      "a quote, which would end the quoted identifier",
      'x"; DROP DATABASE y; --',
    ],
    ["a leading digit", "4preview"],
    ["a space", "beta v4"],
    ["more than 63 characters", "a".repeat(64)],
  ])("refuses %s", (_why, name) => {
    expect(newDatabaseNameProblem(name, "beta_v3")).not.toBeNull();
  });

  it("refuses the source's own name", () => {
    expect(newDatabaseNameProblem("beta_v3", "beta_v3")).toMatch(
      /same as the source/,
    );
  });
});

describe("db:create --target", () => {
  // The flag is checked before anything connects, so these need no database.
  function run(...args: string[]) {
    return spawnSync(process.execPath, [SCRIPT, ...args], {
      encoding: "utf8",
      env: { ...process.env, DATABASE_URL: "" },
      timeout: 30_000,
    });
  }

  it("refuses a name it could not safely quote, before connecting", () => {
    const result = run("--target", "bad name");
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toContain(
      "not a usable database name",
    );
  });

  it("refuses --target with no name", () => {
    const result = run("--target");
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toContain("needs a name");
  });

  it("lists --target in its help", () => {
    const result = run("--help");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("--target <name>");
  });
});

describe("targetDatabasePlan", () => {
  const base = { source: "production_v3", replaceTarget: false };

  it("creates a target that does not exist", () => {
    expect(
      targetDatabasePlan({ ...base, target: "production_v4", exists: false }),
    ).toEqual({ action: "create" });
  });

  it("refuses an existing target without --replace-target", () => {
    const plan = targetDatabasePlan({
      ...base,
      target: "production_v4",
      exists: true,
    });
    expect(plan.action).toBe("refuse");
    expect(plan).toMatchObject({
      reason: expect.stringMatching(/--replace-target/),
    });
  });

  it("replaces an existing target only with --replace-target", () => {
    expect(
      targetDatabasePlan({
        ...base,
        target: "production_v4",
        exists: true,
        replaceTarget: true,
      }),
    ).toEqual({ action: "replace" });
  });

  it("refuses the source as the target, whatever the flags", () => {
    for (const replaceTarget of [false, true]) {
      for (const exists of [false, true]) {
        expect(
          targetDatabasePlan({
            source: "production_v3",
            target: "production_v3",
            exists,
            replaceTarget,
          }).action,
        ).toBe("refuse");
      }
    }
  });
});
