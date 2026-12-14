/**
 * Detection registry.
 *
 * Each detection category lives in its own file under ./checks/<category>.ts
 * (the detection function) and ./checks-data/<category>.json (the human-
 * readable metadata: title, description, fix steps, examples). This file
 * aggregates them into a single ordered list and exposes the standard
 * "filter by category" helper used by the scan orchestrator.
 *
 * Why split? With 1000+ checks on the roadmap a single Record<string,Fn>
 * becomes unreadable and unmergeable in source control. Per-category
 * files also make it cheap to run `eslint --fix` or unit-test just one
 * slice of the engine.
 */

import type { Category, Severity, Vulnerability } from "./types";
import { generateId, type EvidenceFn } from "./_helpers";
import { methodForLegacyType } from "./confidence";
import { resolveEvidence } from "./evidence-class";

// ── Category metadata files (one JSON per Category) ─────────────────────────
// Static imports so Next can bundle them at build time. Each file exports
// an array of CheckDef entries.

import headersDefs from "./checks-data/headers.json";
import sslDefs from "./checks-data/ssl.json";
import tlsDefs from "./checks-data/tls.json";
import contentDefs from "./checks-data/content.json";
import cookiesDefs from "./checks-data/cookies.json";
import configurationDefs from "./checks-data/configuration.json";
import informationDisclosureDefs from "./checks-data/information-disclosure.json";
import dnsDefs from "./checks-data/dns.json";
import emailDefs from "./checks-data/email.json";
import apiDefs from "./checks-data/api.json";
import codeDefs from "./checks-data/code.json";
import secretsExtendedDefs from "./checks-data/secrets-extended.json";
import vibeCodeDefs from "./checks-data/vibe-code.json";
import clientSideDefs from "./checks-data/client-side.json";
import supplyChainDefs from "./checks-data/supply-chain.json";
import hostValidationDefs from "./checks-data/host-validation.json";
import reputationDefs from "./checks-data/reputation.json";
import activeProbesDefs from "./checks-data/active-probes.json";

// ── Per-category detector modules ──────────────────────────────────────────
// Each module exports a `detectors` Record<id, EvidenceFn> — detectors
// that return either null (no finding) or an evidence string. The registry
// wraps them with metadata to produce a full Vulnerability.

import { detectors as headerDetectors } from "./checks/headers";
import { detectors as sslDetectors } from "./checks/ssl";
import { detectors as contentDetectors } from "./checks/content";
import { detectors as cookiesDetectors } from "./checks/cookies";
import { detectors as configurationDetectors } from "./checks/configuration";
import { detectors as informationDisclosureDetectors } from "./checks/information-disclosure";
import { detectors as codeDetectors } from "./checks/code";
import { detectors as apiDetectors } from "./checks/api";
import { detectors as secretsExtendedDetectors } from "./checks/secrets-extended";
import { detectors as vibeCodeDetectors } from "./checks/vibe-code";
import { detectors as clientSideDetectors } from "./checks/client-side";
import { detectors as supplyChainDetectors } from "./checks/supply-chain";
import { detectors as hostValidationDetectors } from "./checks/host-validation";
import { pageChecks } from "./checks/page-checks";
import { packChecks, packPageChecks } from "./packs";

// `tls`, `dns`, `email` checks live in their own async modules because they
// need DNS/TLS sockets. Those modules export `run*Checks` entrypoints, not
// per-id functions. They are not imported here — the scan orchestrator
// invokes them directly.

// ── CheckFn shape ──────────────────────────────────────────────────────────
//
// CheckFn takes (url, headers, body) and returns a fully-formed Vulnerability
// (id, title, severity, evidence, fix steps) when the detector matched, or
// null otherwise. Most of the work happens in `buildCheck` below.

export type CheckFn = ((
  url: string,
  headers: Headers,
  body: string,
  /**
   * The URL the finding id is keyed on, when it differs from `url`. `url` is
   * what the detector judges (the page actually fetched, after redirects);
   * this is the URL the scan was requested with, which is what finding ids,
   * triage marks and regression baselines have always been keyed on.
   */
  idUrl?: string,
) => Vulnerability | null) & {
  /**
   * The check id this function was built from. Carried on the function itself
   * because the engine only ever holds the callable, not the def: when a
   * detector throws, this is what lets the scan name the culprit instead of
   * logging an anonymous stack out of 310+ checks. Optional so a hand-written
   * CheckFn (tests) still satisfies the type. ref: AUDIT-012#obs-01
   */
  checkId?: string;
};

