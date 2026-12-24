/**
 * VulnRadar - The row copy behind `npm run db:create`.
 *
 * Lives apart from create-fresh-db.mjs because that file runs main() on import,
 * and this is the part that needs testing against a real database.
 */

import pg from "pg";
import { error, success, warn } from "../_lib/_lib.output.mjs";
import { getExistingTables } from "../_lib/_lib.schema.mjs";
import { planTableCopy } from "../_lib/_lib.table-copy.mjs";
import {
  PLAN_BUCKET_COLUMNS,
  PLAN_ID_COLUMNS,
  remapPlanIdsInRow,
} from "../../lib/database/schema/plan-id-migration.mjs";
import {
  LEGACY_VALUE_RULES,
  remapLegacyValuesInRow,
} from "../../lib/database/schema/legacy-value-migration.mjs";

/**
 * The tables a list of schema statements leaves behind, in the order they
 * are created. The dry run's preview and the real run's progress list both
 * come from here.
 *
 * Every CREATE TABLE in a statement counts, not only the first: one schema
 * step is one SQL string that may create several tables, and reading only the
 * first lost email_2fa_codes, team_invites and support_ticket_messages from
 * the list the copy was planned against. Comments are skipped, so a comment
 * mentioning "CREATE TABLE above" is not a table called "above". A later
 * DROP TABLE takes its table back out.
 */
export function schemaTableNames(statements) {
  const names = new Set();
  const create =
    /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?"?(\w+)"?/gi;
  const drop = /DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:public\.)?"?(\w+)"?/gi;
  for (const stmt of statements) {
    const sql = stmt
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/--[^\n]*/g, " ");
    for (const m of sql.matchAll(create)) names.add(m[1]);
    for (const m of sql.matchAll(drop)) names.delete(m[1]);
  }
  return [...names];
}

/**
 * What a clone copies into `newPool`, planned against the tables the new
 * database really has, read from its own catalog once the schema is applied.
 * The list used to be parsed out of the statements that were run, and a table
 * the parse missed was reported as "not in the target schema" and its rows
 * were left behind although the table existed.
 */
export async function planCloneCopy(source, newPool, fkEdges = []) {
  return planTableCopy({
    sourceTables: source.tables,
    targetTables: await getExistingTables(newPool),
    counts: source.counts,
    fkEdges,
  });
}

/**
 * Why `name` cannot be the new database, or null when it can. The same rule
 * for the prompt's answer and for --target. The name goes into CREATE and DROP
 * DATABASE as a quoted identifier, so it is held to characters that need no
 * escaping there, and to PostgreSQL's 63-byte identifier limit.
 */
export function newDatabaseNameProblem(name, sourceName) {
  if (!name) return "The new database needs a name.";
  if (!/^[A-Za-z_][A-Za-z0-9_-]{0,62}$/.test(name)) {
    return `'${name}' is not a usable database name: start with a letter or underscore, then letters, digits, underscores or hyphens, 63 characters at most.`;
  }
  if (sourceName !== undefined && name === sourceName) {
    return "New database name cannot be the same as the source.";
  }
  return null;
}

/**
 * What to do about the target database before anything is created or dropped.
 * Refused when it would be the source itself (whatever the flags), and when it
 * already exists unless --replace-target was passed: an existing target is
 * never silently reused, since copying into one that holds rows doubles them
 * or fails half way.
 *
 * @param {{ target: string, source: string, exists: boolean, replaceTarget: boolean }} input
 * @returns {{ action: "create" | "replace" } | { action: "refuse", reason: string }}
 */
export function targetDatabasePlan({ target, source, exists, replaceTarget }) {
  if (target === source) {
    return {
      action: "refuse",
      reason: `The new database '${target}' is the source database. Nothing was changed.`,
    };
  }
  if (exists && !replaceTarget) {
    return {
      action: "refuse",
      reason: `Database '${target}' already exists. Nothing was changed. Drop it first, or pass --replace-target to drop and recreate it.`,
    };
  }
  return { action: exists ? "replace" : "create" };
}

// Hard-coded defaults for v1 -> v2 columns that are NOT NULL but missing in
// source. Values, not SQL: they are bound as parameters like every copied value.
const COLUMN_DEFAULTS = {
  scan_history: {
    summary: "{}",
    findings: "[]",
    findings_count: "0",
    duration: "0",
    source: "web",
  },
};

