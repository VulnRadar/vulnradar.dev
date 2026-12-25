/**
 * One research run: sources, match, review, then drafts.
 *
 * One run at a time on the whole instance, held by a session advisory lock on
 * a connection kept for the run (a second start answers "already running").
 * Each advisory is matched by code and stored; the existing checks are
 * reviewed against the fresh advisories; then the draft-ready advisories are
 * drafted in priority order until maxDrafts or the daily token cap.
 *
 * The cap is the instance's own: before every model call, the tokens of the
 * runs started in the last 24 hours plus the most this call can cost must stay
 * within dailyTokenCap, and after it what the provider reported (or the
 * call's ceiling when it reported nothing) is added to this run's row at
 * once, so a run started beside this one sees it. It is never charged to an
 * account.
 *
 * Caps come in as input: the route and the worker read the settings. Never
 * throws.
 */

import type { PoolClient } from "pg";
import pool from "@/lib/database/db";
import { resolveServerEndpoint } from "@/lib/ai/verify-findings";
import type { AiEndpoint } from "@/lib/ai/transport";
import { logError } from "@/lib/logging/log";
import {
  builtinCveIndex,
  supersedeDecision,
  type CveIndex,
} from "@/lib/scanner/builtin-cve-index";
import { canFire, runGate } from "@/lib/scanner/version-check-gate";
import { rangeParses } from "@/lib/scanner/version-range";
import type { Advisory, AdvisoryRange } from "./advisory";
import { parseStored } from "./definition";
import {
  advisoryKey,
  allocateCheckId,
  CAP_REACHED_NOTE,
  type ChatCall,
  checkIdBase,
  draftAdvisory,
  type DraftContext,
  type DraftOutcome,
  NO_PROVIDER_NOTE,
  storeDraft,
  type TokenMeter,
} from "./draft";
import { indexWithout } from "./export";
import {
  type Match,
  matchAdvisories,
  readableRanges,
  toAdvisoryRow,
  UNREADABLE_RANGE_NOTE,
} from "./match";
import { listProducts, type ResearchableProduct } from "./products";
import type { OfferedProduct } from "./prompt";
import {
  builtinEntries,
  type BuiltinEntry,
  type ExistingProposal,
  type LiveCheck,
  reviewChecks,
  writeReason,
} from "./review";
import { collectAdvisories, type Collected } from "./sources";
import {
  type AdvisoryInput,
  type AdvisoryState,
  finishRun,
  type RunOutcome,
  startRun,
  upsertAdvisory,
} from "./store";

const LOCK_KEY = "vulnradar.check-research.run";

/** The note on an advisory the model chose not to draft, so a later run keeps that answer. */
export const MODEL_SKIP_PREFIX = "The model skipped it: ";
export const ALREADY_RUNNING = "already running";

export interface ResearchCaps {
  dailyTokenCap: number;
  maxAdvisories: number;
  maxDrafts: number;
}

export interface RunOptions {
  trigger: "manual" | "schedule";
  actorId: number | null;
  caps: ResearchCaps;
}

/** What a test swaps; production reads the real ones. */
export interface RunDeps {
  endpoint?: () => AiEndpoint | null | Promise<AiEndpoint | null>;
  collect?: (opts: {
    products: readonly ResearchableProduct[];
    since: Date | null;
    now: Date;
  }) => Promise<Collected>;
  products?: () => ResearchableProduct[];
  index?: () => CveIndex;
  builtins?: (index: CveIndex) => BuiltinEntry[];
  call?: ChatCall;
}

export type RunResult =
  | { ok: false; reason: string }
  | {
      ok: true;
      runId: number;
      status: RunOutcome["status"];
      advisoriesSeen: number;
      draftsCreated: number;
      proposalsCreated: number;
      tokensUsed: number;
      errors: string[];
    };

/** Tokens every research run started in the last 24 hours has spent. */
export async function tokensUsedLast24h(): Promise<number> {
  const { rows } = await pool.query<{ used: string | number }>(
    `SELECT COALESCE(SUM(tokens_used), 0) AS used FROM check_research_runs
      WHERE started_at > now() - interval '24 hours'`,
  );
  return Number(rows[0]?.used ?? 0);
}

export function meterFor(runId: number, cap: number) {
  const meter = {
    total: 0,
    async admit(ceiling: number) {
      return (await tokensUsedLast24h()) + ceiling <= cap;
    },
    async record(tokens: number) {
      if (tokens <= 0) return;
      meter.total += tokens;
      await pool.query(
        "UPDATE check_research_runs SET tokens_used = tokens_used + $2 WHERE id = $1",
        [runId, tokens],
      );
    },
  };
  return meter satisfies TokenMeter;
}

