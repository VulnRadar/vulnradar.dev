/**
 * VulnRadar — Encrypted-column decrypt-failure detection.
 *
 * Covers every column in ENCRYPTED_COLUMNS plus the pre-4.0.0 API key
 * ciphertext (see _lib.encrypted-columns.mjs for how that list was built and
 * why users.totp_secret is deliberately excluded -- that one is already
 * owned by scripts/maintenance/db-diagnose-2fa.mjs / scripts/maintenance/db-repair-2fa.mjs).
 *
 * For each row with a non-null value in an encrypted column:
 *   1. A value the column calls plaintext (a legacy row the boot backfill has
 *      not sealed yet, or a secret setting without its prefix) is skipped. It
 *      never opened under a key, and that is not corruption.
 *   2. Neither API_KEY_ENCRYPTION_KEY nor PREVIOUS_API_KEY_ENCRYPTION_KEY
 *      opens it -> repair-eligible per the column's registered repairKind.
 *   3. Only the previous key opens it -> reported as still on the previous
 *      key and never repaired. That is a healthy row in the middle of the
 *      documented rotation (lib/auth/crypto.ts); treating it as corrupt is
 *      how a rotation used to end in revoked keys and deleted connections.
 *      `npm run db:rotate-key` is what moves it.
 *
 * If PREVIOUS_API_KEY_ENCRYPTION_KEY is set but malformed, a failed decrypt
 * proves nothing, so the columns are reported as unchecked instead.
 *
 * If API_KEY_ENCRYPTION_KEY isn't configured for this run, every column
 * is skipped with a needs-human "could not check" finding rather than
 * silently reporting nothing -- mirrors the 2FA tool's
 * ENCRYPTION_NOT_CONFIGURED category exactly.
 */
import {
  ENCRYPTED_COLUMNS,
  LEGACY_API_KEY_COLUMN,
  ciphertextOf,
} from "./_lib.encrypted-columns.mjs";
import {
  getKnownKeys,
  isPreviousKeyUnusable,
  openWithKnownKeys,
} from "./_lib.2fa-crypto-mirror.mjs";

function sqlIdLiteral(id) {
  // Primary keys in this schema are always SERIAL/BIGSERIAL integers or
  // UUIDs -- never attacker-controlled -- but escape defensively anyway
  // rather than assume a quote can never appear.
  return typeof id === "number"
    ? String(id)
    : `'${String(id).replace(/'/g, "''")}'`;
}

function buildRepair(col, badIds, pk) {
  const idList = badIds.map(sqlIdLiteral).join(",");
  if (col.repairKind === "clear_column") {
    return {
      sql: `UPDATE "${col.table}" SET "${col.column}" = NULL WHERE "${pk}" IN (${idList})`,
      params: [],
      description: `Clear ${col.table}.${col.column} for ${badIds.length} row(s) that cannot be decrypted.`,
    };
  }
  if (col.repairKind === "revoke_and_clear_api_key") {
    return {
      sql: `UPDATE "${col.table}" SET "${col.column}" = NULL, key_locator = NULL, revoked_at = COALESCE(revoked_at, NOW()) WHERE "${pk}" IN (${idList})`,
      params: [],
      description: `Clear ${col.table}.${col.column} and mark revoked for ${badIds.length} pre-4.0.0 key(s) that already cannot authenticate (see _lib.encrypted-columns.mjs).`,
    };
  }
  if (col.repairKind === "deactivate_webhook") {
    return {
      sql: `UPDATE "${col.table}" SET active = false, "${col.column}" = NULL WHERE "${pk}" IN (${idList})`,
      params: [],
      description: `Pause ${badIds.length} webhook(s) whose address cannot be decrypted and clear it; each owner enters the URL again.`,
    };
  }
  if (col.repairKind === "delete_row") {
    return {
      sql: `DELETE FROM "${col.table}" WHERE "${pk}" IN (${idList})`,
      params: [],
      description: `Delete ${badIds.length} ${col.table} row(s) with a value that cannot be decrypted (see _lib.encrypted-columns.mjs for why that is the safe repair).`,
    };
  }
  return undefined;
}

/**
 * @param {{query: Function}} pool
 * @param {{tables: Set<string>, columnsDetailed: object, primaryKeys: object}} ctx
 * @returns {Promise<{findings: import('./_lib.corruption-orchestrator.mjs').Finding[], meta: object}>}
 */