// v1 -> v2 column rename hints (old -> new).
const COLUMN_RENAMES = {
  scan_history: {
    results: "findings",
    scan_results: "findings",
    result: "findings",
  },
};

const JSON_TYPES = new Set(["json", "jsonb"]);
const JSON_TYPE_OIDS = new Set([114, 3802]);

/**
 * Read json and jsonb as the text Postgres stored instead of parsing it.
 *
 * Parsed, a value is at the mercy of how node-pg sends it back: a JavaScript
 * array goes out as a Postgres array literal, so `[]` landed as `{}` and a
 * non-empty array failed its INSERT. It would also lose what JavaScript cannot
 * hold (a JSON `null` looks like SQL NULL, and a 64-bit id loses precision).
 * The text goes straight back into a parameter, and is already valid JSON.
 */
const RAW_JSON_TYPES = {
  getTypeParser(oid, format) {
    return JSON_TYPE_OIDS.has(oid)
      ? (value) => value
      : pg.types.getTypeParser(oid, format);
  },
};

function readColumns(pool, table) {
  return pool
    .query(
      `SELECT column_name, is_nullable, data_type, column_default, is_generated
       FROM information_schema.columns
       WHERE table_name = $1 AND table_schema = 'public'
       ORDER BY ordinal_position`,
      [table],
    )
    .then((res) => res.rows);
}

/** Source column name -> target column name, applying the v1 renames. */
function mapColumns(table, sourceCols, targetCols) {
  const renames = COLUMN_RENAMES[table] || {};
  const mapping = new Map();
  for (const old of sourceCols) {
    if (targetCols.has(old)) mapping.set(old, old);
    else if (renames[old] && targetCols.has(renames[old]))
      mapping.set(old, renames[old]);
  }
  return mapping;
}

/** Tables holding a pre-4.0 value the copy converts. */
const REMAPPED_TABLES = new Set(
  [...PLAN_ID_COLUMNS, ...PLAN_BUCKET_COLUMNS, ...LEGACY_VALUE_RULES].map(
    (c) => c.table,
  ),
);

const FK_VIOLATION = "23503";

/**
 * Rows the new database refused, for a reason the copy cannot explain away.
 * The run stops on it: a refused parent takes every row referencing it down
 * with it, and those were only ever reported as WARN lines while the run
 * carried on and printed [OK] per table.
 */
export class CopyRefusedError extends Error {
  /**
   * @param {string} table
   * @param {{ key: string, constraint: string | null, message: string }[]} refusals
   */
  constructor(table, refusals) {
    super(
      `${refusals.length} row(s) of ${table} were refused by the new database`,
    );
    this.table = table;
    this.refusals = refusals;
  }
}

/** A table's primary key columns in the target, to name a row by. */
async function primaryKeyColumns(pool, table) {
  const res = await pool.query(
    `SELECT a.attname::text AS name
       FROM pg_index i
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
      WHERE i.indrelid = $1::regclass AND i.indisprimary
      ORDER BY array_position(i.indkey::int2[], a.attnum)`,
    [`public."${table}"`],
  );
  return res.rows.map((r) => r.name);
}

/** The target's definition of one foreign key, or null. */
async function foreignKey(pool, table, constraint) {
  const res = await pool.query(
    `SELECT c.confrelid::regclass::text AS parent,
            ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(n, i)
                    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n
                   ORDER BY k.i) AS columns,
            ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(n, i)
                    JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.n
                   ORDER BY k.i) AS parent_columns
       FROM pg_constraint c
      WHERE c.contype = 'f' AND c.conname = $1 AND c.conrelid = $2::regclass`,
    [constraint, `public."${table}"`],
  );
  return res.rows[0] ?? null;
}

/**
 * Why a row the target refused on a foreign key is an orphan in the SOURCE,
 * or null when it is not. Only two answers count: the source has no parent row
 * either (a NOT VALID foreign key let it in), or the parent row was itself
 * skipped as such an orphan earlier in this copy. A parent that exists in the
 * source and is missing in the target means the copy lost it, and that is
 * never a skip.
 */
