import { tool } from "ai";
import { z } from "zod";

import pool from "@/lib/database/db";
import { resolveScanRow } from "@/lib/history/resolve-scan";
import { getScanResourceAccess } from "@/lib/teams/scan-teams";
import { getAssignableTeamIds } from "@/lib/auth/team-resource-access";
import { publicScanErrorMessage } from "@/lib/api/scan-error-message";
import { canMakeRequest, getUserPlan } from "@/lib/rate-limiting/daily-limits";
import { getPlanLimitsForPlan } from "@/lib/billing/plan-limits";
import { getPlanById } from "@/lib/billing/catalog";
import { getSetting } from "@/lib/config/runtime-config";
import {
  SEVERITY_ORDER,
  resolveApiKeyScopes,
} from "@/lib/config/client-constants";
import { ROUTES } from "@/lib/config/constants";
import { escapeLikePattern } from "@/lib/utils/escape";
import { getCheckDef } from "@/lib/scanner/registry";
import { getAsyncCheckDef } from "@/lib/scanner/async-check-catalog";
import { extractCheckId } from "@/lib/scanner/check-id";
import {
  confidenceLabel,
  gradeConfidence,
  type ConfidenceLabel,
} from "@/lib/scanner/confidence";
import { sanitizeUserName } from "@/lib/ai/system-prompt";
import { checkPagePath } from "@/lib/ai/chat/knowledge-tools";
import { accountToolOutput, untrusted } from "@/lib/ai/chat/untrusted";
import type { ScanJobStatus, Vulnerability } from "@/lib/scanner/types";

/**
 * The tools that read the signed-in reader's own account: their scans, plan,
 * quota, API keys, domains and totals. Everything here is scoped by the
 * session user id the route closes over in buildAccountTools; no tool takes an
 * identity argument, so a model that is talked into asking for someone else's
 * data has nowhere to put the id (tests/repo/ai-chat-tools-guard.test.ts).
 *
 * The chat route no longer runs slash commands (owner decision D36): "/history
 * abc" reaches the model as typed, and it answers through these same tools, so
 * a slash command and "show me scan abc" read the same rows through the same
 * ownership check.
 *
 * Text a scan brought back from a target, or that another person typed, goes
 * through untrusted() before the model sees it, and every result reaches the
 * model inside a labelled envelope (accountToolOutput).
 */

const MAX_FINDINGS_LISTED = 40;
const EVIDENCE_MAX_CHARS = 1_500;
const URL_MAX_CHARS = 300;
const TITLE_MAX_CHARS = 200;
const DESCRIPTION_MAX_CHARS = 1_200;
const RISK_MAX_CHARS = 1_500;
const FIX_STEP_MAX_CHARS = 600;
const MAX_FIX_STEPS = 12;
/** In the list of findings the steps are shorter, and past this many characters
 *  the rest come without them: a reply's look-ups share one budget. */
const LISTED_FIX_STEPS = 4;
const LISTED_FIX_STEP_CHARS = 240;
const LISTED_FIX_TOTAL_CHARS = 20_000;
const MAX_KEYS_LISTED = 25;
const MAX_DOMAINS_LISTED = 50;
// A factor reason is at most 160 characters, an AI check line 160 plus an
// 80-character citation (lib/scanner/types.ts).
const REASON_MAX_CHARS = 160;
const AI_CHECK_MAX_CHARS = 260;

const SCAN_STATUSES = [
  "pending",
  "running",
  "completed",
  "failed",
] as const satisfies readonly ScanJobStatus[];

const fixStepsOf = (f: Vulnerability, count: number, chars: number) =>
  (Array.isArray(f.fixSteps) ? f.fixSteps : [])
    .slice(0, count)
    .map((step) => untrusted(step, chars));

function rankSeverity(sev: string | undefined): number {
  const i = (SEVERITY_ORDER as readonly string[]).indexOf(sev ?? "");
  return i === -1 ? SEVERITY_ORDER.length : i;
}

