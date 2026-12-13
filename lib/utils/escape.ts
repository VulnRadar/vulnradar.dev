/**
 * Escape the LIKE metacharacters so a search is a literal substring.
 *
 * Without this a "_" typed into a search box matches any single character and
 * a bare "%" matches every row, which turns a search into a full listing.
 * Only correct paired with `ESCAPE '\'` on the LIKE or ILIKE it feeds.
 */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/** Escape a string so `new RegExp` matches it literally. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