/** Holds the run lock on its own connection, or null when another run has it. */
export async function takeLock(): Promise<PoolClient | null> {
  const client = await pool.connect();
  try {
    const { rows } = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext($1)) AS locked",
      [LOCK_KEY],
    );
    if (rows[0]?.locked === true) return client;
    client.release();
    return null;
  } catch (err) {
    client.release(true);
    throw err;
  }
}

/** Destroyed rather than returned to the pool, so the session lock goes with it. */
export const dropLock = (client: PoolClient) => client.release(true);

interface InstanceRow {
  check_id: string;
  status: string;
  proposal: "new" | "update" | "retire" | "upstream";
  target_check_id: string | null;
  product: string;
  cve_ids: string[];
  definition: unknown;
  definition_version: number;
  source_advisories: string[];
}

async function instanceRows(): Promise<InstanceRow[]> {
  const { rows } = await pool.query<InstanceRow>(
    `SELECT check_id, status, proposal, target_check_id, product, cve_ids,
            definition, definition_version, source_advisories
       FROM instance_checks`,
  );
  return rows;
}

interface StoredState {
  state: AdvisoryState;
  note: string | null;
  modified: number | null;
}

async function storedStates(): Promise<Map<string, StoredState>> {
  const { rows } = await pool.query<{
    source: string;
    advisory_id: string;
    state: AdvisoryState;
    state_note: string | null;
    modified: Date | string | null;
  }>(
    `SELECT source, advisory_id, state, state_note, modified
       FROM check_research_advisories`,
  );
  return new Map(
    rows.map((r) => [
      `${r.source}:${r.advisory_id}`,
      {
        state: r.state,
        note: r.state_note,
        modified: r.modified === null ? null : new Date(r.modified).getTime(),
      },
    ]),
  );
}

const time = (value: string | null) => {
  const t = value === null ? NaN : Date.parse(value);
  return Number.isNaN(t) ? null : t;
};

/**
 * The state stored for a match. A draftable advisory keeps what an earlier
 * run decided for it (drafted, failed, or skipped by the model) until its
 * database changes it, and one a check already exists for reads as drafted,
 * so a run never drafts the same CVE twice.
 */
export function carriedState(
  match: Match,
  stored: StoredState | undefined,
  draftedAs: string | undefined,
): AdvisoryInput {
  const row = toAdvisoryRow(match);
  if (match.state !== "draft-ready" && match.state !== "below-threshold") {
    return row;
  }
  if (draftedAs) {
    return { ...row, state: "drafted", stateNote: `Drafted as ${draftedAs}.` };
  }
  const keep =
    stored &&
    stored.modified === time(match.advisory.modified) &&
    (stored.state === "drafted" ||
      stored.state === "failed" ||
      (stored.state === "skipped" &&
        !!stored.note?.startsWith(MODEL_SKIP_PREFIX)));
  return keep ? { ...row, state: stored.state, stateNote: stored.note } : row;
}

/** The instance check already written for this advisory, by its source or by product and CVE. */
function draftedIndex(rows: readonly InstanceRow[]) {
  const news = rows.filter((r) => r.proposal === "new");
  return (a: Advisory): string | undefined => {
    const key = advisoryKey(a);
    const cves = new Set(a.cveIds);
    return (
      news.find((r) => r.source_advisories.includes(key)) ??
      news.find(
        (r) => r.product === a.product && r.cve_ids.some((c) => cves.has(c)),
      )
    )?.check_id;
  };
}

/** The outcome as the advisory row's state, or null to leave it as matched. */
function outcomeState(
  outcome: DraftOutcome,
): Pick<AdvisoryInput, "state" | "stateNote"> | null {
  switch (outcome.kind) {
    case "drafted":
      return {
        state: "drafted",
        stateNote: `Drafted as ${outcome.row.check_id}.`,
      };
    case "skipped":
      return {
        state: "skipped",
        stateNote: `${MODEL_SKIP_PREFIX}${outcome.reason}`,
      };
    case "failed":
      return { state: "failed", stateNote: outcome.reason };
    case "no-provider":
      return { state: "draft-ready", stateNote: NO_PROVIDER_NOTE };
    case "capped":
      return null;
  }
}

const offeredProducts = (
  products: readonly ResearchableProduct[],
): OfferedProduct[] =>
  products.map((p) => ({
    key: p.key,
    name: p.name,
    versionFrom: p.versionFrom,
  }));

const describe = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

