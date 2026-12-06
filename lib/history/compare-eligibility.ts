/**
 * A scan the compare picker can offer: it finished and looked at everything.
 *
 * Its own file so the browser can import it without the SQL module beside it.
 * A failed, cancelled or still-running scan has no findings to diff, and a
 * completed one with an area that never ran (result_meta.incomplete) reads as
 * "fixed" for everything that area would have found.
 */
export function isComparable(row: {
  status?: string | null;
  incomplete?: boolean | null;
}): boolean {
  return row.status === "completed" && !row.incomplete;
}
