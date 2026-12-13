import type { V4VerifyResult } from "../public-types";
import type { V4Adapter } from "../types";

import { isRecord, pick } from "./shape";

/**
 * POST /scan/verify. The verified findings and how the AI pass went; v3's
 * `success: true` is what a 2xx already says. The request names the scan as
 * `scanId` (VerifyRequest), which the handler reads in both versions.
 */
export const verifyAdapter: V4Adapter = (body) =>
  isRecord(body)
    ? { body: pick(body, ["findings", "ai"]) as unknown as V4VerifyResult }
    : { body };