export async function runResearch(
  opts: RunOptions,
  deps: RunDeps = {},
): Promise<RunResult> {
  let lock: PoolClient | null = null;
  let runId: number | null = null;
  const errors: string[] = [];
  let meter: ReturnType<typeof meterFor> | null = null;
  let advisoriesSeen = 0;
  let draftsCreated = 0;
  let proposalsCreated = 0;
  let sources: Collected["sources"] = {};
  let capped = false;
  try {
    lock = await takeLock();
    if (!lock) return { ok: false, reason: ALREADY_RUNNING };
    runId = await startRun(opts.trigger, opts.actorId);
    meter = meterFor(runId, opts.caps.dailyTokenCap);

    const { rows: last } = await pool.query<{ since: Date | string | null }>(
      // A "Draft now" run reads no sources, so it is not a point to read from.
      `SELECT max(started_at) AS since FROM check_research_runs
        WHERE status = 'ok' AND sources <> '{}'::jsonb`,
    );
    const since = last[0]?.since ? new Date(last[0].since) : null;
    const products = (deps.products ?? (() => listProducts().researchable))();
    const collected = await (deps.collect ?? collectAdvisories)({
      products,
      since,
      now: new Date(),
    });
    sources = collected.sources;
    advisoriesSeen = collected.advisories.length;
    const advisories = collected.advisories.map(readableRanges);

    const index = (deps.index ?? builtinCveIndex)();
    const read = new Set(advisories.map(advisoryKey));
    const again = (await unreadableAdvisories())
      .map(readableRanges)
      .filter((a) => a.publishedRanges && !read.has(advisoryKey(a)));
    const matched = matchAdvisories([...advisories, ...again], {
      researchable: new Set(products.map((p) => p.key)),
      rangesParse: (ranges: readonly AdvisoryRange[]) =>
        ranges.every(rangeParses),
      canFire,
      coveredBy: (a) => {
        const d = supersedeDecision(
          { id: "", product: a.product, cves: a.cveIds, ranges: a.ranges },
          index,
        );
        return d.kind === "superseded" ? d.checkId : null;
      },
    });
    const stored = await storedStates();
    // The limit counts only advisories not stored yet (or changed since), so
    // a run that hit it stores the next batch instead of the same top ones.
    let fresh = 0;
    let left = 0;
    const matches = matched.filter((m) => {
      const have = stored.get(advisoryKey(m.advisory));
      if (have && have.modified === time(m.advisory.modified)) return true;
      if (fresh < Math.max(0, opts.caps.maxAdvisories)) {
        fresh++;
        return true;
      }
      left++;
      return false;
    });
    // An error makes the run partial; the next one stores what is left.
    if (left > 0) {
      errors.push(
        `${left} advisories over the per-run limit of ${opts.caps.maxAdvisories} were not stored`,
      );
    }

    const rows = await instanceRows();
    const takenIds = new Set(rows.map((r) => r.check_id));
    const draftedAs = draftedIndex(rows);
    const states = new Map<Match, AdvisoryInput>();
    for (const match of matches) {
      const row = carriedState(
        match,
        stored.get(advisoryKey(match.advisory)),
        draftedAs(match.advisory),
      );
      states.set(match, row);
      try {
        await upsertAdvisory(row);
      } catch (err) {
        errors.push(`advisory ${match.advisory.id}: ${describe(err)}`);
      }
    }

    const endpoint = await (deps.endpoint ?? resolveServerEndpoint)();
    const offered = offeredProducts(products);
    const productName = (key: string) =>
      products.find((p) => p.key === key)?.name ?? key;

    // Review: every live instance check and every built-in, against what was read.
    const live: LiveCheck[] = [];
    const existing: ExistingProposal[] = [];
    for (const r of rows) {
      if (r.proposal !== "new") {
        if (r.target_check_id)
          existing.push({
            targetCheckId: r.target_check_id,
            proposal: r.proposal,
            definition: r.definition,
          });
        continue;
      }
      if (!["approved", "enabled", "disabled"].includes(r.status)) continue;
      const parsed = parseStored(r);
      if (parsed.ok)
        live.push({
          checkId: r.check_id,
          definition: parsed.definition,
          sourceAdvisories: r.source_advisories,
        });
    }
    const plans = reviewChecks({
      checks: live,
      builtins: (deps.builtins ?? builtinEntries)(index),
      advisories,
      existing,
      productName,
    });
    for (const plan of plans) {
      try {
        const id = allocateCheckId(
          checkIdBase(
            plan.definition.product,
            plan.definition.cves[0],
            plan.proposal,
          ),
          takenIds,
        );
        const definition = { ...plan.definition, id };
        const gate =
          plan.proposal === "retire"
            ? null
            : runGate(
                definition,
                plan.proposal === "upstream"
                  ? indexWithout(index, plan.targetCheckId)
                  : index,
              );
        const reason = await writeReason(
          plan,
          plan.targetCheckId,
          capped ? null : endpoint,
          meter,
          deps.call,
        );
        if (reason.by === "code" && reason.capped) capped = true;
        await storeDraft({
          definition,
          proposal: plan.proposal,
          targetCheckId: plan.targetCheckId,
          gate,
          sourceAdvisories: [advisoryKey(plan.advisory)],
          runId,
          model: reason.by === "model" ? (endpoint?.model ?? null) : null,
          createdBy: opts.actorId,
          notice: reason.text,
        });
        proposalsCreated++;
      } catch (err) {
        errors.push(
          `${plan.proposal} proposal for ${plan.targetCheckId}: ${describe(err)}`,
        );
      }
    }

    // Drafts, highest priority first.
    const ctx: DraftContext = {
      endpoint,
      products: offered,
      index,
      meter,
      takenIds,
      runId,
      actorId: opts.actorId,
      call: deps.call,
    };
    for (const match of matches) {
      const row = states.get(match)!;
      if (row.state !== "draft-ready") continue;
      if (endpoint && (capped || draftsCreated >= opts.caps.maxDrafts)) break;
      try {
        const outcome = await draftAdvisory(match.advisory, ctx);
        if (outcome.kind === "capped") {
          capped = true;
          break;
        }
        if (outcome.kind === "drafted") draftsCreated++;
        const next = outcomeState(outcome);
        if (next) await upsertAdvisory({ ...row, ...next });
      } catch (err) {
        errors.push(`draft for ${match.advisory.id}: ${describe(err)}`);
      }
    }
    if (capped) errors.unshift(CAP_REACHED_NOTE);
  } catch (err) {
    errors.push(describe(err));
    logError("check-research", "Check research run failed", err);
  } finally {
    if (lock) dropLock(lock);
  }
  if (runId === null) {
    return { ok: false, reason: errors[0] ?? "the run could not start" };
  }

  const reports = Object.values(sources);
  const status: RunOutcome["status"] =
    // No reports means the run failed before any source answered.
    reports.every((s) => s.status === "failed")
      ? "failed"
      : errors.length > 0 || reports.some((s) => s.status !== "ok")
        ? "partial"
        : "ok";
  const tokensUsed = meter?.total ?? 0;
  try {
    await finishRun(runId, {
      status,
      sources,
      advisoriesSeen,
      draftsCreated,
      proposalsCreated,
      tokensUsed,
      error: errors.length > 0 ? errors.join("; ").slice(0, 2000) : null,
    });
  } catch (err) {
    logError(
      "check-research",
      "Check research could not close its run row",
      err,
    );
  }
  return {
    ok: true,
    runId,
    status,
    advisoriesSeen,
    draftsCreated,
    proposalsCreated,
    tokensUsed,
    errors,
  };
}

