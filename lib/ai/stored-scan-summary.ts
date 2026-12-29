import pool from "@/lib/database/db";
import { generateScanSummary } from "./scan-summary";
import { maskSecrets } from "@/lib/scanner/mask-secrets.mjs";
import type { ScanResult } from "@/lib/scanner/types";

/** What a summary reads off a scan_history row. */
export const SUMMARY_COLUMNS =
  "id, url, scanned_at, duration, findings, summary, response_headers, result_meta, authenticated";

export interface SummaryRow {
  id: number;
  url: string;
  scanned_at: string;
  duration: number;
  findings: unknown;
  summary: ScanResult["summary"];
  response_headers: Record<string, string> | null;
  /** checksRun, dangerScore, incomplete and the rest of the scan's extras. */
  result_meta: Partial<ScanResult> | null;
  authenticated: boolean | null;
}

/** Write the AI summary of a stored scan and save it on that scan. Null when
 *  the provider gave none, and then nothing is saved. */
export async function summarizeStoredScan(
  row: SummaryRow,
  userId: number,
  usingOwnAi: boolean,
): Promise<string | null> {
  const summary = await generateScanSummary(
    {
      url: row.url,
      scannedAt: row.scanned_at,
      duration: row.duration,
      findings: Array.isArray(row.findings) ? row.findings : [],
      summary: row.summary,
      responseHeaders: row.response_headers || undefined,
      authenticated: row.authenticated || false,
      ...row.result_meta,
    },
    userId,
    usingOwnAi,
  );
  if (!summary) return null;
  const text = maskSecrets(summary);
  // Merged, not overwritten: result_meta already holds the scan's extras.
  await pool.query(
    `UPDATE scan_history
     SET result_meta = COALESCE(result_meta, '{}'::jsonb) || $1::jsonb
     WHERE id = $2 AND user_id = $3`,
    [JSON.stringify({ aiSummary: text }), row.id, userId],
  );
  return text;
}
