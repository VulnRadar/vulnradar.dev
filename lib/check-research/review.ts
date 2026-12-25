/**
 * Existing checks held against the advisories a run just read.
 *
 * Every comparison is code. For a check this server added (approved, enabled
 * or disabled), the fresh advisory for its CVE on its product decides:
 * changed ranges, a new CVSS score that moves the severity, or a new CISA KEV
 * listing give an update proposal carrying the new definition (the check's
 * own prose kept); a Rejected CVE or a withdrawn OSV record gives a retire
 * proposal. A built-in check cannot change in-app, since it is shipped code,
 * so the same comparisons against it give an upstream proposal only: text an
 * admin can send to the project (export.ts).
 *
 * The model is asked for nothing here; run.ts asks it for the one-paragraph
 * reason a proposal shows, and falls back to the change list when it cannot.
 * A change already proposed for the same check (same definition, whatever
 * became of it) is not proposed again.
 */

import { KNOWN_ADVISORIES } from "@/lib/scanner/checks/page-checks/libraries";
import { severityFromCvssScore } from "@/lib/scanner/cvss";
import { packVersionChecks } from "@/lib/scanner/packs";
import type { VersionPackCheck, VersionRange } from "@/lib/scanner/packs/types";
import type { CveIndex } from "@/lib/scanner/builtin-cve-index";
import type { Severity } from "@/lib/scanner/types";
import { describeRange, rangesCover } from "@/lib/scanner/version-range";
import { type Advisory, advisorySeverity, cleanReferences } from "./advisory";
import { hashDefinition } from "./definition";
import { z } from "zod";
import type { AiEndpoint } from "@/lib/ai/transport";
import {
  advisoryKey,
  askModel,
  type ChatCall,
  cleanProse,
  enforceFixVersions,
  parseJsonObject,
  type TokenMeter,
  upgradeStep,
} from "./draft";
import {
  buildReasonPrompt,
  FIELD_LIMITS,
  REASON_MAX_TOKENS,
  REASON_SYSTEM_PROMPT,
} from "./prompt";

/** An approved, enabled or disabled instance check, read and parsed. */
export interface LiveCheck {
  checkId: string;
  definition: VersionPackCheck;
  sourceAdvisories: readonly string[];
}

/** A built-in check's view of one CVE, as much as the shipped data says. */
export interface BuiltinEntry {
  checkId: string;
  cve: string;
  /** Absent for a check that names the CVE in its text only. */
  product?: string;
  ranges?: readonly VersionRange[];
  /** The score the shipped data recorded, when it records one. */
  cvssScore?: number;
  /** Whether the shipped data marks it KEV-listed; undefined when it cannot say. */
  kev?: boolean;
  /** The whole definition, for a built-in version check. */
  definition?: VersionPackCheck;
}

/** An update, retire or upstream proposal already stored, in any status. */
export interface ExistingProposal {
  targetCheckId: string;
  proposal: "update" | "retire" | "upstream";
  definition: unknown;
}

export interface ProposalPlan {
  proposal: "update" | "retire" | "upstream";
  targetCheckId: string;
  /** Its id is a placeholder until run.ts allocates one. */
  definition: VersionPackCheck;
  advisory: Advisory;
  /** What changed, in sentences code wrote; the model explains these. */
  changes: string[];
  /** A sentence code adds after the reason, whatever the model writes. */
  note: string | null;
}

export interface ReviewInput {
  checks: readonly LiveCheck[];
  builtins: readonly BuiltinEntry[];
  advisories: readonly Advisory[];
  existing: readonly ExistingProposal[];
  productName: (key: string) => string;
}

const ENGINE_FEEDBACK_NOTE = (checkId: string) =>
  `Until a release ships this, an Engine Feedback override for ${checkId} can soften or hide its finding on this server.`;

/** The definition without its id, so a proposal made under another id still matches. */
const changeHash = (definition: unknown) =>
  hashDefinition({ ...(definition as Record<string, unknown>), id: "" });

