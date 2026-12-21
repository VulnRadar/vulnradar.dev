#!/usr/bin/env node

/**
 * VulnRadar — Safe Database Migration (Side-by-Side)
 *
 * Creates a NEW database at a chosen schema version, then optionally copies
 * data from the original database. The original database is never modified.
 *
 *   1. Lets you pick which schema version to start with (v1, v2, or v3).
 *   2. Lets you pick which database to copy FROM (or skip the copy).
 *   3. Asks for a name for the NEW database (or takes --target).
 *   4. Creates the target database via the admin connection.
 *   5. Applies the schema for the chosen version.
 *   6. Seeds default badges (v2 only).
 *   7. Optionally copies user data table-by-table. The set is derived from
 *      what the two databases actually contain, not from a list in this
 *      file: everything the source and the target both have is copied, in
 *      foreign-key order. Transient data is skipped and named on screen; a
 *      source table with rows the target schema lacks stops the run.
 *      Pre-4.0 values the current schema refuses (old plan ids, a 'failed'
 *      domain) are converted with the migration's own mapping. Any row the
 *      new database still refuses, or a count that does not match, stops the
 *      run with exit 1, and the new database has to be dropped and the run
 *      repeated. Only rows already orphaned in the source are skipped, listed.
 *   8. Writes the meta row so the migrator sees the new schema version.
 *
 * Usage:
 *   node scripts/create-fresh-db/create-fresh-db.mjs                 # interactive (full flow)
 *   node scripts/create-fresh-db/create-fresh-db.mjs --dry-run       # preview only, no DB changes
 *   node scripts/create-fresh-db/create-fresh-db.mjs --target <name> # name the new database
 *
 * Requires DATABASE_URL in the environment, .env.local or .env.
 */

import { resolve } from "node:path";
import pg from "pg";
import {
  c,
  log,
  info,
  success,
  warn,
  error,
  banner,
  section,
  loadEnv,
  ask,
  askYesNo,
  getProjectMeta,
  createPool,
  connect,
  parseDbUrl,
  formatDbHost,
  buildConnectionString,
  chooseDatabase,
  getDatabaseSummary,
  confirmIntro,
  requireDatabaseUrl,
} from "../_lib/_lib.mjs";
import { repairAllSequences } from "../migrate/_runner.mjs";
import { VERSIONS } from "../migrate/_registry.mjs";
import {
  readSchemaStatements,
  bootSchemaStatements,
  moduleStepStatements,
} from "../_lib/_lib.schema-parity.mjs";
import { pgPoolOptions } from "../_lib/_lib.db.mjs";
import { getForeignKeys } from "../_lib/_lib.schema-introspect.mjs";
import { planTableCopy } from "../_lib/_lib.table-copy.mjs";
import {
  carryLegacyTriageMark,
  CopyRefusedError,
  copyTableData,
  newDatabaseNameProblem,
  targetDatabasePlan,
  planCloneCopy,
  schemaTableNames,
  verifyCopiedCounts,
} from "./copy-table-data.mjs";
import {
  applySchema,
  META_TABLE_SQL,
} from "../../lib/database/schema/index.mjs";
import { DEFAULT_BADGES_SQL } from "../../lib/database/schema/seeds.mjs";

const SCHEMAS_DIR = resolve(import.meta.dirname, "schemas");

// Set by --dry-run (preview). The schema version is always picked
// interactively; see the flag loop in main().
let DRY_RUN = false;

// Where each known schema version comes from.
//
// Older versions are frozen snapshots in schemas/, read as text and replayed
// statement by statement. They are historical artefacts; nothing executes
// them but this script.
//
// The NEWEST version has no file: it is lib/database/schema, the same ordered
// step array instrumentation.ts's register() runs at boot, executed here
// through the same applySchema(). That is the whole point. This script used to
// rebuild the newest schema by reading instrumentation.ts as TEXT, which
// cannot resolve a template literal whose table name comes from a loop
// variable, so a database built here was silently missing four ON DELETE SET
// NULL foreign keys, six CHECK constraints and seven updated_at triggers, and
// nothing compared the two results.
//
// When a new schema version ships: freeze the current schema into
// schemas/instrumentation-v<old>.ts, then add the previous "newest" entry
// here pointing at that snapshot.
const SCHEMA_SOURCES = {
  "1.0.0": { snapshot: resolve(SCHEMAS_DIR, "instrumentation-v1.ts") },
  "2.0.0": { snapshot: resolve(SCHEMAS_DIR, "instrumentation-v2.ts") },
  "3.0.0": { snapshot: null },
};
const KNOWN_VERSIONS = Object.keys(SCHEMA_SOURCES);
const LATEST_VERSION = KNOWN_VERSIONS[KNOWN_VERSIONS.length - 1];

