/**
 * A remediation due date is a calendar date, not an instant.
 *
 * finding_remediation.due_at is a TIMESTAMPTZ, and the date picker sends
 * "2026-12-01", which Postgres stores as midnight UTC. Read back through the
 * reader's local clock that is the evening of Nov 30 anywhere west of
 * Greenwich, so the card and the dialog showed a different day after a reload
 * and "overdue" came on a day early. The rule here: the stored value's UTC date
 * is the date, and "today" is the reader's own calendar day, so a date compares
 * with a date and neither side is moved by a time zone.
 */
function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** A stored due date as the `YYYY-MM-DD` an <input type="date"> holds, or "". */
export function toDateInputValue(due: string | null | undefined): string {
  if (!due) return "";
  const d = new Date(due);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** The reader's calendar day as `YYYY-MM-DD`. */
export function localDateString(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * True when a due date is before today and the finding is still open work, so
 * the "overdue" badge only nags about things that still need doing (not ones
 * already fixed, accepted or marked won't fix). The due day itself is not
 * overdue. Both sides are `YYYY-MM-DD`, which sorts as text.
 */
export function isOverdue(
  due: string | null | undefined,
  status: string,
  now: Date,
): boolean {
  if (status === "fixed" || status === "accepted_risk" || status === "wont_fix")
    return false;
  const day = toDateInputValue(due);
  return day !== "" && day < localDateString(now);
}

/** A `YYYY-MM-DD` value read as a calendar day, whatever zone the reader is in:
 *  `new Date("2026-11-08")` is midnight UTC, the evening before anywhere west
 *  of Greenwich, so it is built from its own local midnight instead. Print it
 *  with the reader's date formatter (`useFormatters().date`). */
export function dueDateAsLocalDay(value: string): Date {
  return new Date(`${value}T00:00:00`);
}
