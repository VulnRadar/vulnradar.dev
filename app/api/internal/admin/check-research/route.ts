import { NextResponse } from "next/server";
import pool from "@/lib/database/db";
import { getClientIp } from "@/lib/api/request-utils";
import { withErrorHandling } from "@/lib/api/api-utils";
import { logAction, requirePermission } from "@/lib/auth/authorization";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { resolveProviderName } from "@/lib/ai/provider";
import { resolveServerEndpoint } from "@/lib/ai/verify-findings";
import { getSetting } from "@/lib/config/runtime-config";
import { logError } from "@/lib/logging/log";
import { ALREADY_RUNNING, tokensUsedLast24h } from "@/lib/check-research/run";
import {
  lastRunStartedAt,
  nextScheduledRun,
  researchCaps,
  scheduleHours,
  startResearch,
} from "@/lib/check-research/worker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * How long POST waits for the run to answer "already running". That answer
 * is the run's first step (one lock query), long before it reads a source.
 * shortcut: a lock query slower than this reads as started and the refusal
 * only reaches the log; expose the lock from run.ts if that is ever seen.
 */
const LOCK_ANSWER_MS = 1_500;

interface LastRun {
  id: string;
  trigger: string;
  started_at: string;
  finished_at: string | null;
  status: string;
  sources: unknown;
  advisories_seen: number;
  drafts_created: number;
  proposals_created: number;
  tokens_used: number;
  error: string | null;
}

/**
 * GET /api/internal/admin/check-research
 *
 * Whether this server has an AI provider (by name only: never the key or the
 * base URL), the schedule, the caps and the last 24 hours' tokens, how many
 * checks are in each status and advisories in each state, and the last run.
 */
export const GET = withErrorHandling(async () => {
  const admin = await requirePermission(
    STAFF_PERMISSIONS.MANAGE_CHECK_RESEARCH,
  );
  if (!admin) {
    return NextResponse.json(
      { error: "Admin access required." },
      { status: 403 },
    );
  }
  const endpoint = await resolveServerEndpoint();
  const [intervalSetting, caps, tokens, last, checks, advisories, lastRun] =
    await Promise.all([
      getSetting("CHECK_RESEARCH_INTERVAL_HOURS"),
      researchCaps(),
      tokensUsedLast24h(),
      lastRunStartedAt(),
      pool.query<{ status: string; n: string }>(
        "SELECT status, count(*) AS n FROM instance_checks GROUP BY status",
      ),
      pool.query<{ state: string; n: string }>(
        "SELECT state, count(*) AS n FROM check_research_advisories GROUP BY state",
      ),
      pool.query<LastRun>(
        `SELECT id, trigger, started_at, finished_at, status, sources,
                advisories_seen, drafts_created, proposals_created,
                tokens_used, error
           FROM check_research_runs ORDER BY id DESC LIMIT 1`,
      ),
    ]);
  const hours = scheduleHours(intervalSetting);
  const run = lastRun.rows[0];
  return NextResponse.json({
    provider: endpoint
      ? { configured: true, name: resolveProviderName(endpoint.baseUrl) }
      : { configured: false, name: null },
    schedule: {
      intervalHours: hours,
      nextRunAt:
        nextScheduledRun(hours, last, new Date())?.toISOString() ?? null,
    },
    caps,
    tokensLast24h: tokens,
    checks: Object.fromEntries(checks.rows.map((r) => [r.status, Number(r.n)])),
    advisories: Object.fromEntries(
      advisories.rows.map((r) => [r.state, Number(r.n)]),
    ),
    lastRun: run
      ? {
          id: Number(run.id),
          trigger: run.trigger,
          startedAt: run.started_at,
          finishedAt: run.finished_at,
          status: run.status,
          sources: run.sources,
          advisoriesSeen: run.advisories_seen,
          draftsCreated: run.drafts_created,
          proposalsCreated: run.proposals_created,
          tokensUsed: run.tokens_used,
          error: run.error,
        }
      : null,
  });
});

/**
 * POST /api/internal/admin/check-research
 *
 * Starts a research run with the current caps. 409 while another run holds
 * the lock, 429 once the last 24 hours have spent the daily token cap. The run
 * goes on after the answer (202); it ends in its own audit row.
 */
export const POST = withErrorHandling(async () => {
  const admin = await requirePermission(
    STAFF_PERMISSIONS.MANAGE_CHECK_RESEARCH,
  );
  if (!admin) {
    return NextResponse.json(
      { error: "Admin access required." },
      { status: 403 },
    );
  }
  const blocked = refuseWhileImpersonating(admin, "Starting check research");
  if (blocked) return blocked;

  const [caps, tokens] = await Promise.all([
    researchCaps(),
    tokensUsedLast24h(),
  ]);
  if (tokens >= caps.dailyTokenCap) {
    return NextResponse.json(
      {
        error: `Check research has spent ${tokens} of its ${caps.dailyTokenCap} tokens in the last 24 hours. Raise the daily cap or wait.`,
      },
      // shortcut: the cap is a rolling 24 hours, so an hour is a hint, not when room frees; compute it from the oldest run if a client ever retries on it.
      { status: 429, headers: { "Retry-After": "3600" } },
    );
  }

  const run = startResearch("manual", admin.id).catch((err) => {
    logError("check-research", "A manual check research run threw", err, {
      adminId: admin.id,
    });
    return { ok: false as const, reason: "the run could not start" };
  });
  const early = await Promise.race([
    run,
    new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), LOCK_ANSWER_MS).unref?.(),
    ),
  ]);
  if (early && !early.ok && early.reason === ALREADY_RUNNING) {
    return NextResponse.json(
      { error: "A check research run is already going." },
      { status: 409 },
    );
  }

  if (early && !early.ok) {
    // runResearch logged the cause; its text is not the caller's to read.
    return NextResponse.json(
      { error: "The run could not start. The error log has the cause." },
      { status: 500 },
    );
  }
  await logAction(
    admin.id,
    null,
    "check_research.run_started",
    "Started a check research run",
    await getClientIp(),
  );
  return NextResponse.json(
    early ? { finished: true, run: early } : { started: true },
    { status: early ? 200 : 202 },
  );
});