/** What to show an operator as the source of a version's schema. */
function schemaSourceLabel(version) {
  const snapshot = SCHEMA_SOURCES[version]?.snapshot;
  return snapshot ? snapshot.split(/[\\/]/).pop() : "lib/database/schema";
}

// AUDIT-013 migrate-02: there used to be a hardcoded 30-entry
// MIGRATE_TABLES list here, and it drove BOTH the copy loop and the plan
// shown to the operator. 33 of the 63 app tables were not in it, so they
// were never copied and never mentioned: cloning production silently lost
// system_settings, access_rules, webhooks, host_badges, support_tickets
// and thirty more. The copy set is now derived (source tables that the
// target also has) by scripts/_lib/_lib.table-copy.mjs, ordered from the
// target's real foreign keys, and everything skipped is named on screen.
// The only list left is TRANSIENT_TABLES, in that module.

// ── Step 2: apply schema to the new database ────────────────────────────────

/**
 * Count and announce what a batch of executed statements produced. Shared by
 * the two paths below so the operator sees the same summary either way.
 */
function tallyStatements(statements, tally) {
  for (const stmt of statements) {
    const upper = stmt.toUpperCase();
    const created = schemaTableNames([stmt]);
    if (created.length > 0) {
      for (const name of created) success(`  Created table: ${name}`);
      tally.tables += created.length;
    } else if (/CREATE\s+(?:UNIQUE\s+)?INDEX/.test(upper)) {
      // A CREATE UNIQUE INDEX statement's uppercased text doesn't contain the
      // literal substring "CREATE INDEX" (UNIQUE sits in between), so a plain
      // .includes() check here silently undercounts the summary.
      tally.indexes++;
    }
  }
}

async function applySchemaToNewPool(newPool, version) {
  const source = SCHEMA_SOURCES[version];
  if (!source) {
    error(`No schema source registered for version ${version}.`);
    return { tables: 0, indexes: 0 };
  }
  const tally = { tables: 0, indexes: 0 };

  if (source.snapshot === null) {
    // The live schema. Same module, same ordered steps, same guards
    // instrumentation.ts's register() runs at boot, so a database created
    // here and a database created by `docker compose up` cannot disagree:
    // there is only one list, and both execute it.
    await applySchema(newPool, {
      onApplied: (_step, queries) => tallyStatements(queries, tally),
      // Three steps' DDL is owned by a TypeScript helper module (see
      // moduleStepStatements). This script is plain Node and cannot import
      // TypeScript, so it runs the same statements read out of the same file.
      runModuleStep: async (step) => {
        const statements = moduleStepStatements(step);
        for (const stmt of statements) await newPool.query(stmt);
        return statements;
      },
      onWarn: (step, err) => {
        warn(`  ${step.id}: ${String(err.message ?? err).slice(0, 80)}`);
      },
    });
    log(`  ${c.dim}${tally.indexes} index(es) created${c.reset}`);
    return tally;
  }

  // A frozen snapshot of an older version: text, replayed exactly as frozen.
  let statements;
  try {
    statements = readSchemaStatements(source.snapshot);
  } catch (err) {
    error(
      `Failed to read the v${version} snapshot (${source.snapshot}): ${err.message}`,
    );
    return tally;
  }

  // A snapshot also carries the read-only `pool.query` calls its boot path
  // made (the startup schema-version check, a couple of one-off integrity
  // checks, the sequence-repair introspection). None are schema-mutating,
  // none make sense run out of order against a database with no rows yet, and
  // running them only produces noisy, confusing warnings. Applying a schema
  // means CREATE/ALTER/DROP/INSERT; a bare SELECT never is.
  for (const stmt of statements.filter((s) => !/^\s*SELECT\b/i.test(s))) {
    try {
      await newPool.query(stmt);
      tallyStatements([stmt], tally);
    } catch (err) {
      if (!err.message.includes("already exists")) {
        warn(`  ${err.message.slice(0, 80)}`);
      }
    }
  }
  log(`  ${c.dim}${tally.indexes} index(es) created${c.reset}`);
  return tally;
}

/**
 * Write the initial meta row so the migrator sees the new database at
 * the chosen schema version. Replaces any existing row (idempotent).
 *
 * app_version is the version of THIS tree, not the source's, even when a
 * 3.x database is copied by 4.0.0. The column records which app's schema
 * built the database, and the data's origin is not part of that. The boot
 * never reads it (ensureSchemaVersion checks schema_version alone, and
 * boot.started takes the previous version from the audit log); db:migrate
 * reads it in assessSameVersionRun as "this database should already have
 * everything app vX's schema creates". Here this tree's schema steps just ran,
 * so that is true. Recording the source's older version would turn a step that
 * warned during this run into "pending the next boot" instead of the
 * incomplete database it is.
 */
