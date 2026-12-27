/**
 * The API quality pass: on a scan of an API, whether the API is well built,
 * as a report beside the security findings (./items.ts) with a grade of its
 * own (./grade.ts) that nothing scoring the scan ever reads.
 *
 * It runs only when the target is a REST, GraphQL, OpenAPI-described or
 * gRPC-web API, detected at high confidence or chosen by the person. Passive
 * by default: it reads the scanned answer and asks, through the probe runner
 * (lib/scanner/probe-runner.ts) and so inside its budget, its 429 and
 * challenge stops and its SSRF guards, for GETs only: the soft-404 baseline,
 * the OpenAPI document (the one the API names, else at most four well-known
 * paths) and at most five of the document's operations. Nothing sends a body,
 * a write method or a credential. The two active items run only when the scan
 * names them, and like every active probe only inside the server proof
 * (lib/domains/target-proof.ts): without one for the host nothing is sent
 * and the item reports as not checked.
 *
 * The requests start with the scan's checks and the report is built after
 * them, from the findings' check ids. Fail-open: an error leaves the report
 * out of the result and logs once.
 */

import { guardedCheck, PARSE_TIME_LIMIT_MS, wasCutOff } from "../check-guard";
import { logError } from "@/lib/logging/log";
import { currentScanId } from "@/lib/database/request-context";
import { extractCheckId } from "../check-id";
import {
  PROBE_BUDGET,
  runPathProbes,
  type ProbeFetch,
  type ProbeRequest,
  type ProbeStop,
  type ScanTier,
} from "../probe-runner";
import {
  baselineAnswerFor,
  baselineUrls,
  printAnswer,
  type Soft404Baseline,
} from "../soft-404";
import { resolveSelectedActiveProbes } from "../active-probe-catalog";
import { probeApiMethods, type RawSend } from "../active-probes/api-methods";
import { probeGraphqlDepth } from "../active-probes/graphql-depth";
import type { PathProbeCheck, ProbeResponse } from "../packs/types";
import type { ScanTarget, TargetType, Vulnerability } from "../types";
import type { ProvenTarget } from "@/lib/domains/target-proof";
import {
  API_QUALITY_VERSION,
  API_TARGET_TYPES,
  gradeApiQuality,
  type ApiQualityGrade,
} from "./grade";
import {
  evaluateItems,
  type ApiAnswer,
  type ApiQualityEvidence,
  type ApiQualityItemResult,
} from "./items";
import {
  MAX_DOCUMENT_CHARS,
  OPENAPI_WELL_KNOWN_PATHS,
  describedByLink,
  matchOperation,
  operationsToMatch,
  parseOpenApi,
  type OpenApiDocument,
} from "./openapi-match";

/** result_meta.apiQuality. */
export interface ApiQualityReport {
  version: number;
  /** Null when fewer than MIN_CHECKED_ITEMS items were checked. */
  grade: ApiQualityGrade | null;
  score: number | null;
  /** "Not enough to grade", or which failed items capped the grade. */
  note?: string;
  items: ApiQualityItemResult[];
}

/** An API, detected at high confidence or chosen (a choice counts as high). */
export function wantsApiQuality(
  target: Pick<ScanTarget, "type" | "label"> | null | undefined,
): boolean {
  return (
    !!target && target.label === "high" && API_TARGET_TYPES.has(target.type)
  );
}

/** Past the requests' own deadline, how long the pass may take to settle. */
const SETTLE_GRACE_MS = 1000;

/**
 * What the probe runner requires of a path probe. The pass's requests never
 * produce a finding: their verify keeps the answer and returns nothing.
 */
const CAPTURE: Omit<PathProbeCheck, "paths" | "verify"> = {
  id: "api-quality-request",
  title: "API quality request",
  category: "api",
  severity: "info",
  description: "",
  riskImpact: "",
  explanation: "",
  fixSteps: [],
  codeExamples: [],
  references: [],
  cwe: "",
  owasp: "",
  evidenceClass: "observed",
  method: "GET",
  scanTier: "quick",
};

interface Asked {
  answers: Map<string, ProbeResponse>;
  requests: ProbeRequest[];
  stoppedBy?: ProbeStop;
}

interface RunnerOptions {
  scannedUrl: string;
  tier: ScanTier;
  signal?: AbortSignal;
  fetch?: ProbeFetch;
  deadlineAt: number;
}

/**
 * GET each URL once through the probe runner. An answer that matches
 * `baseline` is held back by the runner and so is missing from `answers`.
 */