function severityCounts(summary: unknown): Record<string, number> {
  const s = (summary ?? {}) as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const sev of SEVERITY_ORDER) {
    const n = Number(s[sev] ?? 0);
    if (n > 0) out[sev] = n;
  }
  return out;
}

/** Status, plus the reason a failed scan failed in the words the history
 *  page uses, never the raw stored error (it can carry internal detail). */
function scanState(
  status: string | null | undefined,
  error: string | null | undefined,
  kind?: string | null,
) {
  const s = status ?? "completed";
  if (s !== "failed") return { status: s };
  if (
    kind === "cancelled" ||
    kind === "admin_cancelled" ||
    error?.trim() === "Cancelled"
  )
    return { status: "cancelled" };
  return {
    status: s,
    failureReason: publicScanErrorMessage(error ?? null, kind),
  };
}

const scanLink = (publicId: string) =>
  `${ROUTES.HISTORY}?scan=${encodeURIComponent(publicId)}`;

/** -1 is how plan settings spell "no cap". */
const limitValue = (n: number) => (n === -1 ? "unlimited" : n);

/**
 * A finding's title and description, under a name that says whether we wrote
 * them. Registry checks carry the definition's own text, but software
 * inventory, port and protocol findings build theirs from what the target
 * sent (a banner, a version string, a DNS record), so a title is ours only
 * when it is exactly the definition's.
 */
function findingText(f: Vulnerability) {
  const checkId = extractCheckId(String(f.id ?? ""));
  const def = getCheckDef(checkId);
  const titleIsOurs =
    def?.title === f.title || getAsyncCheckDef(checkId)?.title === f.title;
  return {
    checkId,
    title: titleIsOurs
      ? { title: f.title }
      : { untrustedTitle: untrusted(f.title, TITLE_MAX_CHARS) },
    description:
      def && def.description === f.description
        ? { description: f.description }
        : {
            untrustedDescription: untrusted(
              f.description,
              DESCRIPTION_MAX_CHARS,
            ),
          },
  };
}

/** The shown confidence and its label, or nothing for a finding stored
 *  before findings carried one: a guessed number would overstate it. The
 *  grade weighs a finding by the label of the confidence it reads, which
 *  ignores the AI and a re-check, so that label is added when it differs. */
function confidenceOf(f: Vulnerability): {
  confidence?: number;
  confidenceLabel?: ConfidenceLabel;
  gradeConfidenceLabel?: ConfidenceLabel;
} {
  if (typeof f.confidence !== "number") return {};
  const shown = confidenceLabel(f.confidence);
  const graded = confidenceLabel(gradeConfidence(f));
  return {
    confidence: f.confidence,
    confidenceLabel: shown,
    ...(graded !== shown ? { gradeConfidenceLabel: graded } : {}),
  };
}

/**
 * Why a finding's confidence is what it is. Evidence, history, recheck and you
 * reasons are our own sentences. The AI verifier read the target's page to
 * reach its verdict, so its reason and the lines it says it checked are the
 * target's influence and travel as untrusted text.
 */
function confidenceReasons(f: Vulnerability) {
  const factors = Array.isArray(f.confidenceFactors) ? f.confidenceFactors : [];
  const checks = Array.isArray(f.aiChecks) ? f.aiChecks : [];
  return {
    ...(factors.length > 0
      ? {
          confidenceReasons: factors.map(({ source, effect, reason }) =>
            source === "ai"
              ? {
                  source,
                  effect,
                  untrustedReason: untrusted(reason, REASON_MAX_CHARS),
                }
              : { source, effect, reason },
          ),
        }
      : {}),
    ...(checks.length > 0
      ? {
          untrustedAiChecks: checks.map((c) =>
            untrusted(
              c.evidence
                ? `${c.text} (${c.evidence.kind}: ${c.evidence.ref})`
                : c.text,
              AI_CHECK_MAX_CHARS,
            ),
          ),
        }
      : {}),
  };
}

