/**
 * A stored instance check for the check research route tests. The CVE is one
 * no built-in check ships, so the real gate passes for it.
 */
import { hashDefinition } from "@/lib/check-research/definition";
import type { InstanceCheckRow } from "@/lib/check-research/store";

export const DEFINITION = {
  id: "instance-jquery-cve-2099-0001",
  product: "jquery",
  cves: ["CVE-2099-0001"],
  ranges: [{ introduced: "3.0.0", fixed: "3.7.2" }],
  severity: "medium",
  title: "jQuery selector injection",
  description:
    "The page loads a jQuery release with a selector injection flaw.",
  riskImpact: "A crafted selector can run script in the page.",
  explanation: "jQuery before 3.7.2 builds a selector from text it was handed.",
  fixSteps: ["Upgrade jQuery to 3.7.2 or later."],
  references: ["https://nvd.nist.gov/vuln/detail/CVE-2099-0001"],
  evidenceClass: "observed",
} as const;

export function storedRow(
  over: Partial<InstanceCheckRow> = {},
): InstanceCheckRow {
  const hash = hashDefinition(DEFINITION);
  return {
    id: 5,
    check_id: DEFINITION.id,
    status: "approved",
    proposal: "new",
    target_check_id: null,
    product: DEFINITION.product,
    cve_ids: [...DEFINITION.cves],
    definition: structuredClone(DEFINITION),
    definition_version: 1,
    definition_hash: hash,
    gate: { passed: true, refusals: [] },
    gate_hash: hash,
    source_advisories: ["nvd:CVE-2099-0001"],
    run_id: 1,
    model: "test-model",
    prompt_version: 1,
    created_by: null,
    approved_by: 7,
    enabled_by: null,
    superseded_by: null,
    superseded_in: null,
    notice: null,
    created_at: "2026-12-20T00:00:00Z",
    updated_at: "2026-12-20T00:00:00Z",
    ...over,
  };
}