async function ask(
  urls: readonly string[],
  run: RunnerOptions,
  baseline: Soft404Baseline<ProbeResponse> | null,
  range?: { start: number; end: number },
): Promise<Asked> {
  const answers = new Map<string, ProbeResponse>();
  if (urls.length === 0) return { answers, requests: [] };
  const checks: PathProbeCheck[] = urls.map((url) => ({
    ...CAPTURE,
    paths: [url],
    ...(range ? { range } : {}),
    verify(response) {
      answers.set(url, response);
      return null;
    },
  }));
  const result = await runPathProbes({
    scannedUrl: run.scannedUrl,
    tier: run.tier,
    baseline,
    checks,
    signal: run.signal,
    fetch: run.fetch,
    deadlineAt: run.deadlineAt,
    budget: Math.min(urls.length, PROBE_BUDGET[run.tier]),
  });
  return {
    answers,
    requests: result.requests,
    ...(result.stoppedBy ? { stoppedBy: result.stoppedBy } : {}),
  };
}

const toAnswer = (r: ProbeResponse): ApiAnswer => ({
  url: r.url,
  status: r.status,
  headers: r.headers,
  body: r.body,
});

const absolute = (path: string, base: string): string | null => {
  try {
    return new URL(path, base).href;
  } catch {
    return null;
  }
};

/** The document is read whole up to this, through the runner's Range support. */
const DOCUMENT_RANGE = { start: 0, end: MAX_DOCUMENT_CHARS - 1 };

async function findDocument(
  main: ApiAnswer | null,
  scannedUrl: string,
  run: RunnerOptions,
): Promise<{
  document: OpenApiDocument | null;
  asked: string[];
  stoppedBy?: ProbeStop;
}> {
  let cutOff = false;
  const read = (answer: { body: string; url: string }) => {
    try {
      return guardedCheck(
        () => parseOpenApi(answer.body, answer.url),
        answer.body.length,
        PARSE_TIME_LIMIT_MS,
      );
    } catch (err) {
      if (!wasCutOff(err)) throw err;
      cutOff = true;
      return null;
    }
  };
  if (main) {
    const own = read(main);
    if (own) return { document: own, asked: [] };
  }
  const named = main ? describedByLink(main.headers, main.url) : null;
  const candidates = named
    ? [named]
    : OPENAPI_WELL_KNOWN_PATHS.map((p) => absolute(p, scannedUrl)).filter(
        (u): u is string => u !== null,
      );
  // A soft-404 baseline is not needed: an answer that is not an OpenAPI
  // document is never taken for one.
  const asked = await ask(candidates, run, null, DOCUMENT_RANGE);
  for (const url of candidates) {
    const answer = asked.answers.get(url);
    if (!answer || (answer.status !== 200 && answer.status !== 206)) continue;
    const document = read(answer);
    if (document) return { document, asked: candidates };
  }
  return {
    document: null,
    asked: candidates,
    ...(cutOff
      ? { stoppedBy: "deadline" as const }
      : asked.stoppedBy && asked.stoppedBy !== "budget"
        ? { stoppedBy: asked.stoppedBy }
        : {}),
  };
}

async function readBaseline(
  scannedUrl: string,
  run: RunnerOptions,
): Promise<Soft404Baseline<ProbeResponse> | null> {
  let urls: string[];
  try {
    urls = baselineUrls(scannedUrl);
  } catch {
    return null;
  }
  const asked = await ask(urls, run, null);
  const sides = urls
    .map((u) => asked.answers.get(u))
    .filter((a): a is ProbeResponse => a !== undefined)
    .map((answer) => ({ answer, print: printAnswer(answer) }));
  return sides.length > 0 ? { sides } : null;
}

export interface CollectOptions {
  url: string;
  targetType: TargetType;
  main: ApiAnswer | null;
  /** The scan's `scanners`, which name the active probes it may run. */
  scanners: readonly string[] | null | undefined;
  tier: ScanTier;
  signal?: AbortSignal;
  /** Epoch ms: no request is sent after it. */
  deadlineAt: number;
  /** The probe runner's fetch; the default is its safe-fetch one. */
  fetch?: ProbeFetch;
  /** How the active items send; the default is the pinned dispatcher. */
  send?: RawSend;
  /** The server proof the active items need, as for every active probe. */
  provenTarget?: ProvenTarget;
}

