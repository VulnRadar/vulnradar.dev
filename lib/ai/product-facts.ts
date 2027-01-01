import {
  ACTIVE_PROBE_LIMITS_NOTE,
  ACTIVE_PROBE_OPTIONS,
  LEGACY_UMBRELLA_PROBE_IDS,
  activeProbeScanner,
} from "@/lib/scanner/active-probe-catalog";
import { allCheckDefs, getCategoryCounts } from "@/lib/scanner/registry";
import { CATEGORY_META } from "@/lib/scanner/category-meta";
import { SAFETY_THRESHOLDS } from "@/lib/scanner/safety-rating";
import {
  CONFIDENCE_MAX,
  CONFIDENCE_MIN,
  CONFIDENCE_THRESHOLDS,
} from "@/lib/scanner/confidence";
import { GRADE_RULES } from "@/lib/scanner/grade-rules";
import {
  CONFIG_SSL_GRADE_A_MIN_SCORE,
  CONFIG_SSL_GRADE_A_PLUS_MIN_SCORE,
  CONFIG_SSL_GRADE_B_MIN_SCORE,
  CONFIG_SSL_GRADE_C_MIN_SCORE,
  CONFIG_SSL_GRADE_D_MIN_SCORE,
} from "@/lib/config/config-values";
import { APP_NAME, APP_REPO, RELEASES_URL } from "@/lib/config/constants";
import type { HistoryReportFormat } from "@/lib/config/client-constants";
import type { Category } from "@/lib/scanner/types";

/**
 * Facts the assistant used to carry in its system prompt on every step, moved
 * behind get_product_facts so they are fetched when a question needs them.
 *
 * Two rules decide what is in here. A number or a list that code already
 * knows (check counts, the category table, the probe ids, the safety
 * thresholds, the export formats) is computed from that code, so it cannot be
 * wrong the way the typed copy was: the prompt said a single exploitable high
 * was the unsafe bar when the engine needs two, and listed CSV as browser
 * only after the API started serving it. Prose is typed only where no code
 * holds the fact, and each such block names the wrong answer it exists to
 * prevent.
 *
 * Pure and synchronous: nothing here reads the database or knows who is
 * asking, so it is safe to offer to any reader.
 */

export const PRODUCT_FACT_TOPICS = [
  "scanner",
  "scan-results",
  "active-probes",
  "self-hosting",
  "about",
] as const;
export type ProductFactTopic = (typeof PRODUCT_FACT_TOPICS)[number];

/** One topic is at most this many characters, so a lookup cannot cost the next
 *  model step more than a short answer's worth of tokens. */
export const PRODUCT_FACTS_MAX_CHARS = 3_000;

function scanner(): string {
  const counts = getCategoryCounts();
  const keys = Object.keys(CATEGORY_META) as Category[];
  const total = keys.reduce((sum, key) => sum + (counts[key] ?? 0), 0);
  const rows = keys
    .map(
      (key) =>
        `| ${CATEGORY_META[key].label} | ${counts[key] ?? 0} | ${CATEGORY_META[key].blurb} |`,
    )
    .join("\n");
  return `${keys.length} scanner categories, ${total} checks, all categories run in parallel.

| Category | Checks | What it covers |
|---|---|---|
${rows}

For which checks cover a topic, use find_checks. Quote a check id only if a tool returned it.`;
}

/** The codes the report endpoint serves. A Record, so a format added to
 *  HistoryReportFormat fails to compile here until it is described. */
const REPORT_FORMATS: Record<HistoryReportFormat, string> = {
  json: "JSON",
  csv: "CSV",
  sarif: "SARIF",
  pdf: "PDF",
  md: "Markdown (md or markdown)",
  compliance: "the compliance crosswalk",
};

