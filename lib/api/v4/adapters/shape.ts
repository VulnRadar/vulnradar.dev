export type JsonObject = Record<string, unknown>;

export function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The listed keys that are present, in the order listed. Values are handed on
 * as they are, never copied or rewritten: findings, response headers and DNS
 * records are data, and v4 promises them byte for byte.
 */
export function pick(source: JsonObject, keys: readonly string[]): JsonObject {
  const out: JsonObject = {};
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

/** A 32 character hex scan id, or null for anything else. */
export function scanIdOrNull(value: unknown): string | null {
  return typeof value === "string" && /^[0-9a-f]{32}$/.test(value)
    ? value
    : null;
}