/** Every request the pass makes, and what came back. */
export async function collectApiEvidence(
  options: CollectOptions,
): Promise<ApiQualityEvidence> {
  const { url, targetType, main, tier, deadlineAt } = options;
  const scannedUrl = main?.url || url;
  const late = AbortSignal.timeout(Math.max(0, deadlineAt - Date.now()));
  const signal = options.signal
    ? AbortSignal.any([options.signal, late])
    : late;
  const run: RunnerOptions = {
    scannedUrl,
    tier,
    signal: options.signal,
    fetch: options.fetch,
    deadlineAt,
  };
  const selected = new Set(resolveSelectedActiveProbes(options.scanners));
  const wantsDocument = targetType !== "graphql" && targetType !== "grpc-web";
  const wantsMethods = selected.has("api-methods");
  const wantsDepth = targetType === "graphql" && selected.has("graphql-depth");
  // The active items reach only the proven server, at the address that served
  // the proof, as the active-probes branch does. Without a proof for the host
  // they send nothing and report as not asked for. Imported lazily for the
  // same reason as there: target-proof reaches the database.
  const proof =
    wantsMethods || wantsDepth || selected.has("graphql")
      ? await import("@/lib/domains/target-proof")
      : null;
  const onProof = <T>(target: string, fn: () => Promise<T>) =>
    proof?.onProvenTarget(options.provenTarget, target, fn) ?? undefined;

  const [baseline, found, methods, graphqlDepth] = await Promise.all([
    readBaseline(scannedUrl, run),
    wantsDocument
      ? findDocument(main, scannedUrl, run)
      : Promise.resolve({ document: null, asked: [] as string[] }),
    wantsMethods
      ? onProof(scannedUrl, () =>
          probeApiMethods(scannedUrl, { send: options.send, signal }),
        )
      : undefined,
    wantsDepth
      ? onProof(scannedUrl, () =>
          probeGraphqlDepth(scannedUrl, { send: options.send, signal }),
        )
      : undefined,
  ]);

  const operations = found.document ? operationsToMatch(found.document) : [];
  const operationUrls = operations.map((op) => absolute(op.url, scannedUrl));
  const asked = await ask(
    operationUrls.filter((u): u is string => u !== null),
    run,
    baseline,
  );
  const statusOf = (u: string | null) =>
    asked.requests.find((r) => r.url === u)?.status ?? null;
  const matches = operations.map((op, i) => {
    const u = operationUrls[i] ?? null;
    const answer = u ? asked.answers.get(u) : undefined;
    return matchOperation(op, answer ? toAnswer(answer) : null, statusOf(u));
  });

  const notFound = baselineAnswerFor(baseline, scannedUrl);
  return {
    url,
    targetType,
    main,
    notFound: notFound ? toAnswer(notFound) : null,
    openapi: {
      document: found.document,
      asked: found.asked,
      matches,
      answers: [...asked.answers.values()].map(toAnswer),
      ...("stoppedBy" in found && found.stoppedBy
        ? { stoppedBy: found.stoppedBy }
        : {}),
    },
    methods:
      methods === undefined
        ? { selected: false }
        : { selected: true, result: methods },
    graphqlDepth:
      graphqlDepth === undefined
        ? { selected: false }
        : { selected: true, result: graphqlDepth },
    // The introspection query is the active-probes branch's, which runs it
    // only inside a proof for the scanned URL's host.
    introspectionProbed:
      selected.has("graphql") &&
      !!proof?.hasProofFor(options.provenTarget, url),
  };
}

/** The report from the evidence and the check ids of the scan's findings. */
export function buildApiQuality(
  evidence: ApiQualityEvidence,
  findingIds: ReadonlySet<string>,
): ApiQualityReport {
  const items = evaluateItems({ ...evidence, findingIds });
  return { version: API_QUALITY_VERSION, ...gradeApiQuality(items), items };
}

export interface StartApiQuality extends Omit<
  CollectOptions,
  "targetType" | "deadlineAt"
> {
  /** The scan's target classification; the pass runs only for an API. */
  target: Pick<ScanTarget, "type" | "label"> | null | undefined;
  /** How long the requests may take, in ms. */
  timeoutMs: number;
}

function logFailure(err: unknown, url: string): void {
  logError("scanner", "API quality pass failed; the report was left out", err, {
    scanId: currentScanId() ?? undefined,
    url,
  });
}

/**
 * Start the pass's requests beside the scan's checks. Resolves null when the
 * target is not an API, when the pass failed (logged once) or when it ran out
 * of time; never rejects.
 */
export function startApiQuality(
  options: StartApiQuality,
): Promise<ApiQualityEvidence | null> {
  const { target, timeoutMs, ...rest } = options;
  if (!target || !wantsApiQuality(target)) return Promise.resolve(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const work = collectApiEvidence({
    ...rest,
    targetType: target.type,
    deadlineAt: Date.now() + timeoutMs,
  }).catch((err: unknown) => {
    logFailure(err, options.url);
    return null;
  });
  const settled = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs + SETTLE_GRACE_MS);
  });
  return Promise.race([work, settled]).finally(() => clearTimeout(timer));
}

/** The report, once the findings are known. Null when there is none. */
export async function finishApiQuality(
  started: Promise<ApiQualityEvidence | null>,
  findings: readonly Pick<Vulnerability, "id" | "alsoReportedBy">[],
): Promise<ApiQualityReport | null> {
  const evidence = await started;
  if (!evidence) return null;
  try {
    // A check that lost a dedupe merge still fired: its id lives on in the
    // survivor's alsoReportedBy.
    return buildApiQuality(
      evidence,
      new Set(
        findings.flatMap((f) => [
          extractCheckId(f.id),
          ...(f.alsoReportedBy ?? []),
        ]),
      ),
    );
  } catch (err) {
    logFailure(err, evidence.url);
    return null;
  }
}