// ── CheckDef schema (matches the JSON files) ───────────────────────────────

export interface CheckDef {
  id: string;
  type: string;
  title: string;
  category: Category;
  severity: Severity | string;
  description: string;
  evidence: string;
  riskImpact: string;
  explanation: string;
  fixSteps: string[];
  codeExamples: { label: string; language: string; code: string }[];
  references?: string[];
  /** CWE ID, e.g. "CWE-79". Optional -- see Vulnerability.cwe in types.ts. */
  cwe?: string;
  /** OWASP Top 10 (2021) category, e.g. "A03:2021". Optional, same rules as `cwe`. */
  owasp?: string;
}

// ── Assemble the master list ───────────────────────────────────────────────

interface CategoryBundle {
  category: Category;
  defs: CheckDef[];
  detectors: Record<string, EvidenceFn>;
}

// Defs + detector pairs in display order. `tls`, `dns`, `email` only
// contribute defs (no per-id detector) because they are dispatched from
// async modules instead.
const BUNDLES: CategoryBundle[] = [
  {
    category: "headers",
    defs: headersDefs as CheckDef[],
    detectors: headerDetectors,
  },
  { category: "ssl", defs: sslDefs as CheckDef[], detectors: sslDetectors },
  {
    category: "tls",
    defs: tlsDefs as CheckDef[],
    detectors: {},
  },
  {
    category: "content",
    defs: contentDefs as CheckDef[],
    detectors: contentDetectors,
  },
  {
    category: "cookies",
    defs: cookiesDefs as CheckDef[],
    detectors: cookiesDetectors,
  },
  {
    category: "configuration",
    defs: configurationDefs as CheckDef[],
    detectors: configurationDetectors,
  },
  {
    category: "information-disclosure",
    defs: informationDisclosureDefs as CheckDef[],
    detectors: informationDisclosureDetectors,
  },
  { category: "dns", defs: dnsDefs as CheckDef[], detectors: {} },
  { category: "email", defs: emailDefs as CheckDef[], detectors: {} },
  { category: "api", defs: apiDefs as CheckDef[], detectors: apiDetectors },
  { category: "code", defs: codeDefs as CheckDef[], detectors: codeDetectors },
  {
    category: "secrets-extended",
    defs: secretsExtendedDefs as CheckDef[],
    detectors: secretsExtendedDetectors,
  },
  {
    category: "vibe-code",
    defs: vibeCodeDefs as CheckDef[],
    detectors: vibeCodeDetectors,
  },
  {
    category: "client-side",
    defs: clientSideDefs as CheckDef[],
    detectors: clientSideDetectors,
  },
  {
    category: "supply-chain",
    defs: supplyChainDefs as CheckDef[],
    detectors: supplyChainDetectors,
  },
  {
    category: "host-validation",
    defs: hostValidationDefs as CheckDef[],
    detectors: hostValidationDetectors,
  },
  {
    category: "reputation",
    defs: reputationDefs as CheckDef[],
    detectors: {},
  },
  {
    category: "active-probes",
    defs: activeProbesDefs as CheckDef[],
    detectors: {},
  },
];

// Flattened def list (defs only; detectors attached at build time).
const legacyCheckDefs: CheckDef[] = BUNDLES.flatMap((b) => b.defs);

// Build a {id → detect} map for the registry and a {id → def} map for
// metadata lookups. Detectors that exist in JSON but lack an inline
// detector are still kept in `allCheckDefs` so /finding-types surfaces
// them — the scan orchestrator handles them via async dispatch.
//
// A check ID has exactly one implementation. Copy-pasted detectors once
// drifted into 73 IDs implemented in two or three category files at once,
// and flattening `BUNDLES` in declaration order let whichever module loaded
// last silently win, which in every measured case was NOT the module that
// owns the check's definition. The unreachable copies have been deleted, and
// tests/lib/scanner/registry.test.ts now fails on a second implementation or
// on a detector with no definition (38 of those had accumulated, never run).
//
// The definition's own category is authoritative: look for the detector
// in the bundle that owns the definition first, and only fall back to
// scanning other bundles for the rare case for a detector genuinely
// living outside its category's file.
const bundleByCategory = new Map<Category, CategoryBundle>();
for (const bundle of BUNDLES) bundleByCategory.set(bundle.category, bundle);

