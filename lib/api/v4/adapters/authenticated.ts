import type { V4AuthenticatedScan } from "../public-types";
import type { V4Adapter } from "../types";

import { projectScan, scanIdOf } from "./scan";
import { isRecord } from "./shape";

/**
 * POST /scan/authenticated. Synchronous, so the answer is the Scan itself
 * plus `persisted`; `id` is null when the row was not saved, because then
 * there is nothing to address by it.
 */
export const authenticatedAdapter: V4Adapter = (body) => {
  if (!isRecord(body)) return { body };
  const persisted = body.persisted === true;
  const scan = projectScan(body, persisted ? (scanIdOf(body) ?? null) : null);
  return {
    body: { ...scan, persisted } as V4AuthenticatedScan,
  };
};