async function writeInitialMetaRow(newPool, schemaVersion, appVersion) {
  try {
    // Same DDL the boot path uses, imported rather than retyped: this table
    // used to be written out by hand in three separate places.
    await newPool.query(META_TABLE_SQL);
    await newPool.query(
      `INSERT INTO vulnradar_schema_meta (id, schema_version, app_version, applied_at)
       VALUES (1, $1, $2, NOW())
       ON CONFLICT (id) DO UPDATE
         SET schema_version = EXCLUDED.schema_version,
             app_version     = EXCLUDED.app_version,
             applied_at      = EXCLUDED.applied_at`,
      [schemaVersion, appVersion],
    );
    success(
      `  Wrote meta row: schema_version=${schemaVersion}, app_version=${appVersion}`,
    );
  } catch (err) {
    warn(`  Could not write meta row: ${err.message}`);
  }
}

async function seedDefaultBadges(newPool) {
  info("Seeding default badges...");
  try {
    // Imported, not retyped. This function used to carry its own six-badge
    // list while the boot path seeded eight, and the four names they shared
    // disagreed on icon, colour and priority: a cloned database rendered
    // different badges than the same database booted.
    await newPool.query(DEFAULT_BADGES_SQL);
    success("  Seeded default badges");
  } catch (err) {
    warn(`  Could not seed badges: ${err.message}`);
  }
}

/**
 * Read the target database's foreign keys so the copy inserts parents
 * before children. The TARGET's constraints are the ones that matter: that
 * is where the rows land. Best-effort -- if introspection fails the copy
 * still runs, just in alphabetical order, and any resulting FK violation
 * is reported per row by copyTableData.
 */
async function readTargetForeignKeys(newPool) {
  try {
    return await getForeignKeys(newPool);
  } catch (err) {
    warn(
      `Could not read foreign keys from the target (copy order will be alphabetical): ${err.message}`,
    );
    return [];
  }
}

/**
 * Copy every planned table, then check the counts, and return why the copy
 * cannot be trusted (an empty list when it can). The check runs before
 * "Data migration complete" is printed, so that line is never followed by a
 * list of tables that came up short, as it was when production was cloned for
 * 4.0 and 42 tables were short.
 *
 * Into the current schema each row is converted off its pre-4.0 values first
 * (copyTableData). A row the new database refuses for any other reason stops
 * the copy at that table: carrying on only produces the children that row
 * takes down with it. A row already orphaned in the source is the one skip
 * allowed, and every one is listed.
 */
async function migrateData(originalPool, newPool, plan, { remapLegacyValues }) {
  info(`Transferring data from source to target...`);
  log("");

  const copied = [];
  const refused = [];
  const orphans = new Map();
  const problems = [];
  for (const { table, count } of plan.copy) {
    let ok;
    try {
      ok = await copyTableData(originalPool, newPool, table, count, {
        remapLegacyValues,
        orphans,
      });
    } catch (err) {
      problems.push(
        err instanceof CopyRefusedError
          ? `${err.table}: ${err.refusals.length} row(s) refused by the new database (listed above). Nothing after ${err.table} was copied.`
          : `${table}: ${err.message}. Nothing after ${table} was copied.`,
      );
      break;
    }
    if (ok) {
      copied.push({ table, count, skipped: orphans.get(table)?.length ?? 0 });
    } else refused.push({ table, count });
  }

  // AUDIT-013 migrate-02: the old version reported nothing about what it
  // had not copied, so 33 tables' worth of loss was invisible both before
  // and after. Every skipped table is named here with the reason.
  if (refused.length > 0) {
    log("");
    for (const { table, count } of refused) {
      error(
        `  ${c.bold}${table}${c.reset} ${c.dim}(${count} source rows)${c.reset}: NOT copied: the target has a NOT NULL column with no default that the source cannot supply`,
      );
    }
    problems.push(
      `${refused.length} table(s) could not be copied at all: ${refused.map((r) => r.table).join(", ")}`,
    );
  }
  if (plan.transient.length > 0) {
    log("");
    info("Deliberately not copied (transient data):");
    for (const { table, count, reason } of plan.transient) {
      log(
        `    ${c.dim}-${c.reset} ${c.bold}${table}${c.reset} ${c.dim}(${count} source rows): ${reason}${c.reset}`,
      );
    }
  }
  if (orphans.size > 0) {
    log("");
    warn(
      "Skipped because they were already orphaned in the source (their parent row does not exist there, which a NOT VALID foreign key allowed):",
    );
    for (const [table, rows] of orphans) {
      warn(`    ${c.bold}${table}${c.reset}: ${rows.length} row(s)`);
    }
  }

  // Count-for-count and type-for-type. copyTableData stops on a refused row,
  // but only this catches data lost without an error.
  if (problems.length === 0) {
    const shortfalls = await verifyCopiedCounts(originalPool, newPool, copied);
    if (shortfalls.length > 0) {
      log("");
      error(
        `${shortfalls.length} table(s) or JSON column(s) have fewer rows in the new database than in the source:`,
      );
      for (const s of shortfalls) {
        log(
          `    ${c.red}!${c.reset} ${c.bold}${s.table}${c.reset}  ${c.dim}source ${s.expected}, target ${s.got}${c.reset}`,
        );
      }
      problems.push(
        `${shortfalls.length} table(s) or JSON column(s) came up short (listed above)`,
      );
    }
  }

  log("");
  if (problems.length === 0) success("Data migration complete.");
  return { copied, orphans, problems };
}

