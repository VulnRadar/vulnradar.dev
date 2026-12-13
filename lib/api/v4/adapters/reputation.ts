import type { V4Reputation } from "../public-types";
import type { V4Adapter } from "../types";

import { isRecord, pick } from "./shape";

/** GET /scan/reputation. `scanId` is the source scan's public id (B1). */
export const reputationAdapter: V4Adapter = (body) => {
  if (!isRecord(body)) return { body };
  const reputation = {
    ...pick(body, [
      "known",
      "host",
      "dangerScore",
      "verdict",
      "severityCounts",
      "lastScannedAt",
    ]),
    scanId: body.scanPublicId ?? null,
    ...pick(body, ["matchType", "scannedUrl"]),
  };
  return { body: reputation as unknown as V4Reputation };
};
