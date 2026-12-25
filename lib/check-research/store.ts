/**
 * Every write to instance_checks, check_research_runs and
 * check_research_advisories.
 *
 * A status change goes through transition() only, as one UPDATE that names
 * the status the caller saw: two admins enabling the same draft, or one
 * enabling a check another has just deleted, get exactly one success and one
 * "stale". The allowed moves are TRANSITIONS below; the ones only the boot
 * pass makes (superseded, needs_review) refuse a staff actor.
 *
 * Staff audit rows are written by the routes, which is why every change hands
 * back the row before and after it.
 */
import type { Pool, PoolClient } from "pg";
import pool from "@/lib/database/db";
import {
  DEFINITION_VERSION,
  hashDefinition,
  instanceCheckDefinitionSchema,
  type InstanceCheckDefinition,
} from "./definition";
import { invalidateInstanceChecksCache } from "./loader";

/** The CHECK in lib/database/schema/08-check-research.mjs; the unit test keeps the two equal. */
export const INSTANCE_CHECK_STATUSES = [
  "draft",
  "approved",
  "enabled",
  "disabled",
  "superseded",
  "needs_review",
  "rejected",
] as const;
export type InstanceCheckStatus = (typeof INSTANCE_CHECK_STATUSES)[number];

export const INSTANCE_CHECK_PROPOSALS = [
  "new",
  "update",
  "retire",
  "upstream",
] as const;
export type InstanceCheckProposal = (typeof INSTANCE_CHECK_PROPOSALS)[number];

export const ADVISORY_STATES = [
  "draft-ready",
  "covered",
  "unprovable",
  "below-threshold",
  "drafted",
  "skipped",
  "failed",
] as const;
export type AdvisoryState = (typeof ADVISORY_STATES)[number];

/** The statuses whose row is a check on this server, running or not. */
export const LIVE_STATUSES = ["approved", "enabled", "disabled"] as const;

export type InstanceCheckActor =
  { kind: "staff"; userId: number } | { kind: "system" };

type Mover = InstanceCheckActor["kind"];

/** from -> to -> who may make the move. */
export const TRANSITIONS: Readonly<
  Record<
    InstanceCheckStatus,
    Readonly<Partial<Record<InstanceCheckStatus, Mover>>>
  >
> = {
  draft: { approved: "staff", rejected: "staff", needs_review: "system" },
  approved: {
    enabled: "staff",
    rejected: "staff",
    superseded: "system",
    needs_review: "system",
  },
  enabled: {
    disabled: "staff",
    superseded: "system",
    needs_review: "system",
  },
  disabled: {
    enabled: "staff",
    superseded: "system",
    needs_review: "system",
  },
  needs_review: { draft: "staff" },
  superseded: {},
  rejected: {},
};

export function canTransition(
  from: InstanceCheckStatus,
  to: InstanceCheckStatus,
  actor: Mover,
): boolean {
  return TRANSITIONS[from]?.[to] === actor;
}

/** What the AI review said about one version of a check. */
export interface AiReview {
  decision: "turn_on" | "leave";
  reason: string;
  /** The model that answered, or null when code left it without asking. */
  model: string | null;
  /** The definition it read: an edit makes the review out of date. */
  definitionHash: string;
}

/** An instance_checks row as to_jsonb gives it back (timestamps as text). */
export interface InstanceCheckRow {
  id: number;
  check_id: string;
  status: InstanceCheckStatus;
  proposal: InstanceCheckProposal;
  target_check_id: string | null;
  product: string;
  cve_ids: string[];
  definition: unknown;
  definition_version: number;
  definition_hash: string;
  gate: ({ passed?: boolean } & Record<string, unknown>) | null;
  gate_hash: string | null;
  source_advisories: string[];
  run_id: number | null;
  model: string | null;
  prompt_version: number | null;
  created_by: number | null;
  approved_by: number | null;
  enabled_by: number | null;
  superseded_by: string | null;
  superseded_in: string | null;
  notice: string | null;
  /** Absent on a database whose boot has not added the column yet. */
  ai_review?: AiReview | null;
  created_at: string;
  updated_at: string;
}

