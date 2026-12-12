/**
 * What SaveConfirmationModal tells the user when a save did not go through.
 *
 * Its `onConfirm` can fail two ways: resolve with `{ ok: false, error? }` (a
 * fetch wrapper that reports the server's refusal rather than rejecting) or
 * throw. Both used to end in the modal quietly going back to its form, with
 * the reason sitting in the page's own banner underneath the scrim. These two
 * functions are the single place that turns either shape into one sentence.
 */
export const SAVE_FAILED_MESSAGE = "Your changes were not saved. Try again.";

/**
 * SAVE_FAILED_MESSAGE stands for "no reason was given", and it is also an
 * identifier: the places that show a failure swap it for the reader's
 * language (`common.saveFailed`), and any other message, which is the
 * server's or the caller's own, is shown as it came.
 */
export function readableSaveMessage(
  message: string,
  translatedDefault: string,
): string {
  return message === SAVE_FAILED_MESSAGE ? translatedDefault : message;
}

export type SaveOutcome = { ok: boolean; error?: string } | void;

/** The message for a resolved outcome, or null when the save went through. */
export function saveFailureMessage(outcome: SaveOutcome): string | null {
  if (!outcome || outcome.ok !== false) return null;
  return outcome.error?.trim() || SAVE_FAILED_MESSAGE;
}

/** The message for a rejected `onConfirm`. */
export function saveThrownMessage(err: unknown): string {
  return err instanceof Error && err.message.trim()
    ? err.message
    : SAVE_FAILED_MESSAGE;
}