export async function diagnose(pool, ctx) {
  const { tables, columnsDetailed, primaryKeys } = ctx;
  const findings = [];
  const keys = getKnownKeys();
  const previousUnusable = isPreviousKeyUnusable();
  let stillOnPreviousKey = 0;

  // Group by table and row filter, so the delete_row pair (access_token and
  // refresh_token) produces ONE finding per table, not two overlapping
  // deletes, while a column that reads only some rows gets its own SELECT.
  const groups = new Map();
  for (const col of [...ENCRYPTED_COLUMNS, LEGACY_API_KEY_COLUMN]) {
    const id = `${col.table}\u0000${col.rowFilter?.sql ?? ""}`;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(col);
  }

  for (const cols of groups.values()) {
    const table = cols[0].table;
    if (!tables.has(table)) continue;
    const presentCols = cols.filter((c) =>
      columnsDetailed[table]?.some((dc) => dc.name === c.column),
    );
    if (presentCols.length === 0) continue;

    if (keys.current && previousUnusable) {
      findings.push({
        category: "encrypted_column",
        severity: "needs-human",
        table,
        column: presentCols.map((c) => c.column).join(", "),
        description:
          "PREVIOUS_API_KEY_ENCRYPTION_KEY is set but is not a 64-character hex string, so a value that does not open with the current key may still be healthy. Fix or remove it, then re-run.",
        count: 0,
        examples: [],
      });
      continue;
    }

    if (!keys.current) {
      findings.push({
        category: "encrypted_column",
        severity: "needs-human",
        table,
        column: presentCols.map((c) => c.column).join(", "),
        description:
          "API_KEY_ENCRYPTION_KEY is not configured for this run -- could not check whether these columns decrypt.",
        count: 0,
        examples: [],
      });
      continue;
    }

    const pk = (primaryKeys[table] || ["id"])[0];
    const filter = presentCols[0].rowFilter;
    const selectCols = [pk, ...presentCols.map((c) => c.column)]
      .map((c) => `"${c}"`)
      .join(", ");
    const whereCols = presentCols
      .map((c) => `"${c.column}" IS NOT NULL`)
      .join(" OR ");
    const where = filter ? `(${whereCols}) AND ${filter.sql}` : whereCols;
    const rows = await pool.query(
      `SELECT ${selectCols} FROM "${table}" WHERE ${where}`,
      filter?.params ?? [],
    );

    const deleteRowIds = new Set();
    for (const col of presentCols) {
      const badIds = [];
      const onPreviousIds = [];
      for (const row of rows.rows) {
        const ciphertext = ciphertextOf(col, row[col.column]);
        if (ciphertext === null) continue;
        const { status } = openWithKnownKeys(ciphertext, keys);
        if (status === "previous") onPreviousIds.push(row[pk]);
        else if (status !== "current") badIds.push(row[pk]);
      }

      if (onPreviousIds.length > 0) {
        stillOnPreviousKey += onPreviousIds.length;
        findings.push({
          category: "encrypted_column_on_previous_key",
          severity: "needs-human",
          table,
          column: col.column,
          // db:rotate-key never re-encrypts a pre-4.0.0 API key, so pointing
          // at it would leave the key stranded once the variable is removed.
          description:
            col === LEGACY_API_KEY_COLUMN
              ? `${onPreviousIds.length} pre-4.0.0 API key(s) in ${table}.${col.column} are still encrypted under PREVIOUS_API_KEY_ENCRYPTION_KEY. Nothing to repair: restart the app with that variable set and its boot step stores each one as a digest. Do not remove it before then.`
              : `${onPreviousIds.length} row(s) in ${table}.${col.column} are still encrypted under PREVIOUS_API_KEY_ENCRYPTION_KEY. They work, and keep working only while that variable stays set: nothing to repair, and node scripts/maintenance/db-rotate-key.mjs moves them to the current key.`,
          count: onPreviousIds.length,
          examples: onPreviousIds.slice(0, 5).map((id) => ({ pk: id })),
        });
      }

      if (badIds.length === 0) continue;

      if (col.repairKind === "delete_row") {
        for (const id of badIds) deleteRowIds.add(id);
        continue; // reported once for the whole table below
      }

      findings.push({
        category: "encrypted_column",
        severity: "auto-fixable",
        table,
        column: col.column,
        description: `${badIds.length} row(s) in ${table}.${col.column} do not decrypt to a usable value with API_KEY_ENCRYPTION_KEY or PREVIOUS_API_KEY_ENCRYPTION_KEY (see _lib.encrypted-columns.mjs for why "${col.repairKind}" is the safe repair).`,
        count: badIds.length,
        examples: badIds.slice(0, 5).map((id) => ({ pk: id })),
        repair: buildRepair(col, badIds, pk),
      });
    }

    if (deleteRowIds.size > 0) {
      const ids = [...deleteRowIds];
      const deleteCols = presentCols.filter(
        (c) => c.repairKind === "delete_row",
      );
      findings.push({
        category: "encrypted_column",
        severity: "auto-fixable",
        table,
        column: deleteCols.map((c) => c.column).join("/"),
        description: `${ids.length} row(s) in ${table} have a value in ${deleteCols.map((c) => c.column).join(" or ")} that opens under neither key, so the row is already unusable; the safe repair is the one the app itself offers (a disconnect, or a setting's reset), see _lib.encrypted-columns.mjs.`,
        count: ids.length,
        examples: ids.slice(0, 5).map((id) => ({ pk: id })),
        repair: buildRepair(deleteCols[0], ids, pk),
      });
    }
  }

  return {
    findings,
    meta: { encryptionConfigured: Boolean(keys.current), stillOnPreviousKey },
  };
}