export interface Change {
  before: InstanceCheckRow;
  after: InstanceCheckRow;
}

export type TransitionResult =
  | ({ ok: true } & Change)
  | {
      ok: false;
      /**
       * not_allowed: the move is not in TRANSITIONS for this actor. stale:
       * the row is not in `from` any more. gate: enable without a passed gate
       * for the current definition, or back to draft without a re-run gate.
       */
      reason: "not_allowed" | "not_found" | "stale" | "gate";
    };

export interface TransitionPatch {
  notice?: string | null;
  supersededBy?: string;
  supersededIn?: string;
}

type Executor = Pick<Pool, "query">;

const JSONB_ROW = "to_jsonb(t) AS row";

/** Why a guarded UPDATE matched nothing. */
async function whyNot(
  executor: Executor,
  id: number,
  from: InstanceCheckStatus,
): Promise<"not_found" | "stale" | "gate"> {
  const { rows } = await executor.query<{ status: string }>(
    "SELECT status FROM instance_checks WHERE id = $1",
    [id],
  );
  if (rows.length === 0) return "not_found";
  return rows[0].status === from ? "gate" : "stale";
}

/**
 * Move one row from `from` to `to`. Enable needs gate.passed for the current
 * definition (gate_hash = definition_hash), so an edit after the gate blocks
 * it; needs_review back to draft needs the gate re-run for the edited
 * definition. `executor` lets the boot pass run it inside its own
 * transaction, beside the audit row.
 */
export async function transition(
  id: number,
  from: InstanceCheckStatus,
  to: InstanceCheckStatus,
  actor: InstanceCheckActor,
  patch: TransitionPatch = {},
  executor: Executor = pool,
): Promise<TransitionResult> {
  if (!canTransition(from, to, actor.kind)) {
    return { ok: false, reason: "not_allowed" };
  }
  const actorId = actor.kind === "staff" ? actor.userId : null;
  const { rows } = await executor.query<Change>(
    `WITH cur AS (
       SELECT * FROM instance_checks WHERE id = $1 AND status = $2 FOR UPDATE
     )
     UPDATE instance_checks t
        SET status = $3::text,
            updated_at = now(),
            approved_by = CASE WHEN $3::text = 'approved' THEN $4::int ELSE t.approved_by END,
            enabled_by = CASE WHEN $3::text = 'enabled' THEN $4::int ELSE t.enabled_by END,
            notice = CASE WHEN $5::boolean THEN $6::text ELSE t.notice END,
            superseded_by = COALESCE($7::text, t.superseded_by),
            superseded_in = COALESCE($8::text, t.superseded_in)
       FROM cur
      WHERE t.id = cur.id
        AND t.status = $2
        AND ($3::text <> 'enabled'
             OR (t.gate->>'passed' = 'true' AND t.gate_hash = t.definition_hash))
        AND ($2 <> 'needs_review' OR t.gate_hash = t.definition_hash)
     RETURNING to_jsonb(cur) AS before, to_jsonb(t) AS after`,
    [
      id,
      from,
      to,
      actorId,
      patch.notice !== undefined,
      patch.notice ?? null,
      patch.supersededBy ?? null,
      patch.supersededIn ?? null,
    ],
  );
  if (rows.length === 0) {
    return { ok: false, reason: await whyNot(executor, id, from) };
  }
  invalidateInstanceChecksCache();
  return { ok: true, before: rows[0].before, after: rows[0].after };
}

/** The columns a definition sets, derived from it so the copies cannot drift. */
function definitionColumns(definition: InstanceCheckDefinition) {
  return {
    product: definition.product,
    cveIds: [...definition.cves].sort(),
    hash: hashDefinition(definition),
  };
}

export interface NewInstanceCheck {
  definition: unknown;
  proposal?: InstanceCheckProposal;
  targetCheckId?: string | null;
  sourceAdvisories?: string[];
  runId?: number | null;
  model?: string | null;
  promptVersion?: number | null;
  createdBy?: number | null;
  notice?: string | null;
}