/**
 * Check IDs whose implementation deliberately lives outside the category file
 * their definition names, mapped to the bundle that actually owns the code.
 *
 * All eleven below are secret/PII scanners defined in checks-data/content.json
 * (so they stay in the "content" group users see) but implemented once, in
 * checks/secrets-extended.ts, alongside the ~50 sibling `secret-*` detectors
 * that share its placeholder-masking pipeline. Without this map they resolved
 * through the loop underneath, which walks BUNDLES in declaration order and
 * lands on secrets-extended only because no earlier bundle happens to define
 * the same id. Dozens of same-name collisions already exist in this codebase
 * (see the note above), so declaration order is not something to rely on: add
 * one copy-pasted `credit-card-pattern` to, say, api.ts and the resolution
 * would silently move to a different implementation. ref: AUDIT-009#dup-11
 */
const DETECTOR_HOME: Record<string, Category> = {
  "token-exposure": "secrets-extended",
  "jwt-in-url": "secrets-extended",
  "jwt-in-html": "secrets-extended",
  "internal-ip-exposed": "secrets-extended",
  "aws-metadata-reference": "secrets-extended",
  "base64-credentials": "secrets-extended",
  "s3-bucket-exposed": "secrets-extended",
  "firebase-config-exposed": "secrets-extended",
  "credit-card-pattern": "secrets-extended",
  "ssn-pattern": "secrets-extended",
  "phone-number-leak": "secrets-extended",
};

function resolveDetector(def: CheckDef): EvidenceFn | undefined {
  const home = DETECTOR_HOME[def.id];
  if (home) {
    const fn = bundleByCategory.get(home)?.detectors[def.id];
    if (fn) return fn as EvidenceFn;
  }
  const owner = bundleByCategory.get(def.category);
  const ownFn = owner?.detectors[def.id];
  if (ownFn) return ownFn as EvidenceFn;
  for (const bundle of BUNDLES) {
    const fn = bundle.detectors[def.id];
    if (fn) return fn as EvidenceFn;
  }
  return undefined;
}

/** Exported so the registry test can assert the map has not gone stale: every
 *  id here must still be implemented in the bundle it names, and the bundle
 *  named must actually be the one whose detector runs. */
export const detectorHomes: Readonly<Record<string, Category>> = DETECTOR_HOME;

const detectorMap: Record<string, EvidenceFn> = {};
for (const def of legacyCheckDefs) {
  const fn = resolveDetector(def);
  if (fn) detectorMap[def.id] = fn;
}

// Synthetic definitions for checks written against the newer `PageCheck`
// interface (lib/scanner/checks/page-checks/**) so category counts and
// /finding-types lookups include them without a second bookkeeping path.
// A checks-data entry filed under a PageCheck's own id is that check's
// write-up for its /checks page (the page reads checks-data only), so the
// legacy entry stands and the synthetic one is skipped.
const legacyIds = new Set(legacyCheckDefs.map((d) => d.id));
const packIds = new Set(packChecks.map(({ check }) => check.id));
const pageCheckDefs: CheckDef[] = pageChecks
  .filter((pc) => !legacyIds.has(pc.id) && !packIds.has(pc.id))
  .map((pc) => ({
    id: pc.id,
    type: pc.method,
    title: pc.title,
    category: pc.category,
    severity: pc.severity,
    description: pc.description,
    evidence: pc.description,
    riskImpact: pc.riskImpact,
    explanation: pc.explanation,
    fixSteps: pc.fixSteps,
    codeExamples: pc.codeExamples,
    references: pc.references ?? [],
  }));

// A check pack carries its own write-up, so unlike a PageCheck its id may not
// also be a checks-data entry. Its page checks are in `pageChecks` (spread
// there from the packs); any other kind sharing an id with one is a clash.
const packPageIds = new Set(packPageChecks.map((c) => c.id));
const pageCheckIds = new Set(pageChecks.map((pc) => pc.id));
const packCheckDefs: CheckDef[] = packChecks.map(({ check, method }) => {
  if (
    legacyIds.has(check.id) ||
    (!packPageIds.has(check.id) && pageCheckIds.has(check.id))
  ) {
    throw new Error(`Check pack id ${check.id} is already a check`);
  }
  return {
    id: check.id,
    type: method,
    title: check.title,
    category: check.category,
    severity: check.severity,
    description: check.description,
    evidence: check.description,
    riskImpact: check.riskImpact,
    explanation: check.explanation,
    fixSteps: check.fixSteps,
    codeExamples: check.codeExamples,
    references: check.references,
    cwe: check.cwe,
    owasp: check.owasp,
  };
});

