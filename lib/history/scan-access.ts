import { isPublicScanId } from "@/lib/api/path-id";
import { API } from "@/lib/config/client-constants";

/**
 * An id from before the public ids: a bookmark, a `?scan=456` link, a row the
 * page saved a moment ago. v4 takes only the 32 character public id, so a page
 * holding one of these asks the resolver for the public id before it calls v4.
 */
export function isLegacyScanId(raw: string): boolean {
  return /^\d+$/.test(raw);
}

/**
 * What the resolver said about an id the caller holds.
 *
 * "notFound" covers a scan that does not exist and one that is not the
 * caller's, which the server answers identically, so a page can show one
 * message for both without being able to tell them apart.
 */
export type ScanAccess =
  | { kind: "ok"; id: string; owned: boolean; canWrite: boolean }
  | { kind: "notFound" }
  | { kind: "failed" };

/** GET /api/internal/history/resolve?id=: the public id, whether the caller owns the scan, and whether they may manage it. */
export async function resolveScanAccess(
  raw: string,
  signal?: AbortSignal,
): Promise<ScanAccess> {
  try {
    const res = await fetch(
      `${API.HISTORY_RESOLVE}?id=${encodeURIComponent(raw)}`,
      { signal },
    );
    if (res.status === 404) return { kind: "notFound" };
    if (!res.ok) return { kind: "failed" };
    const body = (await res.json().catch(() => null)) as {
      id?: unknown;
      owned?: unknown;
      canWrite?: unknown;
    } | null;
    if (!isPublicScanId(body?.id)) return { kind: "failed" };
    return {
      kind: "ok",
      id: body.id,
      owned: body.owned === true,
      canWrite: body.canWrite === true,
    };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    return { kind: "failed" };
  }
}
