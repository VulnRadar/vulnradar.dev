export type ListViewState = "loading" | "error" | "empty" | "rows";

/**
 * Which of the four views a fetched list shows. Error comes first: a failed
 * request leaves the list at `[]`, and "Nothing here yet" over a panel that
 * could not load reads as the system being healthy. The empty copy is only
 * reachable on `count === 0` with no error, so a panel that sets `error` on a
 * failure (and clears it when the next request starts) can never show it.
 */
export function listViewState(input: {
  loading: boolean;
  error: string | null | undefined;
  count: number;
}): ListViewState {
  const { loading, error, count } = input;
  if (error) return "error";
  if (count > 0) return "rows";
  if (loading) return "loading";
  return "empty";
}