export const allCheckDefs: CheckDef[] = [
  ...legacyCheckDefs,
  ...pageCheckDefs,
  ...packCheckDefs,
];

const defById: Record<string, CheckDef> = {};
for (const def of allCheckDefs) {
  defById[def.id] = def;
}

// ── Build executable CheckFn list (def + detector) ─────────────────────────

function detectionMethodForType(type: string): string {
  switch (type) {
    case "header-missing":
    case "header-present":
      return "HTTP header presence check";
    case "header":
      return "HTTP header analysis";
    case "header-value":
      return "HTTP header value analysis";
    case "network-probe":
      return "Live follow-up network request";
    case "combined":
      return "Combined header and body analysis";
    case "url-check":
      return "URL pattern analysis";
    case "body-pattern":
      return "Response body pattern matching";
    default:
      return "Pattern analysis";
  }
}

/**
 * Builds a full Vulnerability from a CheckDef + an already-produced evidence
 * string. Factored out of buildCheck below so a check whose real detection
 * can't fit the synchronous (url, headers, body) => string|null contract --
 * e.g. execute-scan.ts's sourcemap-sourcescontent-exposed, an async
 * follow-up fetch -- can still produce a finding with the exact same
 * metadata shape (confidence, detectionMethod, cwe/owasp) as every
 * registry-driven check, instead of hand-rolling a parallel construction.
 */
export function buildVulnerabilityFromEvidence(
  def: CheckDef,
  url: string,
  evidence: string,
): Vulnerability {
  // The same table a PageCheck reads (METHOD_CONFIDENCE plus the per-check
  // calibration), so a body-pattern match means one number whichever kind of
  // check found it. This file used to keep its own, which disagreed.
  const { confidence } = resolveEvidence(
    def.id,
    methodForLegacyType(def.type),
    undefined,
    { evidence },
  );
  const detectionMethod = detectionMethodForType(def.type);
  return {
    id: generateId(def.id, url),
    title: def.title,
    severity: (def.severity as string).toLowerCase() as Severity,
    category: def.category,
    description: def.description,
    evidence,
    riskImpact: def.riskImpact,
    explanation: def.explanation,
    fixSteps: def.fixSteps,
    codeExamples: def.codeExamples,
    references: def.references ?? [],
    confidence,
    detectionMethod,
    ...(def.cwe ? { cwe: def.cwe } : {}),
    ...(def.owasp ? { owasp: def.owasp } : {}),
  };
}

function buildCheck(def: CheckDef): CheckFn | null {
  const detect = detectorMap[def.id];
  if (!detect) return null;
  const fn: CheckFn = (url, headers, body, idUrl): Vulnerability | null => {
    const evidence = detect(url, headers, body);
    if (!evidence) return null;
    return buildVulnerabilityFromEvidence(def, idUrl ?? url, evidence);
  };
  fn.checkId = def.id;
  return fn;
}

// All synchronous checks (def + detector present). The async modules
// (tls/dns/email) are dispatched from the scan orchestrator directly.
export const allChecks: CheckFn[] = allCheckDefs
  .map(buildCheck)
  .filter((fn): fn is CheckFn => fn !== null);

// ── Per-category helpers ────────────────────────────────────────────────────

const checksByCategoryCache = new Map<string, CheckFn[]>();

export function getChecksByCategory(categories: Category[]): CheckFn[] {
  if (!categories || categories.length === 0) return allChecks;
  const cacheKey = [...categories].sort().join(",");
  const cached = checksByCategoryCache.get(cacheKey);
  if (cached) return cached;
  const allowed = new Set<Category>(categories);
  const result = allCheckDefs
    .filter((d) => allowed.has(d.category))
    .map(buildCheck)
    .filter((fn): fn is CheckFn => fn !== null);
  checksByCategoryCache.set(cacheKey, result);
  return result;
}

export function getCategoryCounts(): Record<Category, number> {
  const out = {} as Record<Category, number>;
  for (const cat of BUNDLES.map((b) => b.category)) out[cat] = 0;
  for (const def of allCheckDefs) {
    out[def.category] = (out[def.category] || 0) + 1;
  }
  return out;
}

export function getCheckDef(id: string): CheckDef | undefined {
  return defById[id];
}
