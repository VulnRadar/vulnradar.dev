/**
 * Small readers the path-probe packs share, so a new pack imports them rather
 * than writing its own. Not a pack: index.ts imports only the pack files, and
 * like them this imports no Node module (types.ts says why).
 */

import type { ProbeResponse } from "./types";

/** The content type without its parameters, lowercased: "text/html". */
export function mediaType(r: ProbeResponse): string {
  return (r.headers.get("content-type") ?? "")
    .split(";")[0]!
    .trim()
    .toLowerCase();
}

/** A plain JSON object, not an array or null. */
export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The path the probe was answered from, or its URL as it came if unparseable. */
export function pathOf(r: ProbeResponse): string {
  try {
    return new URL(r.url).pathname;
  } catch {
    return r.url;
  }
}