/** The finding a model asked for: the exact id, or the scan's only finding
 *  from that check (a bare check id, or a finding id from another scan). */
function pickFinding(findings: Vulnerability[], wanted: string) {
  const exact = findings.find((x) => x?.id === wanted);
  if (exact) return { finding: exact, candidates: [] };
  const checkId = extractCheckId(wanted);
  const candidates = findings.filter(
    (x) => extractCheckId(String(x?.id ?? "")) === checkId,
  );
  return {
    finding: candidates.length === 1 ? candidates[0] : undefined,
    candidates,
  };
}

export async function listMyScans(
  userId: number,
  opts: { limit?: number; urlContains?: string; status?: ScanJobStatus } = {},
) {
  const limit = Math.min(Math.max(opts.limit ?? 10, 1), 25);
  const contains = opts.urlContains?.trim().slice(0, 200);
  const filter = contains ? `%${escapeLikePattern(contains)}%` : null;
  const res = await pool.query<{
    public_id: string;
    url: string;
    status: string | null;
    error_message: string | null;
    failure_kind: string | null;
    summary: unknown;
    findings_count: number;
    scanned_at: string | Date;
  }>(
    `SELECT public_id, url, status, error_message, failure_kind, summary,
            findings_count, scanned_at
       FROM scan_history
      WHERE user_id = $1
        AND ($2::text IS NULL OR url ILIKE $2 ESCAPE '\\')
        AND ($4::text IS NULL OR status = $4)
      ORDER BY scanned_at DESC
      LIMIT $3`,
    [userId, filter, limit, opts.status ?? null],
  );
  return {
    count: res.rows.length,
    scans: res.rows.map((r) => ({
      scanId: r.public_id,
      url: untrusted(r.url, URL_MAX_CHARS),
      ...scanState(r.status, r.error_message, r.failure_kind),
      scannedAt: new Date(r.scanned_at).toISOString(),
      // A pending or failed row has an empty summary, which would read as a
      // clean result.
      ...(r.status && r.status !== "completed"
        ? {}
        : {
            findings: r.findings_count ?? 0,
            bySeverity: severityCounts(r.summary),
          }),
      link: scanLink(r.public_id),
    })),
  };
}

