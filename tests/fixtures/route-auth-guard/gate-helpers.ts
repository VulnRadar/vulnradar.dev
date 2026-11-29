import { getSession } from "@/lib/auth";

/**
 * Stands in for a lib/ module in the route-auth-guard fixtures: one exported
 * helper that calls a gate in its own body, which counts, and one that only
 * reaches it through a function local to this module, which does not. The
 * walk follows one import, into one body.
 */

export async function sessionOrNull() {
  return getSession();
}

async function lookUp() {
  return getSession();
}

export async function sessionThroughLocal() {
  return lookUp();
}
