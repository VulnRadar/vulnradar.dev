import { sessionOrNull } from "./gate-helpers";

/**
 * A helper whose gate is a second import away. The walk stops after one
 * import, so a handler that only calls this is reported: a gate buried that
 * deep is not one a reviewer reading the route can see.
 */
export async function twoImportsAway() {
  return sessionOrNull();
}
