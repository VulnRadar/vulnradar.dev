/**
 * What the check research admin routes (app/api/internal/admin/check-research)
 * share: reading an id from the path, the facts every audit row carries, the
 * shape a stored row is answered in, and the two writes a check's own route
 * makes (a status move and an edit), each turned into the HTTP status the
 * route answers with.
 *
 * An edit is held to the same output rules as the model's prose (draft.ts):
 * an admin's text is shown to every user on this server exactly as a model's
 * would be. Product, CVEs and ranges are not editable at all: a wrong range is
 * fixed by rejecting the draft and drafting again from the advisory, so a
 * range always comes from advisory data.
 */
import { z } from "zod";
import pool from "@/lib/database/db";
import { builtinCveIndex } from "@/lib/scanner/builtin-cve-index";
import { runGate, type GateResult } from "@/lib/scanner/version-check-gate";
import { cleanReferences, MAX_REFERENCES } from "./advisory";
import { parseStored } from "./definition";
import { cleanProse, enforceFixVersions } from "./draft";
import { listProducts } from "./products";
import { FIELD_LIMITS, MAX_FIX_STEPS } from "./prompt";
import {
  approveProposal,
  saveDefinition,
  saveGate,
  transition,
  type Change,
  type InstanceCheckRow,
  type InstanceCheckStatus,
} from "./store";

/** A bigserial id as the path carries it, or null for anything else. */
export function parseRowId(raw: string): number | null {
  return /^[1-9]\d{0,14}$/.test(raw) ? Number(raw) : null;
}

/** The metadata every check research audit row about one check carries. */
export function auditFacts(row: InstanceCheckRow): {
  checkId: string;
  cveIds: string[];
  product: string;
} {
  return { checkId: row.check_id, cveIds: row.cve_ids, product: row.product };
}

/** "instance-x (CVE-1, CVE-2) on product", the subject of an audit sentence. */
export function auditSubject(row: InstanceCheckRow): string {
  return `${row.check_id} (${row.cve_ids.join(", ")}) on ${row.product}`;
}

/** Whether the stored gate passed for the definition the row holds now. */
export function gateIsCurrent(row: InstanceCheckRow): boolean {
  return row.gate?.passed === true && row.gate_hash === row.definition_hash;
}

