/**
 * Every check pack, collected. Adding a check is an entry in one pack file
 * (types.ts says what each kind holds); nothing here changes for it.
 *
 * Static imports so Next bundles them. This module stays free of the
 * checks-data JSON and the page-check modules, so the clash with those ids is
 * refused by lib/scanner/registry.ts, which loads both anyway. Nothing that
 * runs in the browser imports it: the safety rating reads the declared tiers
 * from tiers.generated.json (tests/lib/scanner/packs/pack-tiers.test.ts).
 */

import type { DetectionMethod, CheckHit } from "../check-types";
import { CLASS_RANGE, inClassRange, resolveEvidence } from "../evidence-class";
import { generateId, hitDistinguisher } from "../_helpers";
import type { Vulnerability } from "../types";
import type {
  AnyPackCheck,
  CheckPack,
  DnsPackCheck,
  PackCheckMeta,
  PackPageCheck,
  PathProbeCheck,
  ReferencedResourceCheck,
  TlsPackCheck,
} from "./types";

import { pack as cspDepth } from "./csp-depth";
import { pack as transportHeaders } from "./transport-headers";
import { pack as tlsDepth } from "./tls-depth";
import { pack as dnsEmailDepth } from "./dns-email-depth";
import { pack as cookiesSession } from "./cookies-session";
import { pack as exposedVcsConfig } from "./exposed-vcs-config";
import { pack as exposedBackupsLogs } from "./exposed-backups-logs";
import { pack as adminDevtools } from "./admin-devtools";
import { pack as cmsFrameworks } from "./cms-frameworks";
import { pack as jsRuntime } from "./js-runtime";
import { pack as crossOrigin } from "./cross-origin";
import { pack as authSurface } from "./auth-surface";
import { pack as apiExposure } from "./api-exposure";
import { pack as cloudStorage } from "./cloud-storage";
import { pack as takeoverProof } from "./takeover-proof";
import { pack as clientSecrets } from "./client-secrets";
import { pack as supplyChainScripts } from "./supply-chain-scripts";
import { pack as errorDisclosure } from "./error-disclosure";

export const PACKS: readonly CheckPack[] = [
  cspDepth,
  transportHeaders,
  tlsDepth,
  dnsEmailDepth,
  cookiesSession,
  exposedVcsConfig,
  exposedBackupsLogs,
  adminDevtools,
  cmsFrameworks,
  jsRuntime,
  crossOrigin,
  authSurface,
  apiExposure,
  cloudStorage,
  takeoverProof,
  clientSecrets,
  supplyChainScripts,
  errorDisclosure,
];

/** The detection method each non-page kind stands on. */
export const TLS_PACK_METHOD: DetectionMethod = "tls-handshake";
export const DNS_PACK_METHOD: DetectionMethod = "dns-record";
export const PROBE_PACK_METHOD: DetectionMethod = "network-probe";

/**
 * The confidence a pack check starts at: its own value when it set one,
 * otherwise its method's default when that method's class is the class it
 * declared, otherwise the class's base.
 */
export function packBaseConfidence(
  check: PackCheckMeta,
  method: DetectionMethod,
): number {
  return resolveEvidence(check.id, method, check.confidence, {}, check)
    .confidence;
}

/**
 * A pack check's hit as a finding, for the kinds the engine does not run (the
 * engine builds page findings itself). An array result folds each hit into its
 * id, the rule engine.ts applies, so one hit's id does not change when a
 * second appears.
 */
export function packFinding(
  check: PackCheckMeta,
  method: DetectionMethod,
  hit: CheckHit,
  url: string,
  distinguish: boolean,
): Vulnerability {
  const { confidence } = resolveEvidence(
    check.id,
    method,
    hit.confidence ?? check.confidence,
    { evidence: hit.evidence, evidenceExcerpts: hit.excerpts },
    check,
  );
  return {
    id: generateId(
      check.id,
      url,
      distinguish ? hitDistinguisher(hit) : undefined,
    ),
    title: check.title,
    severity: hit.severity ?? check.severity,
    category: check.category,
    description: check.description,
    evidence: hit.evidence,
    riskImpact: check.riskImpact,
    explanation: check.explanation,
    fixSteps: check.fixSteps,
    codeExamples: check.codeExamples,
    references: check.references,
    cwe: check.cwe,
    owasp: check.owasp,
    confidence,
    detectionMethod: method,
    ...(hit.excerpts ? { evidenceExcerpts: hit.excerpts } : {}),
    ...(hit.component ? { component: hit.component } : {}),
  };
}

/** Every pack's checks of one kind, in pack order. */
function collect<T>(pick: (pack: CheckPack) => readonly T[]): readonly T[] {
  return PACKS.flatMap((pack) => pick(pack));
}

const rawPageChecks = collect((p) => p.pageChecks);

export const packTlsChecks: readonly TlsPackCheck[] = collect(
  (p) => p.tlsChecks,
);
export const packDnsChecks: readonly DnsPackCheck[] = collect(
  (p) => p.dnsChecks,
);
export const packPathProbes: readonly PathProbeCheck[] = collect(
  (p) => p.pathProbes,
);
export const packReferenced: readonly ReferencedResourceCheck[] = collect(
  (p) => p.referenced,
);

export interface PackCheckEntry {
  check: AnyPackCheck;
  method: DetectionMethod;
}

/** Every pack check of every kind, as declared, with the method its findings carry. */
export const packChecks: readonly PackCheckEntry[] = [
  ...rawPageChecks.map((check) => ({ check, method: check.method })),
  ...packTlsChecks.map((check) => ({ check, method: TLS_PACK_METHOD })),
  ...packDnsChecks.map((check) => ({ check, method: DNS_PACK_METHOD })),
  ...packPathProbes.map((check) => ({ check, method: PROBE_PACK_METHOD })),
  ...packReferenced.map((check) => ({ check, method: PROBE_PACK_METHOD })),
];

/** `{ checkId -> dedupeGroup }` for every pack check of every kind that declared one. */
export const packCheckGroups: Record<string, string> = Object.fromEntries(
  packChecks.flatMap(({ check }) =>
    check.dedupeGroup ? [[check.id, check.dedupeGroup]] : [],
  ),
);

/**
 * Refuses, at import, a pack check whose id another pack check already has or
 * whose confidence sits outside its evidence class's range. Exported so the
 * test can prove both refusals on packs it builds.
 */
export function assertValidPackChecks(entries: readonly PackCheckEntry[]) {
  const seen = new Set<string>();
  for (const { check } of entries) {
    if (seen.has(check.id))
      throw new Error(`Duplicate check pack id: ${check.id}`);
    seen.add(check.id);
    if (
      check.confidence !== undefined &&
      !inClassRange(check.evidenceClass, check.confidence)
    ) {
      const [low, high] = CLASS_RANGE[check.evidenceClass];
      throw new Error(
        `Check pack id ${check.id}: confidence ${check.confidence} is outside ${check.evidenceClass} (${low} to ${high})`,
      );
    }
  }
}

assertValidPackChecks(packChecks);

/**
 * The engine reads a page check's `confidence` as its default, so each starts
 * at the base its class and method give rather than METHOD_CONFIDENCE alone.
 * Built after the check above, which has to see the declared value.
 */
export const packPageChecks: readonly PackPageCheck[] = rawPageChecks.map(
  (check) => ({
    ...check,
    confidence: packBaseConfidence(check, check.method),
  }),
);
