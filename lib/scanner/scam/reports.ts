/** Scam reports, the staff decisions about them, and what the check reads. */
import type { PoolClient } from "pg";
import pool from "@/lib/database/db";
import { serverAppUrl } from "@/lib/config/server-app-url";
import { maskSecrets } from "@/lib/scanner/mask-secrets.mjs";
import {
  decisionTarget,
  siteOf,
  type DecisionTarget,
  type NoTarget,
} from "./decision-target";
import {
  MAX_REPORT_NOTE,
  reportableLink,
  type ReportKind,
  type ScamType,
} from "./report-shared";
import type { StaffDecision } from "./verdict";

export const SCAM_REPORT_PAGE_SIZE = 25;

async function ownSite(): Promise<string> {
  const url = await serverAppUrl();
  return URL.canParse(url) ? siteOf(new URL(url).hostname).site : "";
}

/**
 * Put a report in the queue, or raise the count of the open row about the same
 * link. What the first report said stays: a later one only fills a gap, and
 * can move the row up when it comes from the site's owner.
 */
export async function recordScamReport(report: {
  kind: ReportKind;
  url: URL;
  type: ScamType | null;
  note: string | null;
  fromOwner: boolean;
}): Promise<void> {
  const link = reportableLink(report.url);
  const queryCut = link.endsWith("?");
  await pool.query(
    `INSERT INTO scam_reports
       (kind, link, query_cut, site, scam_type, note, from_owner)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (link, kind) WHERE status = 'new' DO UPDATE SET
       report_count = scam_reports.report_count + 1,
       query_cut = scam_reports.query_cut AND EXCLUDED.query_cut,
       note = COALESCE(scam_reports.note, EXCLUDED.note),
       from_owner = scam_reports.from_owner OR EXCLUDED.from_owner`,
    [
      report.kind,
      queryCut ? link.slice(0, -1) : link,
      queryCut,
      siteOf(report.url.hostname).site,
      report.type,
      // Masking can make a text longer, and the column holds MAX_REPORT_NOTE.
      report.note && maskSecrets(report.note).slice(0, MAX_REPORT_NOTE),
      report.fromOwner,
    ],
  );
}

export interface ScamReportRow {
  id: number;
  kind: ReportKind;
  link: string;
  site: string;
  type: ScamType | null;
  note: string | null;
  fromOwner: boolean;
  count: number;
  createdAt: string;
  /** What a decision would cover, or why staff can only dismiss. */
  target: DecisionTarget | NoTarget;
}

export interface ScamDecisionRow extends DecisionTarget {
  id: number;
  verdict: "scam" | "clear";
  reason: string | null;
  decidedAt: string;
  /** Null once the staff member's account is gone. */
  decidedBy: string | null;
}

export interface Page<T> {
  rows: T[];
  total: number;
}

/** The open reports: from the site's owner first, then the oldest. */
export async function listScamReports(
  limit: number,
  offset: number,
): Promise<Page<ScamReportRow>> {
  const own = await ownSite();
  const [page, count] = await Promise.all([
    pool.query<{
      id: string;
      kind: ReportKind;
      link: string;
      query_cut: boolean;
      site: string;
      scam_type: ScamType | null;
      note: string | null;
      from_owner: boolean;
      report_count: number;
      created_at: Date;
    }>(
      `SELECT id, kind, link, query_cut, site, scam_type, note, from_owner,
              report_count, created_at
         FROM scam_reports WHERE status = 'new'
        ORDER BY from_owner DESC, created_at, id LIMIT $1 OFFSET $2`,
      [limit, offset],
    ),
    pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM scam_reports WHERE status = 'new'",
    ),
  ]);
  return {
    rows: page.rows.map((r) => ({
      id: Number(r.id),
      kind: r.kind,
      link: r.link,
      site: r.site,
      type: r.scam_type,
      note: r.note,
      fromOwner: r.from_owner,
      count: r.report_count,
      createdAt: new Date(r.created_at).toISOString(),
      target: decisionTarget(new URL(r.link), r.query_cut, own),
    })),
    total: count.rows[0]?.n ?? 0,
  };
}

/** The decisions nobody withdrew, newest first. `search` matches part of the
 *  site or link. */