/** A row as the admin panel reads it. */
export function checkView(row: InstanceCheckRow) {
  return {
    id: Number(row.id),
    checkId: row.check_id,
    status: row.status,
    proposal: row.proposal,
    targetCheckId: row.target_check_id,
    product: row.product,
    cveIds: row.cve_ids,
    definition: row.definition,
    gate: row.gate,
    gateCurrent: gateIsCurrent(row),
    sourceAdvisories: row.source_advisories,
    runId: row.run_id === null ? null : Number(row.run_id),
    model: row.model,
    promptVersion: row.prompt_version,
    notice: row.notice,
    aiReview:
      row.ai_review?.definitionHash === row.definition_hash
        ? {
            decision: row.ai_review.decision,
            reason: row.ai_review.reason,
            model: row.ai_review.model,
          }
        : null,
    supersededBy: row.superseded_by,
    supersededIn: row.superseded_in,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const CHECK_ACTIONS = [
  "approve",
  "enable",
  "disable",
  "reject",
] as const;
export type CheckAction = (typeof CHECK_ACTIONS)[number];

const ACTION_TARGET: Record<CheckAction, InstanceCheckStatus> = {
  approve: "approved",
  enable: "enabled",
  disable: "disabled",
  reject: "rejected",
};

/** A refusal, with the status code the route answers it with. */
export interface Refusal {
  ok: false;
  status: 404 | 409 | 422;
  error: string;
  /** The row's status now, on a 409. */
  current?: InstanceCheckStatus;
  /** Why the gate refused, on a 422. */
  refusals?: string[];
}

export type ActionResult = { ok: true; change: Change } | Refusal;

/** What the gate said for the definition the row holds, or why it has not run. */
function gateRefusals(row: InstanceCheckRow): string[] {
  if (row.gate && row.gate_hash === row.definition_hash) {
    const listed = Array.isArray(row.gate.refusals)
      ? (row.gate.refusals as unknown[]).filter(
          (r): r is string => typeof r === "string",
        )
      : [];
    return listed.length > 0
      ? listed
      : ["The false-positive gate did not pass for this definition."];
  }
  return [
    "The false-positive gate has not passed for the definition as it is now.",
  ];
}

const conflict = (row: InstanceCheckRow, error: string): Refusal => ({
  ok: false,
  status: 409,
  error,
  current: row.status,
});

const STALE = "Someone else changed this check first. Reload it.";

/** The 409 for a row another admin moved first, with the status it has now. */
async function staleConflict(row: InstanceCheckRow): Promise<Refusal> {
  const { rows } = await pool.query<{ status: InstanceCheckStatus }>(
    "SELECT status FROM instance_checks WHERE id = $1",
    [row.id],
  );
  if (!rows[0]) {
    return { ok: false, status: 404, error: "Instance check not found." };
  }
  return { ok: false, status: 409, error: STALE, current: rows[0].status };
}

/**
 * Approve, enable, disable or reject one row, from the status it was read in,
 * so a second admin acting on the same row at the same moment gets a 409.
 * Approving an update or retire proposal applies it to its target too.
 */
export async function applyCheckAction(
  row: InstanceCheckRow,
  action: CheckAction,
  userId: number,
): Promise<ActionResult> {
  const id = Number(row.id);
  const actor = { kind: "staff" as const, userId };

  if (action === "enable" && row.proposal !== "new") {
    return conflict(row, "A proposal never runs, so it cannot be enabled.");
  }
  if (action === "enable" && row.status === "superseded") {
    return conflict(
      row,
      `A built-in check ships this now (${row.superseded_by ?? "a built-in check"}), so this copy stays off.`,
    );
  }

  if (
    action === "approve" &&
    (row.proposal === "update" || row.proposal === "retire")
  ) {
    const applied = await approveProposal(id, actor);
    if (applied.ok) return { ok: true, change: applied.proposal };
    if (applied.reason === "gate") {
      return {
        ok: false,
        status: 422,
        error: "The update cannot be approved until its gate passes.",
        refusals: gateRefusals(row),
      };
    }
    if (applied.reason === "target_missing") {
      return conflict(
        row,
        `The check this proposal changes (${row.target_check_id}) is no longer on this server.`,
      );
    }
    return staleConflict(row);
  }

  let moved;
  try {
    moved = await transition(id, row.status, ACTION_TARGET[action], actor);
  } catch (err) {
    // uq_instance_checks_live: another live copy of the same CVEs.
    if ((err as { code?: string }).code === "23505") {
      return conflict(
        row,
        `Another instance check on ${row.product} already covers ${row.cve_ids.join(", ")}.`,
      );
    }
    throw err;
  }
  if (moved.ok) return { ok: true, change: moved };
  if (moved.reason === "not_found") {
    return { ok: false, status: 404, error: "Instance check not found." };
  }
  if (moved.reason === "gate") {
    return {
      ok: false,
      status: 422,
      error: "This check cannot be enabled until the gate passes for it.",
      refusals: gateRefusals(row),
    };
  }
  if (moved.reason === "stale") return staleConflict(row);
  return conflict(row, `A ${row.status} check cannot be ${action}d.`);
}

const SEVERITIES = ["critical", "high", "medium", "low", "info"] as const;

export const checkEditSchema = z
  .strictObject({
    title: z.string().optional(),
    description: z.string().optional(),
    riskImpact: z.string().optional(),
    explanation: z.string().optional(),
    fixSteps: z.array(z.string()).min(1).max(MAX_FIX_STEPS).optional(),
    severity: z.enum(SEVERITIES).optional(),
    references: z.array(z.string()).max(MAX_REFERENCES).optional(),
  })
  .refine((edit) => Object.keys(edit).length > 0, "Nothing to change.");

export type CheckEdit = z.infer<typeof checkEditSchema>;

const PROSE_FIELDS = [
  "title",
  "description",
  "riskImpact",
  "explanation",
] as const;

export type EditResult =
  | { ok: true; change: Change; gate: GateResult; fields: string[] }
  | Refusal
  | { ok: false; status: 400; error: string };

/** How an edited value reads in the audit row: at most 200 characters. */
export function auditValue(value: unknown): string {
  const text = Array.isArray(value) ? value.join("; ") : String(value);
  return text.length > 200 ? `${text.slice(0, 197)}...` : text;
}

/**
 * Change the prose, severity or references of one row and run the gate again
 * for what it holds now. The gate's earlier pass was pinned to the old
 * definition, so until this one is saved the check cannot be enabled.
 */
export async function editCheck(
  row: InstanceCheckRow,
  edit: CheckEdit,
): Promise<EditResult> {
  const stored = parseStored(row);
  if (!stored.ok) {
    return conflict(row, `This check cannot be edited: ${stored.reason}.`);
  }
  const current = stored.definition;
  const next = { ...current };

  for (const field of PROSE_FIELDS) {
    if (edit[field] === undefined) continue;
    const clean = cleanProse(edit[field], FIELD_LIMITS[field], field);
    if (!clean.ok) return { ok: false, status: 400, error: clean.reason };
    if (!clean.text) {
      return { ok: false, status: 400, error: `${field} is empty` };
    }
    next[field] = clean.text;
  }
  if (edit.fixSteps) {
    const steps: string[] = [];
    for (const step of edit.fixSteps) {
      const clean = cleanProse(step, FIELD_LIMITS.fixStep, "fixSteps");
      if (!clean.ok) return { ok: false, status: 400, error: clean.reason };
      if (clean.text) steps.push(clean.text);
    }
    if (steps.length === 0) {
      return { ok: false, status: 400, error: "fixSteps is empty" };
    }
    const productName =
      listProducts().researchable.find((p) => p.key === current.product)
        ?.name ?? current.product;
    next.fixSteps = enforceFixVersions(steps, current.ranges, productName);
  }
  if (edit.severity) next.severity = edit.severity;
  if (edit.references) {
    const references = cleanReferences(edit.references);
    if (references.length !== edit.references.length) {
      return {
        ok: false,
        status: 400,
        error:
          "references must be distinct https URLs of at most 500 characters",
      };
    }
    next.references = references;
  }

  const fields = (Object.keys(next) as (keyof typeof next)[]).filter(
    (key) => JSON.stringify(next[key]) !== JSON.stringify(current[key]),
  );
  if (fields.length === 0) {
    return { ok: false, status: 400, error: "Nothing changed." };
  }

  const saved = await saveDefinition(Number(row.id), row.status, next);
  if (!saved.ok) {
    if (saved.reason === "not_found") {
      return { ok: false, status: 404, error: "Instance check not found." };
    }
    if (saved.reason === "stale") return staleConflict(row);
    return conflict(
      row,
      `A ${row.status} check cannot be edited. Disable it first.`,
    );
  }
  const gate = runGate(next, builtinCveIndex());
  // Pinned to the hash the store wrote, which is of the definition as parsed.
  const gated = await saveGate(
    Number(row.id),
    saved.after.definition_hash,
    gate as unknown as { passed: boolean } & Record<string, unknown>,
  );
  return {
    ok: true,
    change: { before: saved.before, after: gated ?? saved.after },
    gate,
    fields,
  };
}