async function orphanReason(originalPool, newPool, table, row, err, orphans) {
  if (err.code !== FK_VIOLATION || !err.constraint) return null;
  const fk = await foreignKey(newPool, table, err.constraint);
  if (!fk) return null;
  const values = fk.columns.map((c) => row[c]);
  const where = fk.parent_columns
    .map((c, i) => `"${c}" = $${i + 1}`)
    .join(" AND ");
  const ref = fk.parent_columns.map((c, i) => `${c}=${values[i]}`).join(", ");
  let inSource;
  try {
    const res = await originalPool.query(
      `SELECT 1 FROM "${fk.parent}" WHERE ${where} LIMIT 1`,
      values,
    );
    inSource = res.rows.length > 0;
  } catch {
    return null;
  }
  if (!inSource) return `no ${fk.parent} row ${ref} in the source either`;
  const skippedParent = (orphans.get(fk.parent) ?? []).some((o) =>
    fk.parent_columns.every((c, i) => String(o.row[c]) === String(values[i])),
  );
  return skippedParent
    ? `its ${fk.parent} row ${ref} was skipped as an orphan`
    : null;
}

/**
 * Copy one table's rows into the new database.
 *
 * Into the current schema (`remapLegacyValues`, the default) each row is first
 * moved off any pre-4.0 value with the same mapping the migration and the boot
 * backfill use (lib/database/schema/plan-id-migration.mjs and
 * legacy-value-migration.mjs), because the 4.0 CHECKs refuse the old values on
 * INSERT. An older snapshot schema still allows them, so a copy into one
 * passes them through.
 *
 * A refused row throws CopyRefusedError naming the table, the constraint and
 * the row's primary key, after the whole table has been tried so every refused
 * row is listed at once. The one refusal that is skipped instead is a row
 * already orphaned in the source (see orphanReason): it is recorded in
 * `orphans` (table -> skipped rows, shared across the tables of one run) and
 * printed.
 *
 * Returns false when the table cannot be copied at all (a NOT NULL column the
 * source cannot fill), true otherwise.
 */