interface AdvisoryRow {
  source: "nvd" | "osv";
  advisory_id: string;
  cve_ids: string[];
  ghsa_ids: string[];
  product: string | null;
  ranges: AdvisoryRange[] | null;
  cvss: Advisory["cvss"];
  db_severity: Advisory["dbSeverity"];
  kev_date: string | null;
  cwe: string[];
  published: string | null;
  modified: string | null;
  title: string | null;
  summary: string | null;
  reference_urls: string[];
  state: AdvisoryState;
  state_note: string | null;
}

const ADVISORY_COLUMNS = `source, advisory_id, cve_ids, ghsa_ids, product, ranges, cvss,
              db_severity, kev_date::text AS kev_date, cwe,
              published::text AS published, modified::text AS modified,
              title, summary, reference_urls, state, state_note`;

/**
 * Advisories set aside because a range could not be read. A run asks the
 * databases only for what changed, so these would never be looked at again by
 * a release that reads more of them.
 */
async function unreadableAdvisories(): Promise<Advisory[]> {
  const { rows } = await pool.query<AdvisoryRow>(
    `SELECT ${ADVISORY_COLUMNS} FROM check_research_advisories
      WHERE state = 'unprovable' AND state_note = $1`,
    [UNREADABLE_RANGE_NOTE],
  );
  return rows.map(advisoryFromRow);
}