function scanResults(): string {
  const {
    unsafeCriticalExploitWeight,
    unsafeHighExploitWeight,
    cautionMediumExploitWeight,
    cautionHighHardeningWeight,
  } = SAFETY_THRESHOLDS;
  const grades = (["D", "C", "B", "A", "A+"] as const)
    .map(
      (grade) =>
        `For ${grade}: ${GRADE_RULES.filter((rule) => rule.opens === grade)
          .map((rule) => rule.title)
          .join("; ")}.`,
    )
    .join("\n");
  return `Every scan reports severity counts AND a safety rating AND a 0 to 10 danger score AND a site grade. They coexist. Never say one of them does not exist.

Safety rating: safe, caution or unsafe. Exploitable means proven attackable (injection, SSRF, traversal, hard-coded secrets); a missing header is a hardening gap, not exploitable. Unsafe: ${unsafeCriticalExploitWeight}+ exploitable critical or ${unsafeHighExploitWeight}+ exploitable high. Caution: an exploitable critical or high below the unsafe bar, ${cautionMediumExploitWeight}+ exploitable mediums, or ${cautionHighHardeningWeight}+ high hardening gaps. Otherwise safe.
Danger score: shown as "Risk score". Anchored to the rating: safe tops out at 4, caution is 5 to 7, unsafe is 8 to 10, so a safe site never reads 10.
Site grade: decided by rules, not by the danger score. A site starts at F and climbs one grade each time every rule of the next grade holds. Only findings with high confidence break a rule. A scan that did not finish, or ran chosen categories only, gets no grade.
${grades}
Engine confidence: how far to trust the findings as a set. It blends how completely the scan ran with the finding confidences, weighted toward serious ones.
Finding confidence: each finding also has its own ${CONFIDENCE_MIN} to ${CONFIDENCE_MAX} confidence (high ${CONFIDENCE_THRESHOLDS.high}+, medium ${CONFIDENCE_THRESHOLDS.medium} to ${CONFIDENCE_THRESHOLDS.high - 1}, low under ${CONFIDENCE_THRESHOLDS.medium}); get_scan returns it with its reasons.
SSL grade: A+ to F on every HTTPS target, stored as result_meta.sslGrade. A+ needs score ${CONFIG_SSL_GRADE_A_PLUS_MIN_SCORE}+, A ${CONFIG_SSL_GRADE_A_MIN_SCORE}+, B ${CONFIG_SSL_GRADE_B_MIN_SCORE}+, C ${CONFIG_SSL_GRADE_C_MIN_SCORE}+, D ${CONFIG_SSL_GRADE_D_MIN_SCORE}+. Caps: TLS 1.3 is A+ eligible, TLS 1.2 caps at A, below TLS 1.2 is F. An expired, self-signed, hostname-mismatched or SAN-less certificate is F; a missing intermediate caps at C. HTTP-only targets are not graded (null), never F.
DNS records: each scan captures A, AAAA, CNAME, MX, NS, TXT, CAA and SOA, fresh per scan, no scheduled refresh.
Subdomains: discovery runs on every web scan and never delays it, so a first scan may finish before a fresh sweep does; a repeat scan reads the cached result.
Exports: ${Object.values(REPORT_FORMATS).join(", ")}; the API takes ?format= with the code (json, csv, sarif, pdf, md, compliance).
History links use random ids, not sequential numbers.`;
}

function activeProbes(): string {
  const probes = ACTIVE_PROBE_OPTIONS.map(
    (p) => `- ${activeProbeScanner(p.id)}: ${p.description}`,
  ).join("\n");
  const findings = allCheckDefs
    .filter((d) => d.category === "active-probes")
    .map((d) => d.id)
    .join(", ");
  return `Active probing is ${ACTIVE_PROBE_OPTIONS.length} individually selectable probes. Each is OFF by default and needs a verified domain, one whose ownership you have proven. Request one in the scanners array by its token; the bare active-probes token means the original ${LEGACY_UMBRELLA_PROBE_IDS.length} (${LEGACY_UMBRELLA_PROBE_IDS.join(", ")}), and any other runs only when named. They are separate from the portScan boolean (the tcp banner sweep), which also needs a verified domain.

${probes}

Findings are filed under the active-probes category: ${findings}.
${ACTIVE_PROBE_LIMITS_NOTE}`;
}

// Each block here exists to stop one wrong answer, named in its line.
function selfHosting(): string {
  return `Public repo: https://github.com/${APP_REPO}, releases at ${RELEASES_URL}. For setup steps, Caddy, backups and the first admin, search the Self-Hosting docs page.

- Not shipped: no helm chart, no Kubernetes manifests, no install.sh. Stops the answer that points at a file that does not exist. Kubernetes means build the included Dockerfile and write your own Deployment; the documented path is docker compose.
- The app container in docker-compose.yml is capped at 1 CPU and 512 MB. The Self-Hosting docs size a demo at 1 vCPU and 1 GB, a 10-user team at 2 vCPU and 2 GB. Stops "it needs a big server".
- The first account on a fresh instance becomes super_admin by itself. Never tell anyone to UPDATE it to admin: admin is lower, it demotes the only staff account and no screen can undo it.
- Match the reader's setup. On Pterodactyl or Pelican use the panel plus docker compose, or backups through the built-in JavaScript dumper when postgresql-client cannot be installed. On Render, Fly or Railway build the Dockerfile and point DATABASE_URL at managed Postgres. Never push a paid VPS on someone who already has a panel or a PaaS.
- Never discuss the actual values of env vars on someone's live deployment; names and .env.example are fine.`;
}

// Stops "who made this" being answered from a model's guess, and keeps the
// history from being volunteered when nobody asked.
function about(): string {
  return `${APP_NAME} is open source under GPL-3.0, at https://github.com/${APP_REPO}. It is built and maintained by RejectModders (rejectmodders.dev).
History: RejectModders started Zero-Trace in mid-2025, a CLI security scanner for finding hidden vulnerabilities. It grew into ${APP_NAME} in late 2025, a full platform with severity-rated reports instead of a CLI-only tool.
Give this only when asked who makes or owns ${APP_NAME} or about its background. Keep it factual and brief, not a pitch.`;
}

const TOPICS: Record<ProductFactTopic, () => string> = {
  scanner,
  "scan-results": scanResults,
  "active-probes": activeProbes,
  "self-hosting": selfHosting,
  about,
};

export function getProductFacts(topic: ProductFactTopic): string {
  return TOPICS[topic]();
}