const rangeKey = (r: VersionRange) =>
  `${r.introduced}|${r.fixed ?? ""}|${r.lastAffected ?? ""}`;

export function sameRanges(
  a: readonly VersionRange[],
  b: readonly VersionRange[],
): boolean {
  const left = new Set(a.map(rangeKey));
  const right = new Set(b.map(rangeKey));
  return left.size === right.size && [...left].every((k) => right.has(k));
}

const words = (ranges: readonly VersionRange[]) =>
  ranges.length > 0 ? ranges.map(describeRange).join("; ") : "no range";

function sourceName(a: Advisory): string {
  return a.source === "nvd" ? "NVD" : "OSV";
}

/**
 * The advisory for this CVE on this product: the one the check was drafted
 * from when it is here, else OSV before NVD, since OSV's ranges are what a
 * check is written in.
 */
function freshFor(
  cves: readonly string[],
  product: string | undefined,
  advisories: readonly Advisory[],
  preferred: readonly string[] = [],
): Advisory | undefined {
  const wanted = new Set(cves.map((c) => c.toUpperCase()));
  const candidates = advisories.filter(
    (a) =>
      (product === undefined || a.product === product) &&
      a.cveIds.some((c) => wanted.has(c)),
  );
  return (
    candidates.find((a) => preferred.includes(advisoryKey(a))) ??
    candidates.find((a) => a.source === "osv") ??
    candidates[0]
  );
}

interface Change {
  changes: string[];
  ranges: readonly VersionRange[];
  severity: Severity;
  kev: VersionPackCheck["kev"];
  cvss: VersionPackCheck["cvss"];
  newKev: boolean;
}

/** What the fresh advisory changes about a check, empty when nothing does. */
function compare(
  current: {
    ranges?: readonly VersionRange[];
    severity?: Severity;
    /** null: the check has no score, so any score is new; undefined: cannot say. */
    cvssScore?: number | null;
    kev?: boolean;
    cvss?: VersionPackCheck["cvss"];
    kevEntry?: VersionPackCheck["kev"];
  },
  a: Advisory,
): Change {
  const changes: string[] = [];
  let ranges = current.ranges ?? a.ranges;
  if (
    current.ranges &&
    a.ranges.length > 0 &&
    !sameRanges(current.ranges, a.ranges) &&
    // Only part of this advisory could be read, so a check that covers more
    // than that part is not shown to be wrong.
    !(a.publishedRanges && rangesCover(current.ranges, a.ranges))
  ) {
    changes.push(
      `The affected range changed: it was ${words(current.ranges)}; ${sourceName(a)} now says ${words(a.ranges)}.`,
    );
    ranges = a.ranges;
  }
  const newKev = !!a.kev && current.kev === false;
  if (newKev) {
    changes.push(
      `CISA added ${a.cveIds.join(", ")} to its Known Exploited Vulnerabilities catalog on ${a.kev!.dateAdded}.`,
    );
  }
  const newCvss =
    !!a.cvss &&
    current.cvssScore !== undefined &&
    current.cvssScore !== a.cvss.score;
  const fresh = advisorySeverity(a);
  let severity = current.severity ?? fresh ?? "medium";
  if ((newCvss || newKev) && fresh && fresh !== current.severity) {
    changes.push(
      `The severity moves from ${current.severity ?? "unrated"} to ${fresh}${newCvss ? ` (CVSS ${a.cvss!.score})` : ""}.`,
    );
    severity = fresh;
  }
  return {
    changes,
    ranges,
    severity,
    kev: a.kev ? { dateAdded: a.kev.dateAdded } : current.kevEntry,
    cvss: newCvss ? { ...a.cvss! } : current.cvss,
    newKev,
  };
}