/** A stored advisory read back into the shape the drafter takes. */
export function advisoryFromRow(r: AdvisoryRow): Advisory {
  return {
    source: r.source,
    id: r.advisory_id,
    cveIds: r.cve_ids,
    ghsaIds: r.ghsa_ids,
    product: r.product ?? "",
    ranges: r.ranges ?? [],
    cvss: r.cvss,
    dbSeverity: r.db_severity,
    kev: r.kev_date ? { dateAdded: r.kev_date, ransomware: false } : null,
    cwe: r.cwe,
    published: r.published,
    modified: r.modified,
    withdrawn: false,
    title: r.title ?? "",
    summary: r.summary ?? "",
    references: r.reference_urls,
  };
}

/** Advisory states a person may ask to draft; the rest the schema or the gate would refuse. */
const DRAFTABLE = new Set<AdvisoryState>([
  "draft-ready",
  "below-threshold",
  "drafted",
  "failed",
  "skipped",
]);

export type DraftNowResult =
  | { ok: false; reason: string }
  | { ok: true; runId: number; outcome: DraftOutcome };

/**
 * An admin's "Draft now" for one stored advisory, below the threshold
 * included. It takes the run lock and opens a run row of its own, so the call
 * counts against the same daily cap.
 */
export async function draftAdvisoryNow(
  input: {
    advisoryId: string;
    source?: "nvd" | "osv";
    actorId: number;
    dailyTokenCap: number;
  },
  deps: Pick<RunDeps, "endpoint" | "products" | "index" | "call"> = {},
): Promise<DraftNowResult> {
  const endpoint = await (deps.endpoint ?? resolveServerEndpoint)();
  if (!endpoint) return { ok: false, reason: NO_PROVIDER_NOTE };
  let lock: PoolClient | null = null;
  try {
    lock = await takeLock();
    if (!lock) return { ok: false, reason: ALREADY_RUNNING };
    const { rows } = await pool.query<AdvisoryRow>(
      `SELECT ${ADVISORY_COLUMNS}
         FROM check_research_advisories
        WHERE advisory_id = $1 AND ($2::text IS NULL OR source = $2)
        ORDER BY source = 'osv' DESC
        LIMIT 1`,
      [input.advisoryId, input.source ?? null],
    );
    const row = rows[0];
    if (!row) return { ok: false, reason: "advisory not found" };
    const modelSkip =
      row.state !== "skipped" ||
      !!row.state_note?.startsWith(MODEL_SKIP_PREFIX);
    if (!DRAFTABLE.has(row.state) || !modelSkip) {
      return {
        ok: false,
        reason: `not draftable: ${row.state_note ?? row.state}`,
      };
    }

    const runId = await startRun("manual", input.actorId);
    const meter = meterFor(runId, input.dailyTokenCap);
    const products = (deps.products ?? (() => listProducts().researchable))();
    let outcome: DraftOutcome;
    try {
      outcome = await draftAdvisory(readableRanges(advisoryFromRow(row)), {
        endpoint,
        products: offeredProducts(products),
        index: (deps.index ?? builtinCveIndex)(),
        meter,
        takenIds: new Set((await instanceRows()).map((r) => r.check_id)),
        runId,
        actorId: input.actorId,
        call: deps.call,
      });
      const next = outcomeState(outcome);
      if (next) {
        await upsertAdvisory({
          source: row.source,
          advisoryId: row.advisory_id,
          cveIds: row.cve_ids,
          ghsaIds: row.ghsa_ids,
          product: row.product,
          ranges: row.ranges ?? undefined,
          cvss: row.cvss ?? undefined,
          dbSeverity: row.db_severity,
          kevDate: row.kev_date,
          cwe: row.cwe,
          published: row.published,
          modified: row.modified,
          title: row.title,
          summary: row.summary,
          references: row.reference_urls,
          ...next,
        });
      }
    } catch (err) {
      await finishRun(runId, {
        status: "failed",
        tokensUsed: meter.total,
        error: describe(err),
      });
      throw err;
    }
    await finishRun(runId, {
      status:
        outcome.kind === "drafted" || outcome.kind === "skipped"
          ? "ok"
          : "partial",
      draftsCreated: outcome.kind === "drafted" ? 1 : 0,
      tokensUsed: meter.total,
      error:
        outcome.kind === "capped"
          ? CAP_REACHED_NOTE
          : outcome.kind === "failed"
            ? outcome.reason
            : null,
    });
    return { ok: true, runId, outcome };
  } catch (err) {
    logError(
      "check-research",
      "Check research could not draft an advisory",
      err,
    );
    return { ok: false, reason: describe(err) };
  } finally {
    if (lock) dropLock(lock);
  }
}