/** A new draft. Throws when the definition does not parse. */
export async function insertDraft(
  input: NewInstanceCheck,
  executor: Executor = pool,
): Promise<InstanceCheckRow> {
  const definition = instanceCheckDefinitionSchema.parse(input.definition);
  const cols = definitionColumns(definition);
  const { rows } = await executor.query<{ row: InstanceCheckRow }>(
    `INSERT INTO instance_checks AS t
       (check_id, status, proposal, target_check_id, product, cve_ids,
        definition, definition_version, definition_hash, source_advisories,
        run_id, model, prompt_version, created_by, notice)
     VALUES ($1, 'draft', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     RETURNING ${JSONB_ROW}`,
    [
      definition.id,
      input.proposal ?? "new",
      input.targetCheckId ?? null,
      cols.product,
      cols.cveIds,
      JSON.stringify(definition),
      DEFINITION_VERSION,
      cols.hash,
      input.sourceAdvisories ?? [],
      input.runId ?? null,
      input.model ?? null,
      input.promptVersion ?? null,
      input.createdBy ?? null,
      input.notice ?? null,
    ],
  );
  return rows[0].row;
}

/** Statuses in which a definition may be edited. */
const EDITABLE: readonly InstanceCheckStatus[] = [
  "draft",
  "approved",
  "disabled",
  "needs_review",
];

export type EditResult =
  | ({ ok: true } & Change)
  | { ok: false; reason: "not_editable" | "not_found" | "stale" };

/**
 * Replace a row's definition. The gate stays as it was, pinned to the old
 * hash, so the edited check cannot be enabled until the gate passes for it.
 * Throws when the definition does not parse; its id must stay the row's.
 */
export async function saveDefinition(
  id: number,
  expected: InstanceCheckStatus,
  input: unknown,
): Promise<EditResult> {
  if (!EDITABLE.includes(expected))
    return { ok: false, reason: "not_editable" };
  const definition = instanceCheckDefinitionSchema.parse(input);
  const cols = definitionColumns(definition);
  const { rows } = await pool.query<Change>(
    `WITH cur AS (
       SELECT * FROM instance_checks WHERE id = $1 AND status = $2 FOR UPDATE
     )
     UPDATE instance_checks t
        SET definition = $3, definition_version = $4, definition_hash = $5,
            product = $6, cve_ids = $7, updated_at = now()
       FROM cur
      WHERE t.id = cur.id AND t.status = $2 AND t.check_id = $8
     RETURNING to_jsonb(cur) AS before, to_jsonb(t) AS after`,
    [
      id,
      expected,
      JSON.stringify(definition),
      DEFINITION_VERSION,
      cols.hash,
      cols.product,
      cols.cveIds,
      definition.id,
    ],
  );
  if (rows.length === 0) {
    const why = await whyNot(pool, id, expected);
    return { ok: false, reason: why === "gate" ? "not_editable" : why };
  }
  invalidateInstanceChecksCache();
  return { ok: true, before: rows[0].before, after: rows[0].after };
}

/**
 * Record a gate result for the definition it ran against. Matches nothing,
 * and returns null, when the definition changed while the gate ran.
 */
export async function saveGate(
  id: number,
  definitionHash: string,
  gate: { passed: boolean } & Record<string, unknown>,
): Promise<InstanceCheckRow | null> {
  const { rows } = await pool.query<{ row: InstanceCheckRow }>(
    `UPDATE instance_checks t SET gate = $3, gate_hash = $2, updated_at = now()
      WHERE id = $1 AND definition_hash = $2
     RETURNING ${JSONB_ROW}`,
    [id, definitionHash, JSON.stringify(gate)],
  );
  if (rows.length === 0) return null;
  invalidateInstanceChecksCache();
  return rows[0].row;
}

export type ApproveProposalResult =
  | { ok: true; proposal: Change; target: Change }
  | {
      ok: false;
      reason: "not_a_proposal" | "stale" | "target_missing" | "gate";
    };

