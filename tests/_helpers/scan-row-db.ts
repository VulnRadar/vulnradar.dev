/**
 * A fake of the statements runAiVerification's write opens against one stored
 * scan: BEGIN, SELECT findings ... FOR UPDATE, UPDATE ... SET findings, COMMIT.
 * The store holds the scan's findings between them, so a test can change it
 * while a pass runs (a re-check landing, a second Re-run) and read what the
 * pass left. Anything else goes to `otherwise`.
 */
export interface ScanRowStore {
  findings: unknown[];
}

export function scanRowDb(
  store: ScanRowStore,
  otherwise: (sql: string, params?: unknown[]) => unknown = () => ({
    rows: [],
  }),
) {
  return async (sql: string, params?: unknown[]): Promise<unknown> => {
    const text = String(sql).trim();
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(text)) return { rows: [] };
    if (text.startsWith("SELECT findings FROM scan_history")) {
      return { rows: [{ findings: structuredClone(store.findings) }] };
    }
    if (text.startsWith("UPDATE scan_history SET findings")) {
      store.findings = JSON.parse(String(params?.[0]));
      return { rows: [] };
    }
    return otherwise(sql, params);
  };
}
