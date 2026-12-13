import { detect } from "./engine";
import { FINGERPRINTS } from "./fingerprints";
import { buildInventoryInput } from "./input";
import type { Detection } from "./types";

export { FINGERPRINTS } from "./fingerprints";
export {
  correlateDetections,
  __resetCorrelationCacheForTests,
  type CveStatus,
} from "./correlate";
export { CATEGORY_PRIORITY, CERTAIN_CONFIDENCE } from "./engine";
export { normalizeVersion } from "./version";
export { evidenceSource } from "./source-label";
export type { Detection, SoftwareCategory, VersionKind } from "./types";

/** The software one response shows, read against every fingerprint table. Never throws. */
export function detectSoftware(
  headers: Headers,
  body: string,
  url: string,
): Detection[] {
  return detect(buildInventoryInput(headers, body, url), FINGERPRINTS);
}