/**
 * Approve an update or retire proposal: in one transaction the target takes
 * the proposal's definition and gate (update) or is turned off (retire), and
 * the proposal becomes approved. An update needs the proposal's gate passed
 * for its own definition, since the target may be enabled.
 */
export async function approveProposal(
  id: number,
  actor: { kind: "staff"; userId: number },
): Promise<ApproveProposalResult> {
  const client: PoolClient = await pool.connect();
  try {
    await client.query("BEGIN");
    const prop = await client.query<{ row: InstanceCheckRow }>(
      `SELECT ${JSONB_ROW} FROM instance_checks t WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const proposal = prop.rows[0]?.row;
    if (
      !proposal ||
      (proposal.proposal !== "update" && proposal.proposal !== "retire")
    ) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "not_a_proposal" };
    }
    if (proposal.status !== "draft") {
      await client.query("ROLLBACK");
      return { ok: false, reason: "stale" };
    }
    if (
      proposal.proposal === "update" &&
      (proposal.gate?.passed !== true ||
        proposal.gate_hash !== proposal.definition_hash)
    ) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "gate" };
    }
    const tgt = await client.query<{ row: InstanceCheckRow }>(
      `SELECT ${JSONB_ROW} FROM instance_checks t
        WHERE check_id = $1 AND proposal = 'new'
          AND status IN ('approved', 'enabled', 'disabled')
        FOR UPDATE`,
      [proposal.target_check_id],
    );
    const targetBefore = tgt.rows[0]?.row;
    if (!targetBefore) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "target_missing" };
    }

    let target: InstanceCheckRow;
    if (proposal.proposal === "update") {
      // The proposal's definition carries its own id and the target keeps
      // its own, so the definition is rewritten to it. The gate passed for the
      // same checks under the other id, so it follows the new hash.
      const definition = {
        ...(proposal.definition as Record<string, unknown>),
        id: targetBefore.check_id,
      };
      const hash = hashDefinition(definition);
      target = (
        await client.query<{ row: InstanceCheckRow }>(
          `UPDATE instance_checks t
              SET definition = $2, definition_version = $3,
                  definition_hash = $4, gate_hash = $4, gate = $5,
                  product = $6, cve_ids = $7, notice = NULL, updated_at = now()
            WHERE id = $1 RETURNING ${JSONB_ROW}`,
          [
            targetBefore.id,
            JSON.stringify(definition),
            proposal.definition_version,
            hash,
            JSON.stringify(proposal.gate),
            proposal.product,
            proposal.cve_ids,
          ],
        )
      ).rows[0].row;
    } else {
      target = (
        await client.query<{ row: InstanceCheckRow }>(
          `UPDATE instance_checks t SET status = 'disabled', updated_at = now()
            WHERE id = $1 RETURNING ${JSONB_ROW}`,
          [targetBefore.id],
        )
      ).rows[0].row;
    }

    const after = await client.query<{ row: InstanceCheckRow }>(
      `UPDATE instance_checks t
          SET status = 'approved', approved_by = $2, updated_at = now()
        WHERE id = $1 RETURNING ${JSONB_ROW}`,
      [proposal.id, actor.userId],
    );
    await client.query("COMMIT");
    invalidateInstanceChecksCache();
    return {
      ok: true,
      proposal: { before: proposal, after: after.rows[0].row },
      target: { before: targetBefore, after: target },
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Delete a row. Superseded rows stay until this, so their notice can be read. */
export async function deleteInstanceCheck(
  id: number,
): Promise<InstanceCheckRow | null> {
  const { rows } = await pool.query<{ row: InstanceCheckRow }>(
    `DELETE FROM instance_checks t WHERE id = $1 RETURNING ${JSONB_ROW}`,
    [id],
  );
  if (rows.length === 0) return null;
  invalidateInstanceChecksCache();
  return rows[0].row;
}

export interface AdvisoryInput {
  source: string;
  advisoryId: string;
  cveIds?: string[];
  ghsaIds?: string[];
  product?: string | null;
  ranges?: unknown;
  cvss?: unknown;
  dbSeverity?: string | null;
  kevDate?: string | null;
  cwe?: string[];
  published?: string | null;
  modified?: string | null;
  title?: string | null;
  summary?: string | null;
  references?: string[];
  state: AdvisoryState;
  stateNote?: string | null;
  coveredBy?: string | null;
}

const clip = (value: string | null | undefined, max: number) =>
  value == null ? null : value.slice(0, max);

/** Insert or refresh one advisory, keyed by (source, advisory_id). */
export async function upsertAdvisory(a: AdvisoryInput): Promise<void> {
  await pool.query(
    `INSERT INTO check_research_advisories
       (source, advisory_id, cve_ids, ghsa_ids, product, ranges, cvss,
        db_severity, kev_date, cwe, published, modified, title, summary,
        reference_urls, state, state_note, covered_by, fetched_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
             $16, $17, $18, now())
     ON CONFLICT (source, advisory_id) DO UPDATE SET
       cve_ids = EXCLUDED.cve_ids, ghsa_ids = EXCLUDED.ghsa_ids,
       product = EXCLUDED.product, ranges = EXCLUDED.ranges,
       cvss = EXCLUDED.cvss, db_severity = EXCLUDED.db_severity,
       kev_date = EXCLUDED.kev_date, cwe = EXCLUDED.cwe,
       published = EXCLUDED.published, modified = EXCLUDED.modified,
       title = EXCLUDED.title, summary = EXCLUDED.summary,
       reference_urls = EXCLUDED.reference_urls, state = EXCLUDED.state,
       state_note = EXCLUDED.state_note, covered_by = EXCLUDED.covered_by,
       fetched_at = now()`,
    [
      a.source,
      a.advisoryId,
      a.cveIds ?? [],
      a.ghsaIds ?? [],
      a.product ?? null,
      a.ranges === undefined ? null : JSON.stringify(a.ranges),
      a.cvss === undefined ? null : JSON.stringify(a.cvss),
      a.dbSeverity ?? null,
      a.kevDate ?? null,
      a.cwe ?? [],
      a.published ?? null,
      a.modified ?? null,
      clip(a.title, 300),
      clip(a.summary, 2000),
      a.references ?? [],
      a.state,
      a.stateNote ?? null,
      a.coveredBy ?? null,
    ],
  );
}

/**
 * Keeps what the AI review said, or answers null when the definition it read
 * is not the row's any more.
 */
export async function saveAiReview(
  id: number,
  review: AiReview,
): Promise<InstanceCheckRow | null> {
  const { rows } = await pool.query<{ row: InstanceCheckRow }>(
    `UPDATE instance_checks t SET ai_review = $3
      WHERE t.id = $1 AND t.definition_hash = $2
     RETURNING ${JSONB_ROW}`,
    [id, review.definitionHash, JSON.stringify(review)],
  );
  return rows[0]?.row ?? null;
}

/** Opens a research run and returns its id. */
export async function startRun(
  trigger: "manual" | "schedule",
  startedBy: number | null,
): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO check_research_runs (trigger, started_by) VALUES ($1, $2) RETURNING id`,
    [trigger, startedBy],
  );
  return Number(rows[0].id);
}

export interface RunOutcome {
  status: "ok" | "partial" | "failed";
  sources?: Record<
    string,
    { status: string; count: number; error?: string | null }
  >;
  advisoriesSeen?: number;
  draftsCreated?: number;
  proposalsCreated?: number;
  tokensUsed?: number;
  error?: string | null;
}

/** Closes a run that is still running; a second call changes nothing. */
export async function finishRun(id: number, o: RunOutcome): Promise<void> {
  await pool.query(
    `UPDATE check_research_runs
        SET status = $2, finished_at = now(), sources = $3,
            advisories_seen = $4, drafts_created = $5, proposals_created = $6,
            tokens_used = $7, error = $8
      WHERE id = $1 AND status = 'running'`,
    [
      id,
      o.status,
      JSON.stringify(o.sources ?? {}),
      o.advisoriesSeen ?? 0,
      o.draftsCreated ?? 0,
      o.proposalsCreated ?? 0,
      o.tokensUsed ?? 0,
      o.error ?? null,
    ],
  );
}
