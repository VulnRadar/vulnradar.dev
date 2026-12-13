/**
 * The Error ID a visitor sees on the 500 page: the `digest` Next.js puts on a
 * server-side error, carried into the stored error row the same way
 * lib/database/request-context.ts carries the request id.
 *
 * Its own module, not a field in request-context.ts's store, so
 * lib/logging/request-error.ts can enter it without importing the database
 * client the capture writes through. Node-only (node:async_hooks).
 */
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * What the Error Logs lookup accepts, and therefore what is worth storing: a
 * digest outside this shape could never be found by it, and stays readable
 * in the row's redacted detail text instead.
 */
export const ERROR_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const storage = new AsyncLocalStorage<string>();

/** Trimmed and cut to 64 characters, or null when nothing usable is left. */
export function normalizeErrorDigest(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cut = value.trim().slice(0, 64);
  return ERROR_ID_PATTERN.test(cut) ? cut : null;
}

/** Run `fn` with `digest` as the ambient Error ID, when it is a usable one. */
export function runWithErrorDigest<T>(digest: unknown, fn: () => T): T {
  const normalized = normalizeErrorDigest(digest);
  return normalized ? storage.run(normalized, fn) : fn();
}

/** The ambient Error ID, or null outside runWithErrorDigest. */
export function currentErrorDigest(): string | null {
  return storage.getStore() ?? null;
}