export async function getScan(
  userId: number,
  scanId: string,
  opts: { findingId?: string; severity?: string } = {},
) {
  const row = await resolveScanRow(scanId.trim());
  // Someone else's scan reads exactly like a missing one, so the assistant
  // cannot be used to probe which ids exist. A teammate's scan shared with a
  // team this user can read reports from is readable, as it is in History.
  const access = row ? await getScanResourceAccess(userId, row) : null;
  if (!row || !access?.canRead) {
    return {
      found: false as const,
      note: "No scan with that id on this account. list_my_scans gives the ids this account has.",
    };
  }
  const publicId = row.public_id ?? "";
  const meta = (row.result_meta ?? {}) as Record<string, unknown>;
  const findings = (
    Array.isArray(row.findings) ? (row.findings as Vulnerability[]) : []
  ).sort(
    (a, b) =>
      rankSeverity(a?.severity) - rankSeverity(b?.severity) ||
      // Within a severity, the findings the scanner is surest of first.
      (b?.confidence ?? 0) - (a?.confidence ?? 0),
  );

  const base = {
    found: true as const,
    scanId: publicId,
    url: untrusted(row.url, URL_MAX_CHARS),
    // A teammate typed this scan's URL and chose its target, so what it
    // brought back is another person's content, not the reader's.
    ...(row.user_id !== userId ? { sharedFromTeammate: true as const } : {}),
    ...scanState(row.status, row.error_message, row.failure_kind),
    scannedAt: new Date(row.scanned_at).toISOString(),
    durationMs: row.duration ?? null,
    bySeverity: severityCounts(row.summary),
    riskScore: meta.dangerScore ?? null,
    safetyRating: meta.safetyRating ?? null,
    sslGrade: meta.sslGrade ?? null,
    checksRun: meta.checksRun ?? null,
    link: publicId ? scanLink(publicId) : null,
  };

  if (opts.findingId) {
    const wanted = opts.findingId.trim();
    const { finding: f, candidates } = pickFinding(findings, wanted);
    if (!f) {
      const listed = (candidates.length > 1 ? candidates : findings)
        .slice(0, MAX_FINDINGS_LISTED)
        .map((x) => x.id)
        .join(", ");
      return {
        ...base,
        finding: null,
        note:
          candidates.length > 1
            ? `This scan has ${candidates.length} findings from that check. Pass one of: ${listed}`
            : `This scan has no finding "${untrusted(wanted, 120)}". Its findings are: ${listed}`,
      };
    }
    const text = findingText(f);
    return {
      ...base,
      finding: {
        id: f.id,
        checkId: text.checkId,
        ...text.title,
        severity: f.severity,
        category: f.category,
        ...confidenceOf(f),
        ...confidenceReasons(f),
        ...text.description,
        risk: untrusted(f.riskImpact, RISK_MAX_CHARS),
        fixSteps: fixStepsOf(f, MAX_FIX_STEPS, FIX_STEP_MAX_CHARS),
        page: checkPagePath(f.id),
        // What the scanner saw on the target. It is the target's content,
        // not ours, and can carry text written to steer an assistant.
        untrustedEvidence: untrusted(f.evidence, EVIDENCE_MAX_CHARS),
      },
    };
  }

  const filtered = opts.severity
    ? findings.filter((f) => f?.severity === opts.severity)
    : findings;
  const shown = filtered.slice(0, MAX_FINDINGS_LISTED);
  let fixChars = 0;
  const fixed = new Set<string>();
  return {
    ...base,
    findings: shown.map((f) => {
      const text = findingText(f);
      // One fix per check: several findings from one repeat the same steps.
      const steps =
        fixed.has(text.checkId) || fixChars >= LISTED_FIX_TOTAL_CHARS
          ? []
          : fixStepsOf(f, LISTED_FIX_STEPS, LISTED_FIX_STEP_CHARS);
      if (steps.length > 0) fixed.add(text.checkId);
      fixChars += steps.join("").length;
      return {
        id: f.id,
        checkId: text.checkId,
        ...text.title,
        severity: f.severity,
        category: f.category,
        ...confidenceOf(f),
        page: checkPagePath(f.id),
        ...(steps.length > 0 ? { fixSteps: steps } : {}),
      };
    }),
    ...(filtered.length > shown.length
      ? {
          note: `Showing the ${shown.length} most severe of ${filtered.length}. Ask for one severity to see the rest.`,
        }
      : {}),
  };
}

export async function getMyAccount(userId: number) {
  const [res, quota, plan] = await Promise.all([
    // No email: the provider does not need it to answer a quota question.
    pool.query<{
      name: string | null;
      role: string | null;
      created_at: string | Date;
      active_keys: number;
    }>(
      `SELECT name, role, created_at,
              (SELECT COUNT(*)::int FROM api_keys
                WHERE user_id = users.id AND revoked_at IS NULL) AS active_keys
         FROM users WHERE id = $1`,
      [userId],
    ),
    canMakeRequest(userId),
    // The plan the limits are enforced for: a gift outranks the stored plan.
    getUserPlan(userId),
  ]);
  const u = res.rows[0];
  if (!u) return { found: false as const };
  // null means billing is off on this deployment and nothing is capped.
  const limits = await getPlanLimitsForPlan(plan);
  const catalog = getPlanById(plan);
  const unlimited = quota.limit === -1;
  return {
    found: true as const,
    name: u.name ? sanitizeUserName(u.name) : null,
    plan,
    planName: catalog?.name ?? plan,
    ...(catalog && limits
      ? { priceUsdPerMonth: catalog.priceInCents / 100 }
      : {}),
    role: u.role || "user",
    memberSince: new Date(u.created_at).toISOString().slice(0, 10),
    scansToday: {
      used: quota.used,
      limit: unlimited ? "unlimited" : quota.limit,
      remaining: unlimited ? "unlimited" : quota.remaining,
      resetsAt: quota.resetsAt,
      canScanNow: quota.allowed,
    },
    limits: limits
      ? Object.fromEntries(
          Object.entries(limits).map(([k, v]) => [k, limitValue(v)]),
        )
      : "unlimited: billing is off on this deployment",
    apiKeys: {
      active: u.active_keys ?? 0,
      limit: limits ? limitValue(limits.apiKeys) : "unlimited",
    },
  };
}