/**
 * Stop a run whose copy cannot be trusted. The new database is left in place
 * (dropping it would destroy the evidence), and the operator is told plainly
 * that it has to be dropped and the run repeated: nothing in it is safe to cut
 * over to.
 */
async function failCopy(problems, newDbName, sourceName, pools) {
  log("");
  error(`The copy did not complete. ${newDbName} is INCOMPLETE.`);
  log("");
  log(`  ${c.bold}Summary:${c.reset}`);
  for (const p of problems) log(`    ${c.red}!${c.reset} ${p}`);
  log("");
  log(`  ${c.bold}What to do:${c.reset}`);
  log(
    `    1. Do NOT point DATABASE_URL at ${c.bold}${newDbName}${c.reset}. Drop it: ${c.bold}DROP DATABASE "${newDbName}";${c.reset}`,
  );
  log(`    2. Fix the cause named above.`);
  log(`    3. Run this command again.`);
  log(
    `    The source database ${c.bold}${sourceName}${c.reset} was not modified.`,
  );
  log("");
  for (const pool of pools) await pool.end();
  process.exit(1);
}

/** Why a copy stops: the source tables with rows the new schema lacks. */
function missingTablesMessage(missing, targetVersion) {
  const list = missing
    .map(({ table, count }) => `${table} (${count} rows)`)
    .join(", ");
  return `Stopping: ${missing.length} source table(s) with rows do not exist in the v${targetVersion} schema, so their rows would be lost: ${list}. Nothing was copied. Pick a schema version that has these tables, or, if their rows are safe to leave behind, add them to TRANSIENT_TABLES in scripts/_lib/_lib.table-copy.mjs with the reason.`;
}

/**
 * Show a clear data-migration plan before the operator approves it: what
 * transfers, what is deliberately skipped and why, and what cannot be
 * transferred at all.
 */
function showDataMigrationPlan(plan) {
  log("");
  log(`  ${c.bold}Data migration plan:${c.reset}`);
  log("");
  if (
    plan.copy.length === 0 &&
    plan.transient.length === 0 &&
    plan.missingInTarget.length === 0
  ) {
    log(`    ${c.dim}(no data to migrate)${c.reset}`);
    log("");
    return;
  }
  for (const { table, count } of plan.copy) {
    log(
      `    ${c.green}✓${c.reset} ${c.bold}${table}${c.reset}  ${c.dim}(${count} row${count === 1 ? "" : "s"})${c.reset}`,
    );
  }
  for (const { table, count, reason } of plan.transient) {
    log(
      `    ${c.dim}-${c.reset} ${c.bold}${table}${c.reset}  ${c.dim}(${count} row${count === 1 ? "" : "s"})  skipped: ${reason}${c.reset}`,
    );
  }
  for (const { table, count } of plan.missingInTarget) {
    log(
      `    ${c.red}✗${c.reset} ${c.bold}${table}${c.reset}  ${c.dim}(${count} row${count === 1 ? "" : "s"})${c.reset}  ${c.red}table not in target schema${c.reset}`,
    );
  }
  if (plan.cycles.length > 0) {
    log("");
    warn(
      `  Foreign keys form a cycle between ${plan.cycles.join(", ")}; those are copied last and individual rows may be skipped on a FK violation.`,
    );
  }
  if (plan.unaccounted.length > 0) {
    log("");
    error(
      `  ${plan.unaccounted.length} source table(s) could not be classified and would be silently dropped: ${plan.unaccounted.join(", ")}. This is a bug in scripts/_lib/_lib.table-copy.mjs; do not proceed.`,
    );
  }
  log("");
}

