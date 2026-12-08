/**
 * What an admin may set on a check from the Engine Feedback panel. Kept apart
 * from check-overrides.ts because the panel needs these numbers and that file
 * reads the database.
 */
export const CHECK_OVERRIDE_ACTIONS = ["suppress", "info"] as const;
export type CheckOverrideAction = (typeof CHECK_OVERRIDE_ACTIONS)[number];

/** Every override expires. There is no permanent one, and nothing sets one on its own. */
export const CHECK_OVERRIDE_MAX_DAYS = 90;
export const CHECK_OVERRIDE_REASON_MAX = 500;

export function isCheckOverrideAction(
  value: unknown,
): value is CheckOverrideAction {
  return (CHECK_OVERRIDE_ACTIONS as readonly unknown[]).includes(value);
}