export async function getMyStats(userId: number) {
  const res = await pool.query<{
    total_scans: number;
    scans_last_30d: number;
    scans_last_7d: number;
    last_scan_at: string | Date | null;
    total_critical: number;
    total_high: number;
    total_medium: number;
    total_low: number;
  }>(
    `SELECT
       COUNT(*)::int AS total_scans,
       COUNT(*) FILTER (WHERE scanned_at >= now() - interval '30 days')::int AS scans_last_30d,
       COUNT(*) FILTER (WHERE scanned_at >= now() - interval '7 days')::int AS scans_last_7d,
       MAX(scanned_at) AS last_scan_at,
       COALESCE(SUM((summary->>'critical')::int), 0)::int AS total_critical,
       COALESCE(SUM((summary->>'high')::int), 0)::int AS total_high,
       COALESCE(SUM((summary->>'medium')::int), 0)::int AS total_medium,
       COALESCE(SUM((summary->>'low')::int), 0)::int AS total_low
     FROM scan_history
     WHERE user_id = $1 AND status = 'completed'`,
    [userId],
  );
  const s = res.rows[0];
  return {
    note: "Completed scans only.",
    totalScans: s?.total_scans ?? 0,
    last30Days: s?.scans_last_30d ?? 0,
    last7Days: s?.scans_last_7d ?? 0,
    lastScanAt: s?.last_scan_at ? new Date(s.last_scan_at).toISOString() : null,
    findingsAcrossAllScans: {
      critical: s?.total_critical ?? 0,
      high: s?.total_high ?? 0,
      medium: s?.total_medium ?? 0,
      low: s?.total_low ?? 0,
    },
  };
}

const isoOrNull = (d: string | Date | null) =>
  d ? new Date(d).toISOString() : null;

/**
 * The reader's API keys, by an explicit column list. The hash, the legacy
 * ciphertext, the locator and the bound address never leave the database:
 * key_prefix is the part GET /keys already shows, and the binding is a yes or
 * no because the address itself is the reader's network.
 */