export async function copyTableData(
  originalPool,
  newPool,
  table,
  rowCount,
  { remapLegacyValues = true, orphans = new Map() } = {},
) {
  const sourceColumns = await readColumns(originalPool, table);
  const sourceTypes = new Map(
    sourceColumns.map((r) => [r.column_name, r.data_type]),
  );

  // A generated column cannot be written, and writing one fails the whole row,
  // so it is not a target at all. It recomputes from the columns that are
  // copied. scan_history.share_token_hash and host_badges.badge_token_hash are
  // why a 3.x database could not be cloned: every row failed, and then every
  // row referencing those failed its foreign key.
  const targetColumns = (await readColumns(newPool, table)).filter(
    (r) => r.is_generated !== "ALWAYS",
  );
  const targetInfo = new Map(targetColumns.map((r) => [r.column_name, r]));
  const targetCols = new Set(targetInfo.keys());

  const mapping = mapColumns(
    table,
    sourceColumns.map((r) => r.column_name),
    targetCols,
  );
  const targetNames = [...mapping.values()];
  const mappedTargets = new Set(targetNames);

  // Find NOT NULL columns in target that aren't covered by mapping or defaults.
  const defaults = COLUMN_DEFAULTS[table] || {};
  const extraCols = [];
  const extraVals = [];
  for (const [name, targetColumnInfo] of targetInfo) {
    if (mappedTargets.has(name)) continue;
    if (defaults[name] !== undefined) {
      extraCols.push(name);
      extraVals.push(defaults[name]);
    } else if (
      targetColumnInfo.is_nullable === "NO" &&
      !targetColumnInfo.column_default
    ) {
      warn(
        `  ${table}.${name} is NOT NULL with no default: skipping data copy.`,
      );
      return false;
    }
  }

  // Read all rows from source
  const rows = await originalPool.query({
    text: `SELECT * FROM "${table}"`,
    types: RAW_JSON_TYPES,
  });
  if (rows.rows.length === 0) return true;

  // Build INSERT
  const allCols = [...targetNames, ...extraCols];
  const placeholders = allCols.map((_, i) => `$${i + 1}`).join(", ");
  const colList = allCols.map((c) => `"${c}"`).join(", ");

  const valuesFor = (row) => [
    ...targetNames.map((t) => {
      const sourceName = mappingReverseGet(mapping, t);
      const v = row[sourceName];
      if (v == null) return null;
      if (
        !JSON_TYPES.has(targetInfo.get(t).data_type) ||
        JSON_TYPES.has(sourceTypes.get(sourceName))
      ) {
        return v;
      }
      // Into json from anything else: text from a v1 column, or a JS value
      // such as an array, which node-pg would otherwise send as an array
      // literal. If it cannot be serialized (malformed text, say), it
      // becomes NULL with a warning.
      try {
        return JSON.stringify(typeof v === "string" ? JSON.parse(v) : v);
      } catch (err) {
        warn(`  Invalid JSON in ${table}.${t}: ${err.message.slice(0, 80)}`);
        return null;
      }
    }),
    ...extraVals,
  ];

  let inserted = 0;
  let conflicts = 0;
  /** Inserts one row; returns the error instead of throwing it. */
  const attempt = async (row) => {
    try {
      // ON CONFLICT DO NOTHING: a reused target may already hold the row.
      // rowCount says whether it was really written, and the count check
      // after the copy catches a fresh target that came up short this way.
      const res = await newPool.query(
        `INSERT INTO "${table}" (${colList}) VALUES (${placeholders})
         ON CONFLICT DO NOTHING`,
        valuesFor(row),
      );
      if (res.rowCount === 0) conflicts++;
      else inserted++;
      return null;
    } catch (err) {
      return err;
    }
  };

  const remapped = new Map();
  let failures = [];
  for (const row of rows.rows) {
    if (remapLegacyValues) {
      for (const column of [
        ...remapPlanIdsInRow(table, row),
        ...remapLegacyValuesInRow(table, row),
      ]) {
        remapped.set(column, (remapped.get(column) ?? 0) + 1);
      }
    }
    const err = await attempt(row);
    if (err) failures.push({ row, err });
  }
  if (remapLegacyValues && REMAPPED_TABLES.has(table)) {
    const total = [...remapped.values()].reduce((a, b) => a + b, 0);
    const detail = [...remapped].map(([c, n]) => `${c} ${n}`).join(", ");
    success(
      `  ${table}: ${total} pre-4.0 value(s) converted to the 4.0 ones${detail ? ` (${detail})` : ""}`,
    );
  }

  // A row may reference a row of its own table that comes later in the read
  // (a crawl child before its parent), so foreign key failures are retried
  // for as long as a pass gets at least one of them in.
  while (failures.some((f) => f.err.code === FK_VIOLATION)) {
    const next = [];
    for (const f of failures) {
      const err = f.err.code === FK_VIOLATION ? await attempt(f.row) : f.err;
      if (err) next.push({ row: f.row, err });
    }
    const progressed = next.length < failures.length;
    failures = next;
    if (!progressed) break;
  }

  const pk = failures.length > 0 ? await primaryKeyColumns(newPool, table) : [];
  const keyOf = (row) =>
    pk.length > 0
      ? pk.map((c) => `${c}=${row[c]}`).join(", ")
      : JSON.stringify(row).slice(0, 120);
  const skipped = [];
  const refusals = [];
  for (const { row, err } of failures) {
    const reason = await orphanReason(
      originalPool,
      newPool,
      table,
      row,
      err,
      orphans,
    );
    const key = keyOf(row);
    if (reason) {
      skipped.push({ row, key, constraint: err.constraint, reason });
      warn(
        `  SKIPPED ${table} row ${key}: orphaned in the source (${err.constraint}: ${reason})`,
      );
    } else {
      refusals.push({
        key,
        constraint: err.constraint ?? null,
        message: err.message || String(err),
      });
      error(
        `  ${table} row ${key} refused${err.constraint ? ` by ${err.constraint}` : ""}: ${err.message || err}`,
      );
    }
  }
  if (refusals.length > 0) throw new CopyRefusedError(table, refusals);
  if (skipped.length > 0) orphans.set(table, skipped);

  if (skipped.length > 0) {
    warn(
      `  ${table}: ${inserted}/${rowCount} rows copied, ${skipped.length} orphaned in the source and skipped (listed above)`,
    );
  } else if (conflicts > 0) {
    success(
      `  ${table}: ${inserted}/${rowCount} rows copied (${conflicts} skipped: target already has rows with conflicting keys)`,
    );
  } else {
    success(`  ${table}: ${inserted}/${rowCount} rows copied`);
  }
  return true;
}

function mappingReverseGet(mapping, targetName) {
  for (const [src, tgt] of mapping) {
    if (tgt === targetName) return src;
  }
  return targetName;
}

/** json_type -> rows, ignoring SQL NULLs, for one column. */
async function jsonTypeCounts(pool, table, column, dataType) {
  const fn = dataType === "jsonb" ? "jsonb_typeof" : "json_typeof";
  const res = await pool.query(
    `SELECT ${fn}("${column}") AS json_type, COUNT(*)::int AS n
     FROM "${table}" WHERE "${column}" IS NOT NULL GROUP BY 1`,
  );
  return new Map(res.rows.map((r) => [r.json_type, r.n]));
}

