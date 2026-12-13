/**
 * VulnRadar - An audit row written by a maintenance script.
 *
 * db:restore and db:migrate change the database from outside the app, so the
 * app's writer (lib/audit/record.ts) is out of reach: it is TypeScript and
 * these are plain Node. This writes the same columns in the same order, as a
 * system row. The events it knows are registered in lib/audit/registry.ts,
 * and tests/scripts/_lib/audit-event.test.ts holds the area, severity and
 * sentence below equal to the registry's.
 *
 * Never throws. The restore or migration has already happened, and a failed
 * audit row is not a reason to report it as failed. A database whose
 * admin_audit_log predates the event columns, or still has admin_id NOT NULL,
 * cannot hold a row without an acting account, so nothing is written there
 * (the app's writer skips the same rows on the same databases).
 */

/** The events a script writes, with what the registry says about each. */
export const SCRIPT_AUDIT_EVENTS = Object.freeze({
  "backup.restored": {
    subsystem: "backups",
    severity: "warning",
    sentence: "Restored the backup {file}",
  },
  "migrate.applied": {
    subsystem: "boot",
    severity: "info",
    sentence: "Migrated the database from {from} to {to}",
  },
});

const COLUMNS = [
  "admin_id",
  "target_user_id",
  "action",
  "details",
  "ip_address",
  "actor_kind",
  "subsystem",
  "severity",
  "actor_label",
  "target_type",
  "target_ref",
  "request_id",
  "metadata",
];

const INSERT_SQL = `INSERT INTO admin_audit_log (${COLUMNS.join(", ")})
  VALUES (${COLUMNS.map((_, i) => `$${i + 1}`).join(", ")})`;

/** Whether this database's audit table can hold a row with no acting account. */
async function canHoldSystemRows(pool) {
  const { rows } = await pool.query(
    `SELECT column_name, is_nullable FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = $1
        AND column_name IN ('admin_id', 'actor_kind', 'metadata')`,
    ["admin_audit_log"],
  );
  const column = (name) => rows.find((r) => r.column_name === name);
  return Boolean(
    column("actor_kind") &&
    column("metadata") &&
    column("admin_id")?.is_nullable === "YES",
  );
}

/** The registry's sentence with its `{field}` placeholders filled in. */
export function renderSentence(sentence, metadata) {
  return sentence.replace(/\{(\w+)\}/g, (_, key) =>
    String(metadata[key] ?? ""),
  );
}

/**
 * Write one system row. Resolves true when it was written, false when the
 * database cannot hold it or the INSERT failed.
 *
 * @param {{ event: keyof typeof SCRIPT_AUDIT_EVENTS, actorLabel: string, metadata: Record<string, string | number> }} input
 * @param {{ pool: { query: Function } }} opts
 */
export async function recordAuditEvent(input, { pool }) {
  const def = SCRIPT_AUDIT_EVENTS[input.event];
  if (!def) return false;
  try {
    if (!(await canHoldSystemRows(pool))) return false;
    const params = [
      null,
      null,
      input.event,
      renderSentence(def.sentence, input.metadata),
      null,
      "system",
      def.subsystem,
      def.severity,
      input.actorLabel,
      null,
      null,
      null,
      JSON.stringify(input.metadata),
    ];
    await pool.query(INSERT_SQL, params);
    return true;
  } catch {
    return false;
  }
}