export async function listMyApiKeys(userId: number) {
  const [res, enabled, plan] = await Promise.all([
    pool.query<{
      name: string;
      key_prefix: string;
      scopes: unknown;
      created_at: string | Date;
      last_used_at: string | Date | null;
      revoked_at: string | Date | null;
      expires_at: string | Date | null;
      ip_bound: boolean;
      used_last_24h: number;
      unrevoked_total: number;
    }>(
      // Revoked keys pile up, so they sort last and the count is taken over
      // every row before LIMIT: 30 revoked keys must not hide the live one.
      `SELECT ak.name, ak.key_prefix, ak.scopes, ak.created_at, ak.last_used_at,
              ak.revoked_at, ak.expires_at, ak.bound_ip IS NOT NULL AS ip_bound,
              (SELECT COUNT(*)::int FROM api_usage au
                WHERE au.api_key_id = ak.id
                  AND au.used_at > NOW() - INTERVAL '24 hours') AS used_last_24h,
              (COUNT(*) FILTER (WHERE ak.revoked_at IS NULL) OVER ())::int
                AS unrevoked_total
         FROM api_keys ak
        WHERE ak.user_id = $1
        ORDER BY ak.revoked_at IS NULL DESC, ak.created_at DESC
        LIMIT $2`,
      [userId, MAX_KEYS_LISTED],
    ),
    getSetting("FEATURE_API_KEYS"),
    getUserPlan(userId),
  ]);
  const limits = await getPlanLimitsForPlan(plan);
  const now = Date.now();
  const keys = res.rows.map((k) => ({
    name: k.name,
    prefix: k.key_prefix,
    state: k.revoked_at
      ? "revoked"
      : k.expires_at && new Date(k.expires_at).getTime() <= now
        ? "expired"
        : "active",
    // NULL is a key from before scopes existed, which has every scope.
    scopes: resolveApiKeyScopes(k.scopes),
    createdAt: isoOrNull(k.created_at),
    lastUsedAt: isoOrNull(k.last_used_at),
    expiresAt: isoOrNull(k.expires_at),
    ...(k.revoked_at ? { revokedAt: isoOrNull(k.revoked_at) } : {}),
    ipBound: k.ip_bound,
    requestsLast24h: k.used_last_24h ?? 0,
  }));
  return {
    ...(enabled
      ? {}
      : {
          note: "API keys are turned off on this deployment, so no key authenticates until an admin turns them back on.",
        }),
    // The plan cap counts every key that is not revoked, as creating one does.
    activeKeys: res.rows[0]?.unrevoked_total ?? 0,
    keyLimit: limits ? limitValue(limits.apiKeys) : "unlimited",
    requestsPerDayPerKey: limits
      ? limitValue(limits.apiRequestsPerDay)
      : "unlimited",
    keys,
  };
}

/**
 * The reader's domains and their teams' domains, by the predicate
 * GET /domains uses: a teammate's row is listed only while its owner is still
 * on that team. The verification token never leaves the database, and the
 * last check's error text is a yes or no because it can echo DNS content.
 */
export async function listMyDomains(userId: number) {
  const [res, featureOn] = await Promise.all([
    pool.query<{
      domain: string;
      user_id: number;
      team_id: number | null;
      status: string;
      verified_at: string | Date | null;
      last_checked_at: string | Date | null;
      last_check_failed: boolean;
    }>(
      `SELECT domain, user_id, team_id, status, verified_at, last_checked_at,
              last_check_error IS NOT NULL AS last_check_failed
         FROM domains
        WHERE user_id = $1
           OR (team_id IN (SELECT team_id FROM team_members WHERE user_id = $1)
               AND EXISTS (SELECT 1 FROM team_members o
                            WHERE o.team_id = domains.team_id
                              AND o.user_id = domains.user_id))
        ORDER BY created_at DESC
        LIMIT $2`,
      [userId, MAX_DOMAINS_LISTED],
    ),
    getSetting("FEATURE_DOMAIN_VERIFICATION"),
  ]);
  // The rule lib/domains/scope.ts enforces for active probes and port scans:
  // seeing a teammate's verified row is not the same as scanning under it.
  const assignable = featureOn
    ? new Set(await getAssignableTeamIds(userId))
    : new Set<number>();
  return {
    ...(featureOn
      ? {}
      : {
          note: "Domain verification is turned off on this deployment, so no domain unlocks active probes or port scans.",
        }),
    domains: res.rows.map((d) => {
      const mine = d.user_id === userId;
      return {
        domain: mine ? d.domain : untrusted(d.domain, 255),
        ...(mine ? {} : { sharedByTeam: true as const }),
        status: d.status,
        verifiedAt: isoOrNull(d.verified_at),
        lastCheckedAt: isoOrNull(d.last_checked_at),
        lastCheckFailed: d.last_check_failed,
        usableForScanning:
          Boolean(featureOn) &&
          d.status === "verified" &&
          (mine || (d.team_id !== null && assignable.has(d.team_id))),
      };
    }),
  };
}