// ── Main ───────────────────────────────────────────────────────────────────
async function main() {
  const meta = getProjectMeta();

  // Args. The version is always picked interactively (no --version flag on
  // purpose; the user wanted a simple command surface). --target names the
  // new database, which is the one answer non-interactive mode (no terminal,
  // or --yes) cannot otherwise give: there every prompt takes its default.
  const args = process.argv.slice(2);
  let targetVersion = null;
  let targetName = null;
  let replaceTarget = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--dry-run" || a === "-n") {
      DRY_RUN = true;
    } else if (a === "--replace-target") {
      replaceTarget = true;
    } else if (a === "--yes") {
      // Read by _lib.prompts.mjs's NON_INTERACTIVE; accepted here so it is
      // not refused as unknown.
    } else if (a === "--target" || a.startsWith("--target=")) {
      targetName = a === "--target" ? (args[++i] ?? "") : a.slice(9);
      const problem = newDatabaseNameProblem(targetName);
      if (problem) {
        error(problem);
        process.exit(1);
      }
    } else if (a === "--help" || a === "-h") {
      log(`
VulnRadar: Safe Database Migration (Side-by-Side)

Usage:
  node scripts/create-fresh-db/create-fresh-db.mjs                 # interactive (full flow)
  node scripts/create-fresh-db/create-fresh-db.mjs --dry-run       # preview only, no DB changes
  node scripts/create-fresh-db/create-fresh-db.mjs --target <name> # name the new database
  node scripts/create-fresh-db/create-fresh-db.mjs --yes           # take every default, no prompts
  node scripts/create-fresh-db/create-fresh-db.mjs --replace-target # drop and recreate a target that exists

An existing target database is refused unless --replace-target is passed, and
the target can never be the source database.

The script will ask which schema version to start at (1.0.0, 2.0.0, or 3.0.0).
Without --target the new database is named <source>_v<major>.
`);
      process.exit(0);
    } else {
      error(
        `Unknown flag: ${a}. Only --dry-run, --target, --replace-target, --yes and --help are supported.`,
      );
      process.exit(1);
    }
  }

  loadEnv();
  requireDatabaseUrl();

  const sourceParsed = parseDbUrl(process.env.DATABASE_URL);
  if (!sourceParsed) {
    error(
      "Could not parse DATABASE_URL. Make sure it's a valid PostgreSQL connection string.",
    );
    process.exit(1);
  }

  // ── Dry-run short-circuit (before any interactive prompts) ──────────────
  if (DRY_RUN) {
    banner(
      `VulnRadar ${meta.version}: Create New Database [DRY-RUN]`,
      "Preview only. No database will be created, no schema applied, no data copied.",
    );

    // No --version flag exists (by design — see the arg-parsing loop
    // above), so targetVersion is always unset here: default to the
    // latest known schema.
    targetVersion = LATEST_VERSION;
    const dryRunSource = sourceParsed.database;
    const dryRunTarget =
      targetName ?? `${dryRunSource}_v${targetVersion.split(".")[0]}_dryrun`;
    log(`  ${c.dim}Would create:${c.reset} ${c.bold}${dryRunTarget}${c.reset}`);
    log(
      `  ${c.dim}Would apply schema:${c.reset} ${c.bold}v${targetVersion}${c.reset} ${c.dim}(${schemaSourceLabel(targetVersion)})${c.reset}`,
    );
    log(
      `  ${c.dim}Source database:${c.reset} ${c.bold}${dryRunSource}${c.reset} ${c.dim}(from DATABASE_URL)${c.reset}`,
    );
    log("");

    info("Connecting to source database for plan preview...");
    const sourcePool = createPool();
    if (!(await connect(sourcePool))) {
      await sourcePool.end();
      process.exit(1);
    }
    const source = await getDatabaseSummary(sourcePool);

    // The same statement list the real run executes, read by the same
    // function as its progress list, so the preview cannot promise a
    // different set of tables than the run creates.
    // tests/integration/db-create-copy.test.ts holds this list equal to the
    // tables a database built from the schema really has.
    const targetTables = new Set(
      schemaTableNames(
        SCHEMA_SOURCES[targetVersion].snapshot === null
          ? bootSchemaStatements()
          : readSchemaStatements(SCHEMA_SOURCES[targetVersion].snapshot),
      ),
    );

    // No target database exists yet, so there are no foreign keys to read:
    // the preview lists tables alphabetically. The real run orders them
    // parents-first from the target's own constraints.
    const plan = planTableCopy({
      sourceTables: source.tables,
      targetTables: [...targetTables],
      counts: source.counts,
    });

    log(`  ${c.bold}Schema plan (v${targetVersion}):${c.reset}`);
    log(
      `    ${c.cyan}•${c.reset} ${c.bold}${targetTables.size}${c.reset} tables would be created`,
    );
    log(
      `    ${c.cyan}•${c.reset} vulnradar_schema_meta would be created (with row schema_version=v${targetVersion}, app_version=v${meta.version})`,
    );
    log("");

    log(
      `    ${c.dim}Source: ${dryRunSource} (${source.tables.length} tables, ${source.totalRows} total rows)${c.reset}`,
    );
    showDataMigrationPlan(plan);
    if (plan.missingInTarget.length > 0) {
      error(
        `A real run that copies data would stop here. ${missingTablesMessage(plan.missingInTarget, targetVersion)}`,
      );
    }

    success(
      "[DRY-RUN] No changes were made. Run `node scripts/create-fresh-db/create-fresh-db.mjs` to apply.",
    );
    await sourcePool.end();
    return;
  }

  // Ask which target version to use. There is no --version flag (see the
  // arg-parsing loop above), so targetVersion is always unset by this point
  // and this prompt always runs — it always was; the previous `if
  // (!targetVersion)` guard around it was a no-op.
  {
    const KNOWN = KNOWN_VERSIONS;
    const LATEST = LATEST_VERSION;
    // The registry owns the labels, table counts included: a count typed here
    // went on saying 46 for the 3.0.0 schema after it grew to 71.
    const LABELS = Object.fromEntries(VERSIONS.map((v) => [v.name, v.label]));
    log("");
    log(
      `  ${c.bold}Which schema version should the NEW database start at?${c.reset}`,
    );
    log("");
    KNOWN.forEach((v, i) => {
      const marker =
        v === LATEST
          ? `  ${c.cyan}← recommended for app v${meta.version}${c.reset}`
          : "";
      log(
        `    ${c.bold}${i + 1}.${c.reset} ${c.bold}${v}${c.reset}  ${c.dim}${LABELS[v] || ""}${c.reset}${marker}`,
      );
    });
    log(`      ${c.dim}n. Cancel${c.reset}`);
    log("");
    while (true) {
      const answer = (
        await ask(
          `Pick schema version [1-${KNOWN.length}, or name; default = ${LATEST}]`,
          LATEST,
        )
      ).trim();
      if (answer.toLowerCase() === "n" || answer.toLowerCase() === "cancel") {
        info("Cancelled.");
        process.exit(0);
      }
      if (KNOWN.includes(answer)) {
        targetVersion = answer;
        break;
      }
      const n = Number(answer);
      if (Number.isInteger(n) && n >= 1 && n <= KNOWN.length) {
        targetVersion = KNOWN[n - 1];
        break;
      }
      warn(`Unknown version: '${answer}'. Try again.`);
    }
  }

  const ok = await confirmIntro({
    title: `VulnRadar ${meta.version}: Create New Database`,
    tagline: `Creates a NEW database at schema v${targetVersion}, leaves the original untouched.`,
    target: formatDbHost(sourceParsed),
    steps: [
      "Let you pick which database to copy FROM (or skip)",
      `Ask for a name for the NEW database (default ends in _v${targetVersion.split(".")[0]})`,
      "Create the target database via the admin connection",
      `Apply the ${targetVersion} schema (${schemaSourceLabel(targetVersion)})`,
      targetVersion !== "1.0.0"
        ? "Seed default badges"
        : "(no badges seed for v1)",
      "Optionally copy user data table-by-table",
      "Write the initial meta row (vulnradar_schema_meta)",
    ],
    warnings: [
      "The source database is never modified.",
      "If the target name already exists you'll be asked before dropping it.",
      "Pre-4.0 plan ids and domain statuses are converted to the 4.0 values on the way.",
      "Any row the new database refuses stops the copy with [ERR]: then drop the new database and run this again.",
    ],
  });
  if (!ok) {
    info("Cancelled.");
    return;
  }

  // Let the user pick which database to copy FROM
  const chosenSource = await chooseDatabase(sourceParsed, {
    currentDb: sourceParsed.database,
    prompt: "Which database to copy FROM",
  });
  if (chosenSource === null) {
    info("Cancelled.");
    return;
  }
  if (chosenSource !== sourceParsed.database) {
    process.env.DATABASE_URL = buildConnectionString(
      sourceParsed,
      chosenSource,
    );
  }
  success(
    `Source: ${c.bold}${chosenSource}${c.reset} on ${c.cyan}${sourceParsed.host}:${sourceParsed.port}${c.reset}`,
  );
  log("");

  info("Connecting to source database...");
  const sourcePool = createPool();
  if (!(await connect(sourcePool))) {
    await sourcePool.end();
    process.exit(1);
  }
  success("Connected.");

  log("");
  const source = await getDatabaseSummary(sourcePool);
  info(
    `Source has ${source.tables.length} tables, ${source.totalRows} total rows.`,
  );
  for (const t of source.tables) {
    const count = source.counts[t];
    const countStr =
      count > 0
        ? `${c.green}${count} rows${c.reset}`
        : `${c.dim}empty${c.reset}`;
    log(`  - ${t} (${countStr})`);
  }
  log("");

  const defaultNewName = `${chosenSource}_v${targetVersion.split(".")[0]}`;
  const newDbName =
    targetName ??
    (await ask("Enter name for the NEW database", defaultNewName)).trim();
  const nameProblem = newDatabaseNameProblem(newDbName, chosenSource);
  if (nameProblem) {
    error(nameProblem);
    await sourcePool.end();
    process.exit(1);
  }

  section("Safe Migration Plan");
  log(
    `    ${c.green}1.${c.reset} Create new database: ${c.bold}${newDbName}${c.reset}`,
  );
  log(`    ${c.green}2.${c.reset} Create all tables with fresh schema`);
  log(`    ${c.green}3.${c.reset} Optionally migrate data from source`);
  log(
    `    ${c.green}4.${c.reset} Source database ${c.bold}${chosenSource}${c.reset} is ${c.green}NEVER modified${c.reset}`,
  );
  log("");

  if (!(await askYesNo("Proceed with creating the new database?", true))) {
    info("Cancelled.");
    await sourcePool.end();
    return;
  }

  // (The dry-run short-circuit is at the top of main(), before any
  // interactive prompts. See the block starting at the // ── Dry-run
  // short-circuit comment, right after the DATABASE_URL parse.)

  // ── Create target database ────────────────────────────────────────────────
  // We connect to the source database (not the 'postgres' admin DB) because
  // many managed Postgres providers (Neon, Supabase, RDS) don't expose a
  // 'postgres' database. CREATE DATABASE works from any existing connection.
  section("Step 1: Creating New Database");
  const adminPool = new pg.Pool({
    ...pgPoolOptions(buildConnectionString(sourceParsed, chosenSource)),
    connectionTimeoutMillis: 10000,
  });

  try {
    const existsRes = await adminPool.query(
      `SELECT 1 FROM pg_database WHERE datname = $1`,
      [newDbName],
    );
    const plan = targetDatabasePlan({
      target: newDbName,
      source: chosenSource,
      exists: existsRes.rows.length > 0,
      replaceTarget,
    });
    if (plan.action === "refuse") {
      error(plan.reason);
      await adminPool.end();
      await sourcePool.end();
      process.exit(1);
    }
    if (plan.action === "replace") {
      // Checked again right before the DROP: never the source, whatever
      // happened above.
      if (newDbName === chosenSource) {
        error(`Refusing to drop '${newDbName}': it is the source database.`);
        process.exit(1);
      }
      warn(
        `Database '${newDbName}' exists and --replace-target was given: dropping it.`,
      );
      await adminPool.query(
        `SELECT pg_terminate_backend(pg_stat_activity.pid)
         FROM pg_stat_activity
         WHERE pg_stat_activity.datname = $1 AND pid <> pg_backend_pid()`,
        [newDbName],
      );
      await adminPool.query(`DROP DATABASE "${newDbName}"`);
      success(`Dropped existing database '${newDbName}'`);
    }

    const existsAgain = await adminPool.query(
      `SELECT 1 FROM pg_database WHERE datname = $1`,
      [newDbName],
    );
    if (existsAgain.rows.length === 0) {
      await adminPool.query(`CREATE DATABASE "${newDbName}"`);
      success(`Created database: ${newDbName}`);
    }
  } catch (err) {
    error(`Failed to create database: ${err.message}`);
    await adminPool.end();
    await sourcePool.end();
    process.exit(1);
  }
  await adminPool.end();

  // ── Connect to new database ───────────────────────────────────────────────
  const newPool = new pg.Pool({
    ...pgPoolOptions(buildConnectionString(sourceParsed, newDbName)),
    connectionTimeoutMillis: 10000,
  });
  try {
    await newPool.query("SELECT 1");
    success(`Connected to new database: ${newDbName}`);
  } catch (err) {
    error(`Failed to connect to new database: ${err.message}`);
    await newPool.end();
    await sourcePool.end();
    process.exit(1);
  }

  // ── Step 2: apply schema ─────────────────────────────────────────────────
  section(`Step 2: Creating Schema (v${targetVersion})`);
  const { tables } = await applySchemaToNewPool(newPool, targetVersion);
  log("");
  success(
    `Created ${tables} table(s) + 1 meta table in ${c.bold}${newDbName}${c.reset}.`,
  );

  // ── Step 3: optionally migrate data ───────────────────────────────────────
  // The plan is derived from what the two databases actually contain, not
  // from a list in this file (AUDIT-013 migrate-02): the target's tables are
  // read from the new database itself. Foreign keys come from the TARGET too,
  // since that is where the inserts land.
  const plan = await planCloneCopy(
    source,
    newPool,
    await readTargetForeignKeys(newPool),
  );
  const hasSourceData =
    plan.copy.length > 0 ||
    plan.transient.length > 0 ||
    plan.missingInTarget.length > 0;

  if (plan.unaccounted.length > 0) {
    error(
      `Aborting: ${plan.unaccounted.length} source table(s) with rows could not be classified as copy, skip or missing (${plan.unaccounted.join(", ")}). Copying anyway would drop them silently, which is the exact defect this planner exists to prevent.`,
    );
    await newPool.end();
    await sourcePool.end();
    process.exit(1);
  }

  const willMigrate =
    (plan.copy.length > 0 || plan.missingInTarget.length > 0) &&
    (await askYesNo("Migrate data from source database?", true));

  // A table with rows that the new schema really lacks would lose those rows.
  // That is never a warning to scroll past: name the tables and stop, before
  // anything is copied. A table that is safe to leave behind is named in
  // TRANSIENT_TABLES (scripts/_lib/_lib.table-copy.mjs) with the reason.
  if (willMigrate && plan.missingInTarget.length > 0) {
    error(missingTablesMessage(plan.missingInTarget, targetVersion));
    warn(`${newDbName} was created with the schema and holds no data.`);
    await newPool.end();
    await sourcePool.end();
    process.exit(1);
  }

  // Seed defaults ONLY if we're not bringing our own badges. Otherwise the
  // source user_badges rows would reference source badge IDs that don't match
  // the freshly-seeded ones. v1 doesn't have badges at all.
  const hasBadgesTable = targetVersion !== "1.0.0";
  if (
    hasBadgesTable &&
    (!willMigrate || !plan.copy.some((t) => t.table === "badges"))
  ) {
    await seedDefaultBadges(newPool);
  } else if (!hasBadgesTable) {
    info("(skipping default badges: v1 schema has no badges table)");
  } else {
    info("Skipping default badge seed (will copy from source).");
  }

  let copied = [];
  let orphans = new Map();
  if (!hasSourceData) {
    log("");
    info("No data to migrate from source database.");
  } else if (willMigrate) {
    section("Step 3: Data Migration");
    showDataMigrationPlan(plan);
    let problems;
    ({ copied, orphans, problems } = await migrateData(
      sourcePool,
      newPool,
      plan,
      // An older snapshot schema still allows the pre-4.0 values.
      { remapLegacyValues: SCHEMA_SOURCES[targetVersion].snapshot === null },
    ));
    if (problems.length > 0) {
      await failCopy(problems, newDbName, chosenSource, [newPool, sourcePool]);
    }
  } else {
    log("");
    info("Skipped data migration.");
    showDataMigrationPlan(plan);
  }

  log("");
  success("Done.");

  // ── Step 3b: repair sequences after any data copy or seed ────────────────
  // Rows inserted with explicit IDs (from the source DB or badge seeds) leave
  // sequences behind the actual MAX(id). Reset them all now so the first
  // INSERT from the app doesn't hit a duplicate-key error.
  {
    const seqClient = await newPool.connect();
    try {
      await repairAllSequences(seqClient);
    } finally {
      seqClient.release();
    }
  }

  // ── Step 4: write the meta row so the migrator sees the new schema version
  section("Step 4: Schema metadata");
  await writeInitialMetaRow(newPool, targetVersion, meta.version);
  // The triage tables came across as they were, so the record that their
  // one-time carry-over to the new finding ids already ran has to as well.
  if (copied.length > 0) {
    try {
      if (await carryLegacyTriageMark(sourcePool, newPool)) {
        success("  Kept the record that triage was carried over to new ids.");
      }
    } catch (err) {
      warn(
        `  Could not keep the triage carry-over record: ${err.message}. The new database will run the carry-over again on its first boot.`,
      );
    }
  }

  // ── Summary ─────────────────────────────────────────────────────────────
  log("");
  log(`  ${c.bold}Summary:${c.reset}`);
  log(
    `    ${c.cyan}•${c.reset} Created ${c.bold}${newDbName}${c.reset} (${tables} tables, v${targetVersion} schema)`,
  );
  if (willMigrate) {
    log(
      `    ${c.cyan}•${c.reset} Copied ${c.bold}${copied.length}${c.reset} of ${plan.copy.length} table(s) from source`,
    );
    if (plan.transient.length > 0) {
      log(
        `    ${c.cyan}•${c.reset} ${c.dim}Skipped ${plan.transient.length} transient table(s) on purpose${c.reset}`,
      );
    }
    if (orphans.size > 0) {
      const n = [...orphans.values()].reduce((a, r) => a + r.length, 0);
      log(
        `    ${c.cyan}•${c.reset} ${c.yellow}${n} row(s) already orphaned in the source were skipped${c.reset} ${c.dim}(${[...orphans].map(([t, r]) => `${t} ${r.length}`).join(", ")}; listed above)${c.reset}`,
      );
    }
  } else if (hasSourceData) {
    log(`    ${c.cyan}•${c.reset} ${c.dim}Skipped data migration${c.reset}`);
  }
  log(
    `    ${c.cyan}•${c.reset} Wrote meta row: schema_version=v${targetVersion}, app_version=v${meta.version}`,
  );
  log("");
  log(`  ${c.bold}Next steps:${c.reset}`);
  log(
    `    1. Update DATABASE_URL in ${c.bold}.env.local${c.reset} or ${c.bold}.env${c.reset} to point to ${c.bold}${newDbName}${c.reset}`,
  );
  log(
    `    2. Run ${c.bold}node scripts/migrate/migrate.mjs${c.reset} to verify the migrator recognises the new schema`,
  );
  log(
    `    3. Run ${c.bold}npm run dev${c.reset} to verify the app starts cleanly`,
  );
  log(`    4. If everything looks good, drop the old database manually`);
  log("");

  await newPool.end();
  await sourcePool.end();
}

main().catch((err) => {
  error(err.message);
  process.exit(1);
});