/** A version check for a built-in that is not one, written from the facts alone. */
function templateDefinition(
  entry: BuiltinEntry,
  a: Advisory,
  name: string,
  ranges: readonly VersionRange[],
): VersionPackCheck {
  const cves = a.cveIds.length > 0 ? a.cveIds : [entry.cve];
  return {
    id: "instance-pending",
    product: a.product,
    cves: [...cves],
    ...(a.ghsaIds[0] ? { ghsa: a.ghsaIds[0] } : {}),
    ranges: ranges.map((r) => ({ ...r })),
    severity: advisorySeverity(a) ?? "medium",
    ...(a.kev ? { kev: { dateAdded: a.kev.dateAdded } } : {}),
    ...(a.cvss ? { cvss: { ...a.cvss } } : {}),
    ...(a.cwe[0] ? { cwe: a.cwe[0] } : {}),
    title: `${name} ${cves.join(", ")}`.slice(0, 200),
    description: `The ${name} version this host reports is one ${cves.join(", ")} affects.`,
    riskImpact: `A site running an affected ${name} release is exposed to ${cves.join(", ")}${a.kev ? ", which CISA lists as exploited in the wild" : ""}.`,
    explanation: `The software inventory proved an exact ${name} version inside the range published for ${cves.join(", ")}: ${words(ranges)}.`,
    fixSteps: [upgradeStep(name, ranges)],
    references: cleanReferences(a.references),
    evidenceClass: "observed",
  };
}

export function reviewChecks(input: ReviewInput): ProposalPlan[] {
  const seen = new Set(
    input.existing.map(
      (p) => `${p.proposal}|${p.targetCheckId}|${changeHash(p.definition)}`,
    ),
  );
  const plans: ProposalPlan[] = [];
  const add = (plan: ProposalPlan) => {
    const key = `${plan.proposal}|${plan.targetCheckId}|${changeHash(plan.definition)}`;
    if (seen.has(key)) return;
    seen.add(key);
    plans.push(plan);
  };

  for (const check of input.checks) {
    const d = check.definition;
    const a = freshFor(
      d.cves,
      d.product,
      input.advisories,
      check.sourceAdvisories,
    );
    if (!a) continue;
    if (a.withdrawn) {
      add({
        proposal: "retire",
        targetCheckId: check.checkId,
        definition: { ...d, id: "instance-pending" },
        advisory: a,
        changes: [
          `${sourceName(a)} withdrew ${a.id}${a.source === "nvd" ? " (Rejected)" : ""}: the vulnerability this check reports is no longer published.`,
        ],
        note: null,
      });
      continue;
    }
    const change = compare(
      {
        ranges: d.ranges,
        severity: d.severity,
        cvssScore: d.cvss?.score ?? null,
        kev: !!d.kev,
        cvss: d.cvss,
        kevEntry: d.kev,
      },
      a,
    );
    if (change.changes.length === 0) continue;
    const name = input.productName(d.product);
    const definition: VersionPackCheck = {
      ...d,
      id: "instance-pending",
      ranges: change.ranges.map((r) => ({ ...r })),
      severity: change.severity,
      ...(change.kev ? { kev: change.kev } : {}),
      ...(change.cvss ? { cvss: change.cvss } : {}),
      fixSteps: enforceFixVersions(d.fixSteps, change.ranges, name),
    };
    add({
      proposal: "update",
      targetCheckId: check.checkId,
      definition,
      advisory: a,
      changes: change.changes,
      note: null,
    });
  }

  for (const entry of input.builtins) {
    const a = freshFor([entry.cve], entry.product, input.advisories);
    if (!a) continue;
    const name = input.productName(a.product);
    let changes: string[];
    let ranges: readonly VersionRange[];
    let newKev = false;
    let change: Change | null = null;
    if (a.withdrawn) {
      changes = [
        `${sourceName(a)} withdrew ${a.id}${a.source === "nvd" ? " (Rejected)" : ""}, and the built-in check ${entry.checkId} still reports ${entry.cve}.`,
      ];
      ranges = entry.ranges ?? a.ranges;
    } else {
      change = compare(
        {
          ranges: entry.ranges,
          severity:
            entry.definition?.severity ??
            (entry.cvssScore !== undefined
              ? severityFromCvssScore(entry.cvssScore)
              : undefined),
          cvssScore: entry.definition?.cvss?.score ?? entry.cvssScore,
          kev: entry.kev,
          cvss: entry.definition?.cvss,
          kevEntry: entry.definition?.kev,
        },
        a,
      );
      changes = change.changes;
      ranges = change.ranges;
      newKev = change.newKev;
    }
    if (changes.length === 0 || ranges.length === 0) continue;
    const base = entry.definition
      ? { ...entry.definition, id: "instance-pending" }
      : templateDefinition(entry, a, name, ranges);
    const definition: VersionPackCheck = change
      ? {
          ...base,
          ranges: ranges.map((r) => ({ ...r })),
          severity: change.severity,
          ...(change.kev ? { kev: change.kev } : {}),
          ...(change.cvss ? { cvss: change.cvss } : {}),
          fixSteps: enforceFixVersions(base.fixSteps, ranges, name),
        }
      : base;
    add({
      proposal: "upstream",
      targetCheckId: entry.checkId,
      definition,
      advisory: a,
      changes,
      note: newKev ? ENGINE_FEEDBACK_NOTE(entry.checkId) : null,
    });
  }
  return plans;
}