/**
 * JSON columns that lost values of some type. A count check cannot see an array
 * that arrived as an object. Fewer of a type is the failure; more is fine,
 * because a reused target may already hold rows of its own.
 */
async function jsonTypeShortfalls(originalPool, newPool, table, skipped = 0) {
  const sourceColumns = await readColumns(originalPool, table);
  const targetColumns = await readColumns(newPool, table);
  const targetTypes = new Map(
    targetColumns.map((r) => [r.column_name, r.data_type]),
  );
  const mapping = mapColumns(
    table,
    sourceColumns.map((r) => r.column_name),
    new Set(targetTypes.keys()),
  );

  const shortfalls = [];
  for (const { column_name: source, data_type: sourceType } of sourceColumns) {
    const target = mapping.get(source);
    if (
      !target ||
      !JSON_TYPES.has(sourceType) ||
      !JSON_TYPES.has(targetTypes.get(target))
    ) {
      continue;
    }
    const before = await jsonTypeCounts(
      originalPool,
      table,
      source,
      sourceType,
    );
    const after = await jsonTypeCounts(
      newPool,
      table,
      target,
      targetTypes.get(target),
    );
    for (const [type, expected] of before) {
      const got = after.get(type) ?? 0;
      if (got < expected - skipped) {
        shortfalls.push({
          table: `${table}.${target} (${type})`,
          expected,
          got,
        });
      }
    }
  }
  return shortfalls;
}

/**
 * Compare row counts and JSON value types after the copy and shout about
 * anything that lost data without saying so. copyTableData already reports
 * per-table skips, but only this check can catch a table that was silently
 * short or a value that silently changed shape.
 *
 * `skipped` is how many rows copyTableData skipped as orphaned in the source:
 * that many fewer is expected, and no more.
 *
 * Returns the list of shortfalls so the caller can stop the run.
 */
export async function verifyCopiedCounts(originalPool, newPool, copied) {
  const shortfalls = [];
  for (const { table, count, skipped = 0 } of copied) {
    try {
      const res = await newPool.query(
        `SELECT COUNT(*)::int AS n FROM "${table}"`,
      );
      const got = res.rows[0].n;
      if (got < count - skipped)
        shortfalls.push({ table, expected: count, got });
      shortfalls.push(
        ...(await jsonTypeShortfalls(originalPool, newPool, table, skipped)),
      );
    } catch (err) {
      shortfalls.push({ table, expected: count, got: `error: ${err.message}` });
    }
  }
  return shortfalls;
}

/**
 * Carry the source's record that the one-time triage carry-over has run
 * (vulnradar_schema_meta.legacy_triage_done_at, see carryOverLegacyTriage in
 * lib/database/boot/backfills.ts) onto the new database's meta row.
 *
 * The clone copies both triage tables as they are but writes a meta row of its
 * own, so the copy of a database that had already finished the carry-over ran
 * it again on its first boot. A second pass undoes triage given under the new
 * finding ids since: a finding set back to open got its legacy accepted_risk
 * row copied back over it. A source that never ran it (anything before 4.0.0)
 * has nothing to carry, and the new database runs it once, as the source
 * would have. A target built at an older schema has no column to keep it in,
 * and runs the carry-over when it is upgraded, as the source would.
 *
 * Read through to_jsonb so a source meta table without the column reads as
 * "never ran" instead of failing. Call after the new meta row is written.
 * Returns whether the record was carried.
 */
export async function carryLegacyTriageMark(originalPool, newPool) {
  let doneAt;
  try {
    const res = await originalPool.query(
      `SELECT to_jsonb(m) ->> 'legacy_triage_done_at' AS done_at
         FROM vulnradar_schema_meta m WHERE id = 1`,
    );
    doneAt = res.rows[0]?.done_at ?? null;
  } catch {
    // No meta table: a database from before the migrator, which never ran it.
    return false;
  }
  if (!doneAt) return false;
  try {
    const res = await newPool.query(
      `UPDATE vulnradar_schema_meta SET legacy_triage_done_at = $1 WHERE id = 1`,
      [doneAt],
    );
    return (res.rowCount ?? 0) > 0;
  } catch (err) {
    // 42703 undefined_column: a target at an older schema.
    if (err?.code === "42703") return false;
    throw err;
  }
}
