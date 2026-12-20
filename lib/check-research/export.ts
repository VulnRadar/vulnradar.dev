/**
 * Propose upstream: the text an admin copies to offer a check to the project.
 *
 * Three pieces, all printed by code from the stored definition: the
 * VersionPackCheck entry for lib/scanner/packs/advisories.ts as a JSON object
 * literal (JSON is a valid TypeScript literal, and nothing in it is a template
 * that could be evaluated), the gate's corpus files for
 * tests/fixtures/scanner-corpus/advisories/, and a pull request title and
 * body. The app never writes to GitHub, never runs git and never opens a URL
 * for this: the admin copies the text and opens the pull request themselves.
 */

import {
  builtinCveIndex,
  type CveIndex,
  type CveIndexEntry,
} from "@/lib/scanner/builtin-cve-index";
import { packVersionChecks } from "@/lib/scanner/packs";
import type { VersionPackCheck } from "@/lib/scanner/packs/types";
import {
  gateCorpusFiles,
  runGate,
  type GateResult,
} from "@/lib/scanner/version-check-gate";
import { INSTANCE_CHECK_PREFIX } from "@/lib/scanner/version-check-schema";
import { describeRange } from "@/lib/scanner/version-range";
import { parseStored } from "./definition";
import type { InstanceCheckRow } from "./store";

const CORPUS_ROOT = "tests/fixtures/scanner-corpus";

export interface UpstreamExport {
  /** The id the check ships under. */
  checkId: string;
  packEntry: string;
  corpusFiles: { path: string; content: string }[];
  pullRequest: { title: string; body: string };
}

export type ExportResult =
  { ok: true; export: UpstreamExport } | { ok: false; reason: string };

/**
 * The id upstream: the target's own when the proposal is for a built-in
 * version check (it replaces that entry), else the instance id without its
 * prefix, and without the -upstream suffix a proposal's id carries.
 */
export function upstreamId(
  row: Pick<InstanceCheckRow, "check_id" | "proposal" | "target_check_id">,
  versionChecks: readonly VersionPackCheck[] = packVersionChecks,
): string {
  if (
    row.proposal === "upstream" &&
    row.target_check_id &&
    versionChecks.some((c) => c.id === row.target_check_id)
  ) {
    return row.target_check_id;
  }
  const bare = row.check_id.slice(INSTANCE_CHECK_PREFIX.length);
  return row.proposal === "upstream"
    ? bare.replace(/-upstream(?:-\d+)?$/, "")
    : bare;
}

function exportable(row: InstanceCheckRow): string | null {
  if (row.proposal === "new") {
    return row.status === "approved" || row.status === "enabled"
      ? null
      : "only an approved or enabled check can be proposed upstream";
  }
  if (row.proposal === "upstream") {
    return row.status === "draft" || row.status === "approved"
      ? null
      : "this upstream proposal was closed";
  }
  return "only an instance check or an upstream proposal can be proposed upstream";
}

/** The index without one check, so a proposal is not refused for the check it replaces. */
export function indexWithout(
  index: CveIndex,
  checkId: string | null,
): CveIndex {
  if (!checkId) return index;
  const out = new Map<string, CveIndexEntry[]>();
  for (const [cve, entries] of index) {
    const kept = entries.filter((e) => e.checkId !== checkId);
    if (kept.length > 0) out.set(cve, kept);
  }
  return out;
}

function gateLine(gate: GateResult): string {
  const fire = gate.cases.filter((c) => c.expected).length;
  const quiet = gate.cases.length - fire;
  if (gate.passed) {
    return `Passed: ${fire} must-fire and ${quiet} look-alike cases came out as expected.`;
  }
  const failed = gate.cases.filter((c) => c.fired !== c.expected);
  return [
    "Not passed.",
    ...gate.refusals,
    ...failed.map(
      (c) =>
        `${c.name}: ${c.expected ? "should fire and did not" : "fired and should not"}.`,
    ),
  ].join(" ");
}

function pullRequest(
  row: InstanceCheckRow,
  def: VersionPackCheck,
  gate: GateResult,
): { title: string; body: string } {
  const cves = def.cves.join(", ");
  const title =
    row.proposal === "upstream" && row.target_check_id
      ? `fix(scanner): ${row.target_check_id} is out of date for ${cves}`
      : `feat(scanner): ${cves} on ${def.product} had no version check`;
  const origin = row.model
    ? `Drafted by this server's AI (${row.model}, prompt version ${row.prompt_version ?? "unknown"}) from the advisories above`
    : "Prepared by this server's check research from the advisories above";
  // An upstream proposal is not approved in the panel: an admin reviewed it by exporting it.
  const approval = row.approved_by
    ? ", and approved by an admin of the server."
    : row.proposal === "upstream"
      ? ", and exported by an admin of the server."
      : "; no admin has approved it yet.";
  const lines = [
    `## What it reports`,
    "",
    def.description,
    "",
    `Severity ${def.severity}${def.kev ? `, CISA KEV since ${def.kev.dateAdded}` : ""}${def.cvss ? `, CVSS ${def.cvss.version} ${def.cvss.score}` : ""}.`,
    "",
    "## Advisories",
    "",
    ...row.source_advisories.map((a) => `- ${a}`),
    `- CVE ids: ${cves}`,
    "",
    "## How the range was read",
    "",
    `From the advisories' structured affected data, never from their text. On ${def.product}:`,
    ...def.ranges.map((r) => `- ${describeRange(r)}`),
    "",
    "## Gate",
    "",
    gateLine(gate),
    "",
    "The corpus files are the gate's own cases, so CI runs what the server gated.",
  ];
  if (row.proposal === "upstream" && row.notice) {
    lines.push("", "## Why", "", row.notice);
  }
  lines.push("", `${origin}${approval}`);
  return { title, body: `${lines.join("\n")}\n` };
}

export function exportUpstream(
  row: InstanceCheckRow,
  deps: {
    index?: () => CveIndex;
    versionChecks?: readonly VersionPackCheck[];
  } = {},
): ExportResult {
  const refused = exportable(row);
  if (refused) return { ok: false, reason: refused };
  const parsed = parseStored(row);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };

  const checkId = upstreamId(row, deps.versionChecks);
  const definition: VersionPackCheck = { ...parsed.definition, id: checkId };
  const index = indexWithout(
    (deps.index ?? builtinCveIndex)(),
    row.proposal === "upstream" ? row.target_check_id : null,
  );
  const gate = runGate(definition, index);
  return {
    ok: true,
    export: {
      checkId,
      packEntry: `${JSON.stringify(definition, null, 2)}\n`,
      corpusFiles: gateCorpusFiles(definition).flatMap(({ dir, files }) =>
        Object.entries(files).map(([name, content]) => ({
          path: `${CORPUS_ROOT}/${dir}/${name}`,
          content,
        })),
      ),
      pullRequest: pullRequest(row, definition, gate),
    },
  };
}
