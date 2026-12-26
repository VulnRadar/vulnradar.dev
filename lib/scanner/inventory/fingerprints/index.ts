import type { Fingerprint } from "../types";
import { BACKEND_FRAMEWORK_FINGERPRINTS } from "./backend-frameworks";
import { cmsCommerceFingerprints } from "./cms-commerce";
import { frontendServiceFingerprints } from "./frontend-services";
import { panelFingerprints } from "./panels";
import { phpFrameworkFingerprints } from "./php-frameworks";
import { selfHostedFingerprints } from "./self-hosted";
import { SERVER_FINGERPRINTS } from "./servers";

/**
 * Every data module as the one table a scan reads. A product is defined in
 * exactly one module (tests/lib/scanner/inventory/fingerprints/merged.test.ts),
 * so the order here changes nothing about what is found.
 */
export const FINGERPRINTS: readonly Fingerprint[] = [
  ...SERVER_FINGERPRINTS,
  ...BACKEND_FRAMEWORK_FINGERPRINTS,
  ...phpFrameworkFingerprints,
  ...panelFingerprints,
  ...cmsCommerceFingerprints,
  ...selfHostedFingerprints,
  ...frontendServiceFingerprints,
];