export async function listScamDecisions(
  search: string | null,
  limit: number,
  offset: number,
): Promise<Page<ScamDecisionRow>> {
  const [page, count] = await Promise.all([
    pool.query<{
      id: string;
      scope: DecisionTarget["scope"];
      target: string;
      verdict: ScamDecisionRow["verdict"];
      reason: string | null;
      decided_at: Date;
      decided_by: string | null;
    }>(
      `SELECT d.id, d.scope, d.target, d.verdict, d.reason, d.decided_at,
              COALESCE(u.name, u.email) AS decided_by
         FROM scam_decisions d LEFT JOIN users u ON u.id = d.decided_by
        WHERE d.withdrawn_at IS NULL
          AND ($1::text IS NULL OR strpos(lower(d.target), lower($1)) > 0)
        ORDER BY d.decided_at DESC, d.id DESC LIMIT $2 OFFSET $3`,
      [search, limit, offset],
    ),
    pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM scam_decisions d
        WHERE d.withdrawn_at IS NULL
          AND ($1::text IS NULL OR strpos(lower(d.target), lower($1)) > 0)`,
      [search],
    ),
  ]);
  return {
    rows: page.rows.map((r) => ({
      id: Number(r.id),
      scope: r.scope,
      target: r.target,
      verdict: r.verdict,
      reason: r.reason,
      decidedAt: new Date(r.decided_at).toISOString(),
      decidedBy: r.decided_by,
    })),
    total: count.rows[0]?.n ?? 0,
  };
}

/** The link of an open report, for staff to run the check on. */
export async function reportedLink(id: number): Promise<string | null> {
  const { rows } = await pool.query<{ link: string }>(
    "SELECT link FROM scam_reports WHERE id = $1",
    [id],
  );
  return rows[0]?.link ?? null;
}

/** Why a decision was not taken. Nothing was changed. */
export type Refusal = "gone" | "alreadyDecided" | "justDecided" | NoTarget;

export type DecisionOutcome =
  | { ok: true; kind: ReportKind; target: DecisionTarget | null }
  | { ok: false; refusal: Refusal };

const STATUS = {
  confirm: "confirmed",
  clear: "cleared",
  dismiss: "dismissed",
} as const;

export type ReportAction = keyof typeof STATUS;

/** A copy of the one in lib/referrals/conversion.ts, which would bring the
 *  billing code into every scan. */
async function inTransaction<T>(
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Decide one report: all of it or nothing. The report row is locked, so of two
 * people deciding it at once the second is told so, and two decisions about
 * one target through different reports meet at uq_scam_decisions_live.
 */
export async function decideScamReport(input: {
  id: number;
  action: ReportAction;
  reason: string | null;
  staffId: number;
}): Promise<DecisionOutcome> {
  const own = await ownSite();
  try {
    return await inTransaction<DecisionOutcome>(async (client) => {
      const { rows } = await client.query<{
        kind: ReportKind;
        link: string;
        query_cut: boolean;
        status: string;
      }>(
        "SELECT kind, link, query_cut, status FROM scam_reports WHERE id = $1 FOR UPDATE",
        [input.id],
      );
      const report = rows[0];
      if (!report) return { ok: false, refusal: "gone" };
      if (report.status !== "new") {
        return { ok: false, refusal: "alreadyDecided" };
      }

      let target: DecisionTarget | null = null;
      if (input.action !== "dismiss") {
        const found = decisionTarget(
          new URL(report.link),
          report.query_cut,
          own,
        );
        if (typeof found === "string") return { ok: false, refusal: found };
        target = found;
        await client.query(
          `UPDATE scam_decisions SET withdrawn_at = now()
            WHERE scope = $1 AND target = $2 AND withdrawn_at IS NULL`,
          [target.scope, target.target],
        );
        await client.query(
          `INSERT INTO scam_decisions (scope, target, verdict, reason, decided_by)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            target.scope,
            target.target,
            input.action === "confirm" ? "scam" : "clear",
            input.reason,
            input.staffId,
          ],
        );
      }
      await client.query(
        `UPDATE scam_reports
            SET status = $2, decided_at = now(), decided_by = $3
          WHERE id = $1`,
        [input.id, STATUS[input.action], input.staffId],
      );
      return { ok: true, kind: report.kind, target };
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      return { ok: false, refusal: "justDecided" };
    }
    throw error;
  }
}

/** Take a decision back. Null when it is gone or was withdrawn already. */
export async function withdrawScamDecision(
  id: number,
): Promise<Pick<ScamDecisionRow, "target" | "verdict"> | null> {
  const { rows } = await pool.query<
    Pick<ScamDecisionRow, "target" | "verdict">
  >(
    `UPDATE scam_decisions SET withdrawn_at = now()
      WHERE id = $1 AND withdrawn_at IS NULL
      RETURNING target, verdict`,
    [id],
  );
  return rows[0] ?? null;
}

/**
 * What staff decided about a link, given the addresses it leads through. A
 * confirmed scam anywhere on the way counts. A clearing counts only for the
 * last address, which is the page the check judges.
 */
export async function staffDecisionFor(
  urls: readonly URL[],
): Promise<StaffDecision | null> {
  const own = await ownSite();
  const targets = urls.map((u) => {
    const target = decisionTarget(u, u.search !== "", own);
    return typeof target === "string" ? null : target;
  });
  const asked = targets.filter((t) => t !== null);
  if (asked.length === 0) return null;
  const { rows } = await pool.query<
    DecisionTarget & { verdict: "scam" | "clear"; decided_at: Date }
  >(
    `SELECT scope, target, verdict, decided_at FROM scam_decisions
      WHERE withdrawn_at IS NULL
        AND (scope, target) IN (SELECT * FROM unnest($1::text[], $2::text[]))`,
    [asked.map((t) => t.scope), asked.map((t) => t.target)],
  );
  const last = targets.at(-1);
  const found =
    rows.find((r) => r.verdict === "scam") ??
    rows.find((r) => r.scope === last?.scope && r.target === last.target);
  return found
    ? { verdict: found.verdict, at: new Date(found.decided_at).toISOString() }
    : null;
}