/**
 * What the shipped build says about each CVE: built-in version checks whole,
 * the client-library advisory snapshot with its ranges and scores, and every
 * other check that names a CVE in its text.
 */
export function builtinEntries(
  index: CveIndex,
  versionChecks: readonly VersionPackCheck[] = packVersionChecks,
  advisories: typeof KNOWN_ADVISORIES = KNOWN_ADVISORIES,
): BuiltinEntry[] {
  const entries: BuiltinEntry[] = [];
  for (const check of versionChecks) {
    for (const cve of check.cves) {
      entries.push({
        checkId: check.id,
        cve,
        product: check.product,
        ranges: check.ranges,
        cvssScore: check.cvss?.score,
        kev: !!check.kev,
        definition: check,
      });
    }
  }
  const versioned = new Set(versionChecks.map((c) => c.id));
  for (const [cve, list] of index) {
    for (const e of list) {
      if (versioned.has(e.checkId)) continue;
      if (e.ranges && e.product) {
        const known = advisories[e.product]?.find((k) => k.cve === cve);
        entries.push({
          checkId: e.checkId,
          cve,
          product: e.product,
          ranges: e.ranges,
          ...(known ? { cvssScore: known.cvss } : {}),
        });
      } else if (!e.ranges) {
        entries.push({ checkId: e.checkId, cve });
      }
    }
  }
  return entries;
}

const reasonSchema = z.strictObject({ reason: z.string() });

export type ReasonResult =
  { by: "model"; text: string } | { by: "code"; text: string; capped: boolean };

/**
 * The paragraph a proposal shows: the model's, held to the same output rules
 * as a draft, or the change list itself when there is no provider, the cap is
 * spent, or the answer is refused. Code's note follows either.
 */
export async function writeReason(
  plan: ProposalPlan,
  checkId: string,
  endpoint: AiEndpoint | null,
  meter: TokenMeter,
  call?: ChatCall,
): Promise<ReasonResult> {
  const fallback = (capped: boolean): ReasonResult => ({
    by: "code",
    text: [...plan.changes, plan.note].filter(Boolean).join(" "),
    capped,
  });
  if (!endpoint) return fallback(false);
  const reply = await askModel(
    endpoint,
    {
      system: REASON_SYSTEM_PROMPT,
      prompt: buildReasonPrompt({
        checkId,
        changes: plan.changes,
        advisory: plan.advisory,
      }),
      maxTokens: REASON_MAX_TOKENS,
    },
    meter,
    call,
  );
  if (!reply.ok) return fallback(reply.capped);
  const parsed = reasonSchema.safeParse(parseJsonObject(reply.text));
  if (!parsed.success) return fallback(false);
  const clean = cleanProse(parsed.data.reason, FIELD_LIMITS.reason, "reason");
  if (!clean.ok || !clean.text) return fallback(false);
  return {
    by: "model",
    text: [clean.text, plan.note].filter(Boolean).join(" "),
  };
}
