import { PREFIX } from "@/lib/api/route-registry";

import type { V4ScanCreated } from "../public-types";
import type { V4Adapter } from "../types";

import { projectQuota } from "./quota";
import { isRecord, scanIdOrNull } from "./shape";

/** Where a created scan is polled, for the Location header. */
export function scanStatusLocation(id: string): string {
  return `${PREFIX.V4}/scan/status/${encodeURIComponent(id)}`;
}

/**
 * POST /scan and POST /scan/crawl. The scan has been accepted, not finished,
 * so v4 answers 202 with the status URL in Location and only the id, the
 * state and the quota in the body: no numeric scanId, and no status URL in
 * the body to keep in step with the header.
 */
export const scanCreateAdapter: V4Adapter = (body, { status }) => {
  if (!isRecord(body)) return { body };
  const id = scanIdOrNull(body.publicId);
  const quota = projectQuota(body.quota);
  const created = {
    id,
    status: "pending",
    ...(quota ? { quota } : {}),
  } as V4ScanCreated;
  return {
    status: status === 200 ? 202 : status,
    ...(id ? { headers: { Location: scanStatusLocation(id) } } : {}),
    body: created,
  };
};
