import { escapeCsv } from "@/lib/ui/download";

/**
 * The audit export's columns. The first eleven are the columns the export
 * has always had, in the same order, so a parser keyed on position keeps
 * working; the event columns follow.
 */
export const AUDIT_EXPORT_COLUMNS = [
  "id",
  "created_at",
  "action",
  "admin_id",
  "admin_email",
  "admin_name",
  "target_user_id",
  "target_email",
  "target_name",
  "ip_address",
  "details",
  "actor_kind",
  "subsystem",
  "severity",
  "actor_label",
  "target_type",
  "target_ref",
  "request_id",
  "metadata",
] as const;

/**
 * Where an export stops. System events make the retained log far larger than
 * staff actions alone, and a stream with no end holds a connection for as
 * long as the client keeps reading.
 */
export const AUDIT_EXPORT_MAX_ROWS = 1_000_000;

export type AuditExportRow = Record<
  (typeof AUDIT_EXPORT_COLUMNS)[number],
  unknown
>;

/**
 * One cell. Every value goes through escapeCsv: a display name, a detail or a
 * Stripe error string is text someone else wrote, and quoting alone does not
 * stop a spreadsheet evaluating `=HYPERLINK(...)` once it strips the quotes.
 * Metadata is one JSON string in its cell.
 */
export function auditCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return escapeCsv(value.toISOString());
  if (typeof value === "object") return escapeCsv(JSON.stringify(value));
  return escapeCsv(String(value));
}

export const AUDIT_CSV_HEADER = AUDIT_EXPORT_COLUMNS.join(",");

export function auditCsvRow(row: Partial<AuditExportRow>): string {
  return AUDIT_EXPORT_COLUMNS.map((col) => auditCsvCell(row[col])).join(",");
}
