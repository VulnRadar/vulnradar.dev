import { escapeCsv } from "@/lib/ui/download";
import type { ScanRecord } from "./history-types";

/**
 * CSV for the rows ticked in select mode. Built in the browser from the rows
 * the list already holds: nothing is requested, so what is exported is exactly
 * what is on screen.
 *
 * A scanned URL is attacker-chosen text, so every cell goes through escapeCsv,
 * which quotes it and neutralises a spreadsheet formula.
 */

export function scansToCsv(scans: ScanRecord[]): string {
  const rows = [
    [
      "url",
      "scanned_at",
      "status",
      "findings",
      "critical",
      "high",
      "medium",
      "low",
      "info",
      "tags",
    ],
    ...scans.map((s) => [
      s.url,
      s.scannedAt,
      s.status ?? "completed",
      s.findingsCount,
      s.summary.critical ?? 0,
      s.summary.high ?? 0,
      s.summary.medium ?? 0,
      s.summary.low ?? 0,
      s.summary.info ?? 0,
      (s.tags ?? []).map((t) => t.tag).join(" "),
    ]),
  ];
  return rows
    .map((row) => row.map((v) => escapeCsv(String(v))).join(","))
    .join("\r\n");
}
