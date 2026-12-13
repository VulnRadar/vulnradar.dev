/**
 * What to say when a request to change something important fails.
 *
 * "Failed to delete account." does not tell the reader whether the account is
 * gone, and for an action that cannot be undone that is the one thing they
 * need to know before they try again. Both helpers say plainly that nothing
 * changed. `unchanged` is that clause in lower case, for example "your key was
 * not revoked".
 */

/** The request never got an answer: a dropped connection or a blocked fetch. */
export function networkFailure(unchanged: string): string {
  return `Could not reach the server, so ${unchanged}. Check your connection and try again.`;
}

/** The server answered and refused. Its own sentence says why, when it sent one. */
export function serverFailure(
  unchanged: string,
  message?: string | null,
): string {
  const lead = unchanged.charAt(0).toUpperCase() + unchanged.slice(1);
  const detail = typeof message === "string" ? message.trim() : "";
  return detail ? `${lead}: ${detail}` : `${lead}. Try again.`;
}