export const ACCOUNT_TOOL_NAMES = [
  "list_my_scans",
  "get_scan",
  "get_my_account",
  "get_my_stats",
  "list_my_api_keys",
  "list_my_domains",
] as const;

type AccountToolName = (typeof ACCOUNT_TOOL_NAMES)[number];

/**
 * What every account tool answers while staff are signed in as the reader.
 * Staff can already see the account, but a support chat would otherwise send
 * its scans, keys and domains to the AI provider as a side effect (owner
 * decision T9).
 */
export const IMPERSONATION_REFUSAL = {
  refused: true as const,
  reason:
    "A staff member is signed in as this account, so account lookups are off for this chat. Say so, and answer from the docs instead.",
};

export function buildAccountTools(
  userId: number,
  session: { impersonatedBy?: number | null },
) {
  const staff = session.impersonatedBy != null;
  const run = <T>(read: () => Promise<T>) =>
    staff ? Promise.resolve(IMPERSONATION_REFUSAL) : read();
  const toModelOutput =
    (name: AccountToolName) =>
    ({ output }: { output: unknown }) =>
      accountToolOutput(name, output);

  return {
    list_my_scans: tool({
      description:
        "The signed-in user's recent scans, newest first: ids, URLs, status, finding counts. Filter by URL part or status.",
      inputSchema: z.object({
        // A small model sends "10" for a number; coerce rather than bounce it.
        limit: z.coerce.number().int().min(1).max(25).optional(),
        url_contains: z.string().trim().max(200).optional(),
        status: z.enum(SCAN_STATUSES).optional(),
      }),
      execute: async ({ limit, url_contains, status }) =>
        run(() =>
          listMyScans(userId, { limit, urlContains: url_contains, status }),
        ),
      toModelOutput: toModelOutput("list_my_scans"),
    }),
    get_scan: tool({
      description:
        "One scan by id: findings worst first with fix steps, guide page and confidence, risk score, SSL grade, status. finding_id (a finding or check id) gives one finding's detail, evidence and why that confidence; severity lists one severity.",
      inputSchema: z.object({
        scan_id: z.string().trim().min(1).max(64),
        finding_id: z.string().trim().max(120).optional(),
        severity: z.enum(SEVERITY_ORDER).optional(),
      }),
      execute: async ({ scan_id, finding_id, severity }) =>
        run(() =>
          getScan(userId, scan_id, { findingId: finding_id, severity }),
        ),
      toModelOutput: toModelOutput("get_scan"),
    }),
    get_my_account: tool({
      description:
        "The signed-in user's plan, price, plan limits, API key count and today's scan quota. Use for any 'why can't I scan' or 'what plan am I on' question.",
      inputSchema: z.object({}),
      execute: async () => run(() => getMyAccount(userId)),
      toModelOutput: toModelOutput("get_my_account"),
    }),
    get_my_stats: tool({
      description:
        "Totals across the signed-in user's scan history: scans in the last 7 and 30 days, last scan, findings by severity.",
      inputSchema: z.object({}),
      execute: async () => run(() => getMyStats(userId)),
      toModelOutput: toModelOutput("get_my_stats"),
    }),
    list_my_api_keys: tool({
      description:
        "The signed-in user's API keys: name, prefix, state, scopes, last use, and the plan's key cap. Never returns a secret.",
      inputSchema: z.object({}),
      execute: async () => run(() => listMyApiKeys(userId)),
      toModelOutput: toModelOutput("list_my_api_keys"),
    }),
    list_my_domains: tool({
      description:
        "The signed-in user's and their teams' domains: verified or not, and which unlock active probes and port scans (why such a scan was refused).",
      inputSchema: z.object({}),
      execute: async () => run(() => listMyDomains(userId)),
      toModelOutput: toModelOutput("list_my_domains"),
    }),
  } satisfies Record<AccountToolName, unknown>;
}
