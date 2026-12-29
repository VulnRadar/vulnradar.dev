import pool from "@/lib/database/db";
import { decryptApiKey } from "@/lib/auth/crypto";
import type { Vulnerability } from "@/lib/scanner/types";
import { AI_CONFIDENCE_MAX, combineConfidence } from "@/lib/scanner/confidence";
import { evidenceOf } from "@/lib/scanner/adaptive-confidence";
import { maskFinding, maskSecrets } from "@/lib/scanner/mask-secrets.mjs";
import type {
  EvidenceClass,
  ResolvedEvidence,
} from "@/lib/scanner/evidence-class";
import { VERIFY_SYSTEM_PROMPT } from "./verify-context";
import {
  buildPassContext,
  isUsableProbe,
  scannerSawFromRow,
  type FindingContext,
  type ProbeData,
  type ProbeStatus,
  type ScannerSaw,
} from "./verify-probe";
import { resolveInstanceModel } from "@/lib/ai/instance-model";
import { resolveAiBaseUrl } from "@/lib/ai/provider";
import { postChatCompletion, type AiEndpoint } from "@/lib/ai/transport";
import { resolveAiCallTimeoutMs } from "@/lib/ai/reasoning";
import { CALL_FRAMING_TOKENS, maxInputTokens } from "@/lib/ai/token-ceiling";
import { getSettings } from "@/lib/config/runtime-config";
import { APP_NAME } from "@/lib/config/constants";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import { logSafeError, logValue } from "@/lib/logging/log-value";
import { AI_FEEDBACK_NOTE } from "@/lib/scanner/feedback-source";
import { newBlockId, untrustedBlock } from "./untrusted-block";
import { visibleText } from "./think-parser";
import { UNREADABLE_AI_KEY_MESSAGE } from "./unreadable-key";
import {
  settleAiTokens,
  type AiTokenReservation,
} from "@/lib/billing/ai-usage";

type AiVerdict = "confirmed" | "possible_fp" | "uncertain";
type AiCheck = NonNullable<Vulnerability["aiChecks"]>[number];
type EvidenceKind = NonNullable<AiCheck["evidence"]>["kind"];

interface VerifyResult {
  id: string;
  verdict: AiVerdict;
  confidence: number;
  reason: string;
  /** What the verifier says it looked at, each with a citation only when the citation checked out. */
  checks: AiCheck[];
  /** The model that answered; absent when no model was asked. */
  model?: string;
  checkedAt?: string;
  /** What the probe this verdict was judged against returned. */
  probeStatus?: ProbeStatus;
}

export { VERDICT_BANDS, verdictScale, type VerdictBand } from "./verdict-scale";

// The endpoint type lives with the transport that sends to it. It stays
// exported from here as well because this module is where an endpoint is
// resolved (lib/ai/review-source.ts, scan-summary.ts and auto-tag-suggest.ts
// all import the resolvers and the type together), so that DB lookup and
// env-var resolution is not duplicated by each of them.
export type { AiEndpoint };
// ProbeData moved to verify-probe.ts with the probe; the eval cases and the
// prompt builder still name it from here.
export type { ProbeData };

interface VerifySettings {
  maxTokens: number;
  chunkSize: number;
  callTimeoutMs: number;
  reasoningTimeoutMultiplier: number;
  probeTimeoutMs: number;
  totalTimeoutMs: number;
  probeBodySnippetChars: number;
}

/**
 * Resolves the admin-editable AI settings once per batch (not once per
 * finding), so a scan with hundreds of findings issues a single settings
 * lookup instead of one per AI call.
 */
async function resolveVerifySettings(): Promise<VerifySettings> {
  const settings = await getSettings([
    "AI_VERIFY_MAX_TOKENS",
    "AI_VERIFY_CHUNK_SIZE",
    "AI_VERIFY_CALL_TIMEOUT_MS",
    "AI_REASONING_TIMEOUT_MULTIPLIER",
    "AI_VERIFY_PROBE_TIMEOUT_MS",
    "AI_VERIFY_TOTAL_TIMEOUT_MS",
    "AI_VERIFY_PROBE_BODY_SNIPPET_CHARS",
  ] as const);
  return {
    maxTokens: settings.AI_VERIFY_MAX_TOKENS,
    chunkSize: settings.AI_VERIFY_CHUNK_SIZE,
    callTimeoutMs: settings.AI_VERIFY_CALL_TIMEOUT_MS,
    reasoningTimeoutMultiplier: settings.AI_REASONING_TIMEOUT_MULTIPLIER,
    probeTimeoutMs: settings.AI_VERIFY_PROBE_TIMEOUT_MS,
    totalTimeoutMs: settings.AI_VERIFY_TOTAL_TIMEOUT_MS,
    probeBodySnippetChars: settings.AI_VERIFY_PROBE_BODY_SNIPPET_CHARS,
  };
}

export async function resolveServerEndpoint(): Promise<AiEndpoint | null> {
  const baseUrl = resolveAiBaseUrl();
  if (!baseUrl) return null;
  const model = await resolveInstanceModel(baseUrl);
  return { baseUrl, apiKey: process.env.AI_API_KEY ?? "", model };
}

/**
 * Users whose saved AI key has already been reported as unreadable by this
 * process. A key that does not decrypt is a standing fact about a stored row,
 * not an event: resolveUserEndpoint runs for every verification, summary, tag
 * suggestion and quota check, so reporting it each time would be an error row
 * per request for as long as the row stays that way. A user is dropped from
 * the set the moment their key reads again, so a second breakage is reported.
 */
const unreadableKeyReported = new Set<number>();

function reportUnreadableUserKey(userId: number, err: unknown): void {
  if (unreadableKeyReported.has(userId)) return;
  unreadableKeyReported.add(userId);
  // The cause is the decrypt error's message, which never carries the value
  // being decrypted. The ciphertext itself is deliberately not logged.
  console.error(
    `[AI-ENDPOINT] The saved AI key for user ${userId} does not decrypt, so their verification, summaries, tag suggestions and repository reviews are refused until they save it again. If API_KEY_ENCRYPTION_KEY was rotated, set PREVIOUS_API_KEY_ENCRYPTION_KEY to the old value; otherwise the user has to save the key again (${err instanceof Error ? err.message : "decrypt failed"}). Reported once per process per user.`,
  );
}

/**
 * resolveUserEndpoint's answer for a saved key that no longer decrypts. Not
 * null, because null means "use the instance's AI", and for this user that
 * would send their scan to a provider they did not choose, on the instance's
 * allowance. Every caller refuses instead (UNREADABLE_AI_KEY_MESSAGE).
 */
export const UNREADABLE_AI_KEY = Object.freeze({ unreadable: true as const });
export type UnreadableAiKey = typeof UNREADABLE_AI_KEY;

export function isUnreadableAiKey(
  endpoint: AiEndpoint | UnreadableAiKey,
): endpoint is UnreadableAiKey {
  return endpoint === UNREADABLE_AI_KEY;
}

/**
 * The AI endpoint a user configured for themselves; null for everything that
 * means "use the instance's" (no row, the VulnRadar AI option, an incomplete
 * row, a lookup that threw); or UNREADABLE_AI_KEY for a saved key that no
 * longer decrypts (a rotated API_KEY_ENCRYPTION_KEY with no
 * PREVIOUS_API_KEY_ENCRYPTION_KEY set).
 *
 * Both failures are logged so an operator can tell them apart from a user who
 * never configured anything.
 */
export async function resolveUserEndpoint(
  userId: number,
): Promise<AiEndpoint | UnreadableAiKey | null> {
  try {
    const result = await pool.query(
      `SELECT use_vulnradar_ai, model_id, api_key_encrypted, base_url
       FROM user_ai_configs WHERE user_id = $1`,
      [userId],
    );
    const row = result.rows[0];
    if (
      !row ||
      row.use_vulnradar_ai ||
      !row.base_url ||
      !row.model_id ||
      !row.api_key_encrypted
    ) {
      return null;
    }
    let apiKey: string;
    try {
      apiKey = decryptApiKey(row.api_key_encrypted as string);
    } catch (err) {
      reportUnreadableUserKey(userId, err);
      return UNREADABLE_AI_KEY;
    }
    unreadableKeyReported.delete(userId);
    return {
      baseUrl: (row.base_url as string).replace(/\/$/, ""),
      model: row.model_id as string,
      apiKey,
    };
  } catch (err) {
    console.error(
      `[AI-ENDPOINT] Could not read the AI settings of user ${userId}, so their AI calls use the instance's AI:`,
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

/**
 * Where a user's one-shot AI call goes: their own endpoint, else the
 * instance's, else null when neither is configured. UNREADABLE_AI_KEY is
 * passed through, never replaced by the instance's endpoint.
 */
export async function resolveEndpointFor(
  userId: number | null,
): Promise<AiEndpoint | UnreadableAiKey | null> {
  return (
    (userId ? await resolveUserEndpoint(userId) : null) ??
    resolveServerEndpoint()
  );
}

/**
 * Parses a verdict object out of the model's raw text. Tries a strict parse
 * first, then falls back to extracting the first `{...}` substring — a model
 * that prefixes its JSON with a stray sentence (despite the "return only
 * JSON" instruction) would otherwise fail JSON.parse on the whole response
 * and lose the finding entirely.
 */
function tryParseVerdictJson(clean: string): Record<string, unknown> | null {
  try {
    return JSON.parse(clean) as Record<string, unknown>;
  } catch {
    /* fall through to substring extraction below */
  }
  const start = clean.indexOf("{");
  const end = clean.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(clean.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** What the call was given, which is all a citation in the answer may point at. */
export interface VerifyInputs {
  finding?: Vulnerability;
  probe?: ProbeData;
  scannerSaw?: ScannerSaw;
}

const MAX_CHECKS = 4;
const MAX_CHECK_CHARS = 160;
const MAX_REF_CHARS = 80;
/** A ref this short ("a", "th") is a substring of nearly any page, so it proves nothing. */
const MIN_QUOTED_REF_CHARS = 4;
/** An answer that names nothing it looked at is not allowed to sound sure. */
const NO_CHECKS_CONFIDENCE_CAP = 75;
/** The rubric's floor for a verdict: below it the answer is uncertain. */
const SURE_FROM = 70;
const UNCERTAIN_CONFIDENCE_CAP = SURE_FROM - 1;
const EVIDENCE_KINDS: readonly EvidenceKind[] = [
  "probe",
  "body",
  "header",
  "scanner_saw",
];
// The lines are the target's page retold by a model, so anything that would
// render as markup or a link is refused rather than escaped and kept.
const MARKUP = /<[a-z!/?]|\]\(|`/i;

function plainLine(raw: string, max: number): string | null {
  const line = raw
    // Control and invisible format characters (bidi overrides, zero-width)
    // could make the stored line read differently from what it says.
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return line && line.length <= max && !MARKUP.test(line) ? line : null;
}

function hasHeader(
  headers: Record<string, unknown> | undefined,
  name: string,
): boolean {
  const wanted = name.toLowerCase();
  return Object.keys(headers ?? {}).some((k) => k.toLowerCase() === wanted);
}

function lineRef(ref: string, prefix = ""): number | null {
  const m = new RegExp(`^${prefix}line (\\d+)$`, "i").exec(ref);
  return m ? Number(m[1]) : null;
}

function lineCount(text: string): number {
  return text === "" ? 0 : text.split("\n").length;
}

function quotes(text: string | undefined, ref: string): boolean {
  // The model was sent the text masked (transport.ts), so that is what it quotes.
  return (
    ref.length >= MIN_QUOTED_REF_CHARS &&
    !!text &&
    maskSecrets(text).includes(ref)
  );
}

const PROBE_FIELDS: Record<string, (p: ProbeData) => boolean> = {
  status: (p) => p.status_code > 0,
  status_code: (p) => p.status_code > 0,
  final_url: (p) => !!p.final_url,
  headers: (p) => Object.keys(p.response_headers).length > 0,
  response_headers: (p) => Object.keys(p.response_headers).length > 0,
  body: (p) => p.body_snippet !== "",
  body_snippet: (p) => p.body_snippet !== "",
  error: (p) => !!p.error,
};

/**
 * Whether a citation points at something the call was actually given: a
 * probe field or header, a body line or a verbatim piece of the body, a header
 * either response carried, or what the scanner itself reported. A citation
 * the inputs do not hold is the model inventing its evidence.
 */
function refHolds(kind: EvidenceKind, ref: string, given: VerifyInputs) {
  const { probe, scannerSaw, finding } = given;
  switch (kind) {
    case "header":
      return (
        hasHeader(probe?.response_headers, ref) ||
        hasHeader(scannerSaw?.response_headers, ref)
      );
    case "probe":
      return (
        !!probe &&
        (PROBE_FIELDS[ref.toLowerCase()]?.(probe) ||
          hasHeader(probe.response_headers, ref))
      );
    case "body": {
      const n = lineRef(ref);
      if (n !== null) {
        return (
          (n >= 1 && n <= lineCount(probe?.body_snippet ?? "")) ||
          (finding?.evidenceExcerpts ?? []).some((e) => e?.line === n)
        );
      }
      return (
        quotes(probe?.body_snippet, ref) ||
        (finding?.evidenceExcerpts ?? []).some((e) => quotes(e?.value, ref))
      );
    }
    case "scanner_saw": {
      if (hasHeader(scannerSaw?.response_headers, ref)) return true;
      if (/^status(_code)?$/i.test(ref)) {
        return scannerSaw?.status_code !== undefined;
      }
      const evidence =
        typeof finding?.evidence === "string" ? finding.evidence : "";
      if (/^evidence$/i.test(ref)) return evidence !== "";
      const n = lineRef(ref, "evidence ");
      if (n !== null) return n >= 1 && n <= lineCount(evidence);
      return (
        quotes(evidence, ref) ||
        (finding?.evidenceExcerpts ?? []).some((e) => quotes(e?.value, ref))
      );
    }
  }
}

/**
 * The answer's "checked" lines in the stored shape: plain text only, at most
 * four of at most 160 characters, anything else dropped. A line keeps its
 * citation only when refHolds says the inputs contain it; otherwise it stays
 * as text alone, so no reason is ever shown with a reference the model made
 * up.
 */
function parseChecks(raw: unknown, given: VerifyInputs): AiCheck[] {
  if (!Array.isArray(raw)) return [];
  const checks: AiCheck[] = [];
  for (const entry of raw) {
    if (checks.length === MAX_CHECKS) break;
    const obj =
      entry && typeof entry === "object"
        ? (entry as Record<string, unknown>)
        : null;
    const rawText = typeof entry === "string" ? entry : obj?.text;
    if (typeof rawText !== "string") continue;
    const text = plainLine(rawText, MAX_CHECK_CHARS);
    if (!text) continue;
    const kind = obj?.kind as EvidenceKind;
    const ref =
      typeof obj?.ref === "string" ? plainLine(obj.ref, MAX_REF_CHARS) : null;
    checks.push(
      ref && EVIDENCE_KINDS.includes(kind) && refHolds(kind, ref, given)
        ? { text, evidence: { kind, ref } }
        : { text },
    );
  }
  return checks;
}

export function parseVerifyResponseText(
  findingId: string,
  text: string,
  given: VerifyInputs = {},
): VerifyResult | null {
  // Reasoning is never the answer: a reply cut off inside an unclosed <think>
  // carried a draft verdict the model had not committed to, and that draft
  // used to be parsed as the verdict.
  const clean = visibleText(text)
    .replace(/```(?:json)?\s*/g, "")
    .replace(/```/g, "")
    .trim();

  if (!clean) return null;

  const parsed = tryParseVerdictJson(clean);
  const answered = parsed?.verdict;
  if (
    answered === "confirmed" ||
    answered === "possible_fp" ||
    answered === "uncertain"
  ) {
    let verdict: AiVerdict = answered;
    const checks = parseChecks(parsed!.checked, given);
    let confidence =
      typeof parsed!.confidence === "number"
        ? Math.min(
            AI_CONFIDENCE_MAX,
            Math.max(60, Math.round(parsed!.confidence as number)),
          )
        : 70;
    // The rubric in VERIFY_SYSTEM_PROMPT, enforced rather than trusted: a
    // model's 95 is only worth something if a 95 cannot come with nothing
    // behind it, and an answer under the floor is a model saying it is unsure.
    if (checks.length === 0) {
      confidence = Math.min(confidence, NO_CHECKS_CONFIDENCE_CAP);
    }
    if (confidence < SURE_FROM) verdict = "uncertain";
    if (verdict === "uncertain") {
      confidence = Math.min(confidence, UNCERTAIN_CONFIDENCE_CAP);
    }
    const reason =
      typeof parsed!.reason === "string"
        ? (parsed!.reason as string).trim()
        : "";
    return { id: findingId, verdict, confidence, reason, checks };
  }

  // The model responded (HTTP 200, non-empty body) but didn't produce a
  // parseable verdict -- most often it hedged in prose instead of returning
  // JSON, typically because it felt it lacked enough evidence to decide.
  // Dropping the finding here (returning null) is how a finding silently
  // never gets reported on even though the AI did reply. Report it instead:
  // "uncertain", carrying the model's own full text as the reason (never
  // truncated, same as the confirmed/possible_fp path above), so every
  // finding sent to the AI comes back with SOME verdict and the user can
  // read exactly what the model actually said.
  return {
    id: findingId,
    verdict: "uncertain",
    confidence: 60,
    reason: `AI response was not a parseable verdict: ${clean}`,
    checks: [],
  };
}

/**
 * One marker id per fetched page, drawn after the page was fetched, so every
 * finding about that page starts with the same text. The provider then reads
 * the page from its prompt cache instead of being sent it again at full price.
 */
const pageBlockIds = globalSingleton(
  "vulnradar.verify-findings.pageBlockIds",
  () => new WeakMap<ProbeData, string>(),
);

function blockIdFor(probe: ProbeData): string {
  const id = pageBlockIds.get(probe) ?? newBlockId();
  pageBlockIds.set(probe, id);
  return id;
}

/**
 * The findings that get the most thinking: a critical or high one that rests
 * on a pattern or a weak signal, where the scanner is most often wrong and a
 * wrong verdict costs most.
 */
export function isHardFinding(finding: Vulnerability): boolean {
  if (finding.severity !== "critical" && finding.severity !== "high") {
    return false;
  }
  const evidenceClass = resolvedEvidenceClass(finding);
  return evidenceClass === "inferred" || evidenceClass === "heuristic";
}

export function buildVerifyPrompt(
  finding: Vulnerability,
  probe: ProbeData,
  extra: Pick<FindingContext, "scannerSaw" | "dnsContext"> = {},
): string {
  const liveProbe = probe.error
    ? { error: probe.error }
    : {
        status_code: probe.status_code,
        final_url: probe.final_url,
        response_headers: probe.response_headers,
        body_snippet: probe.body_snippet,
      };

  // The title, the evidence, the excerpts and the probe are what the scanned
  // site can write, so they go in the marked data block (see
  // VERIFY_SYSTEM_PROMPT). String() rather than the raw value, so an
  // element the old template could not turn into text still throws here and
  // isAskableFinding still leaves it out.
  //
  // evidenceExcerpts are the verbatim proof strings the original detector
  // already extracted (e.g. the exact script src or matched pattern), much
  // smaller and more targeted than body_snippet, which may not contain the
  // match at all for content deep in a large document.
  //
  // The page comes first and the finding last: what is the same for every
  // finding has to be the start of the prompt to be cached (blockIdFor).
  const data = {
    live_probe: liveProbe,
    // What the scan itself received, so the model can tell a site that
    // answers the scanner and the probe differently from a finding that is
    // wrong.
    ...(extra.scannerSaw
      ? { scanner_response_headers: extra.scannerSaw.response_headers }
      : {}),
    ...(extra.dnsContext ? { dns_context: extra.dnsContext } : {}),
    title: String(finding.title),
    evidence: String(finding.evidence),
    ...(finding.evidenceExcerpts && finding.evidenceExcerpts.length > 0
      ? { evidence_excerpts: finding.evidenceExcerpts }
      : {}),
    ...engineContext(finding),
  };

  return `Verify the ${APP_NAME} finding below using its live probe data.

${untrustedBlock(data, blockIdFor(probe))}

finding_id: ${finding.id}
category: ${finding.category}
severity: ${finding.severity}

Return only JSON: {"verdict":"confirmed|possible_fp|uncertain","confidence":60-${AI_CONFIDENCE_MAX},"reason":"one sentence citing specific live evidence, aim for roughly 300-500 characters but go longer if the evidence genuinely needs it","checked":[{"text":"what you looked at and what you saw, at most 160 characters","kind":"probe|header|body|scanner_saw","ref":"the field, header, line or exact text you read"}]}`;
}

/**
 * How strong the scanner's own evidence is, so the model can tell "the header
 * was absent in the response" from "a regex matched minified code". Inside the
 * data block, because on verify-batch every one of these came in the request
 * body.
 */
function engineContext(finding: Vulnerability): { engine?: object } {
  const evidenceClass = resolvedEvidenceClass(finding);
  const engine = {
    ...(evidenceClass ? { evidence_class: evidenceClass } : {}),
    ...(typeof finding.detectionMethod === "string"
      ? { detection_method: finding.detectionMethod }
      : {}),
    ...(typeof finding.confidence === "number"
      ? { confidence: finding.confidence }
      : {}),
    ...(Array.isArray(finding.confidenceFactors)
      ? {
          // An earlier pass's own verdict would only anchor this one. Rebuilt
          // field by field because on verify-batch the array is the body's.
          factors: finding.confidenceFactors
            .filter(
              (f) =>
                typeof f?.source === "string" &&
                f.source !== "ai" &&
                typeof f.effect === "number" &&
                typeof f.reason === "string",
            )
            .map(({ source, effect, reason }) => ({ source, effect, reason })),
        }
      : {}),
  };
  return Object.keys(engine).length > 0 ? { engine } : {};
}

/**
 * The class a finding's check resolves to, an unlisted check's method default
 * included. Not evidenceClassOf in lib/scanner/evidence-class.ts, which reads
 * only the listed checks and is all a browser export can load.
 */
function resolvedEvidenceClass(
  finding: Vulnerability,
): EvidenceClass | undefined {
  try {
    // evidenceOf returns resolveEvidence's whole result; its declared type
    // names only what combineConfidence reads.
    return (evidenceOf(finding) as ResolvedEvidence).evidenceClass;
  } catch {
    // A verify-batch element the resolver cannot read just goes without one.
    return undefined;
  }
}

/**
 * Room for the probe's response headers in the reserved ceiling. Node's HTTP
 * parser refuses a header block over 16 KB by default. The prompt carries the
 * block as indented JSON, a few bytes longer per header, so a target near
 * the limit can still outgrow this: admission measures the prompt it really
 * built and refuses that call rather than letting it overrun.
 */
const PROBE_HEADER_ALLOWANCE_BYTES = 16 * 1024;

const EMPTY_PROBE: ProbeData = {
  status_code: 0,
  final_url: "",
  response_headers: {},
  body_snippet: "",
};

/**
 * The most one finding's verification call can cost, before the probe has
 * run: the system prompt, the finding's own prompt, a full-size probe snippet
 * and header block, and the whole output allowance, each counted at one token
 * per byte (see lib/ai/token-ceiling.ts). The route reserves this.
 *
 * It counted three characters per token, and the target chooses most of the
 * prompt. A page of emoji, CJK text or symbol-heavy code tokenises far
 * denser than that, so one call could cost several times what was reserved
 * for it and the overrun was charged afterwards with a floor at zero.
 */
export function verifyCallCeiling(
  finding: Vulnerability,
  settings: Pick<VerifySettings, "maxTokens" | "probeBodySnippetChars">,
): number {
  return (
    admittedCallCeiling(finding, settings, EMPTY_PROBE) +
    settings.probeBodySnippetChars +
    PROBE_HEADER_ALLOWANCE_BYTES
  );
}

/**
 * What a call is admitted at once the probe has run: the same count over the
 * prompt actually built. It is exact where the reserved ceiling had to
 * assume, so a page with a small body or few headers leaves room for more
 * findings, and a target whose headers outgrow the allowance is refused
 * before the call instead of charged after it.
 */
export function admittedCallCeiling(
  finding: Vulnerability,
  settings: Pick<VerifySettings, "maxTokens">,
  probe: ProbeData,
  extra?: Pick<FindingContext, "scannerSaw" | "dnsContext">,
): number {
  const prompt = buildVerifyPrompt(finding, probe, extra);
  return (
    CALL_FRAMING_TOKENS +
    maxInputTokens(VERIFY_SYSTEM_PROMPT) +
    maxInputTokens(prompt) +
    settings.maxTokens
  );
}

/**
 * What a verification pass over `findings` should reserve: `estimate` covers
 * every finding at its reserved ceiling, and `minimum` is the first finding
 * admitted against an empty page, below which no call can run at all (the
 * pass admits findings in order and stops at the first one its budget cannot
 * cover).
 *
 * The minimum used to be the first finding's full reserved ceiling, which
 * assumes a full-size body and header block. Once that was counted at one
 * token per byte it came to most of a free plan's window, so an account was
 * refused after a fraction of its allowance. Asking less up front cannot
 * overspend: admitWithinBudget measures each call against the page it really
 * fetched and refuses a call that would not fit what was reserved.
 *
 * An element the pass never asks about (see isAskableFinding) is not priced.
 * Pricing the minimum on a leading null priced the bare template, below what
 * the first real finding needs, and let in an account that could then verify
 * nothing.
 */
export async function estimateVerifyTokens(
  findings: Vulnerability[],
): Promise<{ estimate: number; minimum: number }> {
  const askable = askableFindings(findings);
  if (askable.length === 0) return { estimate: 0, minimum: 0 };
  const settings = await resolveVerifySettings();
  const ceilings = askable.map((f) => verifyCallCeiling(f, settings));
  return {
    estimate: ceilings.reduce((sum, c) => sum + c, 0),
    minimum: admittedCallCeiling(askable[0], settings, EMPTY_PROBE),
  };
}

/**
 * The findings a pass asks about, in order (see isAskableFinding).
 */
function askableFindings(findings: Vulnerability[]): Vulnerability[] {
  return findings.filter(isAskableFinding);
}

/**
 * Whether a pass asks the AI about this element of a findings array.
 *
 * verify-batch takes its findings from the request body, and v3 hands two
 * kinds of element back as they were sent, unpriced, never sent to the model
 * and not counted in `attempted`. One is a null element. The other is one the
 * prompt builder cannot turn into text: an id, title, category, severity,
 * evidence or evidenceExcerpts that is an object whose toString is not a
 * function, that has no prototype to convert with, or that nests deeper than
 * the stack. 3.9.1 built that prompt inside the call, so the throw was
 * swallowed and the finding came back unverified; pricing builds it before
 * the gate, where it answered 500, and refusing it with a 400 would refuse
 * what 3.9.1 answered 200 for. The refusal belongs to the v4 contract.
 *
 * Everything else is asked about as 3.9.1 asked about it: a numeric, missing,
 * empty or long id, and a primitive element.
 */
export function isAskableFinding(element: unknown): element is Vulnerability {
  if (element == null) return false;
  try {
    buildVerifyPrompt(element as Vulnerability, EMPTY_PROBE);
    return true;
  } catch {
    return false;
  }
}

interface CallVerifyResult {
  result: VerifyResult | null;
  /** Real tokens the provider reported for this one call (0 if the call never reached a provider, or the provider omitted usage). */
  tokensUsed: number;
  /**
   * The provider answered 429. Distinct from every other failure because it
   * is the one where sending the NEXT finding is guaranteed to fail the same
   * way, and the one the user can act on (wait, or raise their plan).
   */
  rateLimited?: boolean;
  /**
   * The provider refused the credentials or does not know the model (401,
   * 403, 404). Like a 429, every remaining finding would fail the same way,
   * but unlike it waiting does not help: the configuration is wrong.
   */
  fatalStatus?: number;
  /**
   * The request went out and no usage figure came back: it timed out, the
   * connection dropped, or the provider answered without one. The provider
   * may still have billed it, so the budget counts it at its ceiling.
   */
  costUnknown?: boolean;
}

/** Statuses after which no further finding in the pass can succeed. */
const FATAL_STATUSES = new Set([401, 403, 404]);

async function callVerify(
  url: string,
  finding: Vulnerability,
  endpoint: AiEndpoint,
  context: FindingContext,
  settings: VerifySettings,
): Promise<CallVerifyResult> {
  const controller = new AbortController();
  // A reasoning model spends most of its wall clock before the first token,
  // and a finding that overruns lands as "no verdict" rather than
  // "uncertain", so the ceiling has to know what kind of call this is.
  const purpose = isHardFinding(finding) ? "hard" : "verify";
  const callTimeoutMs = resolveAiCallTimeoutMs(
    endpoint.baseUrl,
    endpoint.model,
    purpose,
    settings.callTimeoutMs,
    settings.reasoningTimeoutMultiplier,
  );
  const timer = setTimeout(() => controller.abort(), callTimeoutMs);
  const prompt = buildVerifyPrompt(finding, context.probe, context);

  try {
    // Reasoning on every API shape, not only Anthropic's. Without it every
    // GPT-5, o-series, Gemini 3 and Grok 4 verdict was a snap judgement, on a
    // question whose answer is shown to the user as a statement about their
    // security. An endpoint that refuses the field is retried without it by
    // the transport, so the verdict is not thrown away over a quality knob.
    const res = await postChatCompletion(endpoint, {
      system: VERIFY_SYSTEM_PROMPT,
      prompt,
      maxTokens: settings.maxTokens,
      reasoning: purpose,
      scope: "AI-VERIFY",
      signal: controller.signal,
    });

    if (!res.ok) {
      // A 429 is reported once, by verifyInChunks, for the whole pass: one
      // line per finding turned a single rate limit into dozens of identical
      // error-log rows. The transport hands both API shapes' failures back
      // as the same value, so this is the one place the mapping is written.
      if (res.status === 429) {
        return { result: null, tokensUsed: 0, rateLimited: true };
      }
      if (FATAL_STATUSES.has(res.status)) {
        return { result: null, tokensUsed: 0, fatalStatus: res.status };
      }
      // The finding id and URL come from the request body on verify-batch,
      // the detail from the provider and the base URL from a user's own
      // settings, and every console.error lands in Admin > Error Logs.
      console.error(
        `[AI-VERIFY] HTTP ${res.status} from ${logValue(endpoint.baseUrl)} for "${logValue(finding.id)}": ${logValue(res.detail, 300)}`,
      );
      return { result: null, tokensUsed: 0 };
    }

    const parsed = parseVerifyResponseText(finding.id, res.text, {
      finding,
      probe: context.probe,
      scannerSaw: context.scannerSaw,
    });
    return {
      result: parsed && {
        ...parsed,
        model: endpoint.model,
        checkedAt: new Date().toISOString(),
        probeStatus: "ok",
      },
      tokensUsed: res.tokensUsed,
      ...(res.tokensUsed > 0 ? {} : { costUnknown: true }),
    };
  } catch (err) {
    // No "%s" placeholder: the admin error log (lib/database/error-log-capture.ts)
    // records the raw arguments, so it showed up there literally as
    // `callVerify failed for "%s"`. The first argument is a constant for the
    // same reason in reverse: console.error reads format specifiers from it,
    // and a finding id is request text that could carry one.
    console.error(
      "[AI-VERIFY] callVerify failed for",
      `"${logValue(finding.id)}":`,
      logSafeError(err, 300),
    );
    return { result: null, tokensUsed: 0, costUnknown: true };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Each verdict under the index of the finding it was asked about, in the
 * array the pass was given. Not keyed by finding id: v3 takes a repeated id,
 * and an id map handed one call's verdict to every finding carrying it, so a
 * finding the budget stopped before came back judged. The id is kept on the
 * verdict for the feedback rows, which are keyed by it.
 */
type PositionedVerdicts = Map<number, VerifyResult>;

/** What a finding's call is given besides the finding (see buildPassContext). */
type ContextFor = (finding: Vulnerability) => FindingContext;

/**
 * The verdict for a finding whose probe was a refusal, a challenge or an
 * error. The probe's headers are the gate's, not the site's, so there is
 * nothing to judge the finding against: it is left uncertain without a model
 * call, which costs no tokens and, because "uncertain" has no feedback
 * mapping, writes nothing to "Mark this result".
 */
const COULD_NOT_RECHECK: Record<Exclude<ProbeStatus, "ok">, string> = {
  challenge: "Could not re-check: the site answered with a challenge.",
  blocked: "Could not re-check: the site refused the request.",
  error: "Could not re-check: the request to the site failed.",
};

function unusableProbeVerdict(
  finding: Vulnerability,
  probe: ProbeData,
): VerifyResult {
  const status = probe.probe_status ?? "error";
  return {
    id: finding.id,
    verdict: "uncertain",
    confidence: 60,
    reason: `${probe.error ?? "The verification probe was not the site's page"}. Nothing was sent to the AI for this finding.`,
    checks: [{ text: COULD_NOT_RECHECK[status === "ok" ? "error" : status] }],
    checkedAt: new Date().toISOString(),
    probeStatus: status,
  };
}

/**
 * Verifies findings in fixed-size concurrent chunks instead of firing every
 * finding at once. Two problems this fixes versus one big Promise.race
 * over the whole batch: unbounded fan-out can trip provider rate limits on
 * large scans, and racing a single global timeout against the whole batch
 * discards every result — including ones that already finished — the
 * instant the deadline hits. Chunking means only the chunk in flight when
 * the deadline passes is at risk, and onChunkDone lets the caller persist
 * verdicts incrementally so a scan with hundreds of findings keeps whatever
 * got verified even if it runs out of time before covering all of them.
 */
interface VerifyInChunksResult {
  verdicts: PositionedVerdicts;
  /** Sum of every call's real token usage across the whole batch, regardless of whether that call produced a usable verdict. */
  totalTokens: number;
  /** The provider rate-limited the pass, which was stopped there. */
  rateLimited: boolean;
  /** The reservation could not cover the next finding, so the pass stopped. */
  budgetExhausted: boolean;
}

/**
 * The next findings the budget can pay for, in order, up to one chunk. Stops
 * at the first finding that does not fit rather than skipping ahead to a
 * cheaper one, so what is left unverified is a contiguous tail the outcome
 * can describe.
 */
function admitWithinBudget(
  findings: Vulnerability[],
  remaining: number,
  settings: VerifySettings,
  contextFor: ContextFor,
): { finding: Vulnerability; ceiling: number }[] {
  const admitted: { finding: Vulnerability; ceiling: number }[] = [];
  let room = remaining;
  for (const finding of findings) {
    const context = contextFor(finding);
    const ceiling = admittedCallCeiling(
      finding,
      settings,
      context.probe,
      context,
    );
    if (ceiling > room) break;
    admitted.push({ finding, ceiling });
    room -= ceiling;
  }
  return admitted;
}

async function verifyInChunks(
  url: string,
  findings: Vulnerability[],
  endpoint: AiEndpoint,
  contextFor: ContextFor,
  deadline: number,
  settings: VerifySettings,
  budget: number | null,
  spent: { tokens: number },
  onChunkDone?: (verdicts: PositionedVerdicts) => Promise<void> | void,
): Promise<VerifyInChunksResult> {
  const verdicts: PositionedVerdicts = new Map();
  let rateLimited = false;
  let budgetExhausted = false;
  let fatalStatus: number | undefined;

  // What admission has counted against the budget. It differs from
  // spent.tokens, which is what the account is charged, only for a call whose
  // cost is unknown (see CallVerifyResult.costUnknown): that one is settled at
  // zero but counted here at its ceiling. Counting it at zero let a pass whose
  // calls all timed out admit every finding, however small the budget.
  let held = 0;
  let next = 0;
  // An element the pass does not ask about (a null one, or one the prompt
  // builder cannot read, see isAskableFinding) is left out before any chunk
  // is formed, so it takes no slot and no admission, and applyVerdicts hands
  // it back as it was sent.
  const allAskable = findings.flatMap((finding, position) =>
    isAskableFinding(finding) ? [{ finding, position }] : [],
  );
  // A finding whose probe was not the site's page is answered here, before
  // admission, so it takes no budget and no chunk slot.
  const askable = allAskable.filter(({ finding, position }) => {
    const { probe } = contextFor(finding);
    if (isUsableProbe(probe)) return true;
    verdicts.set(position, unusableProbeVerdict(finding, probe));
    return false;
  });
  // The loop below persists after each chunk; a pass with nothing left to ask
  // would otherwise never write these.
  if (verdicts.size > 0) await onChunkDone?.(verdicts);
  while (next < askable.length) {
    if (Date.now() >= deadline) break;

    let group = askable.slice(next, next + settings.chunkSize);
    let ceilings: number[] = [];
    // Each call is admitted at its worst case, so the pass cannot spend past
    // what the gate reserved for it even if every call in a chunk comes back
    // at its ceiling. Real calls cost less, so the room they leave is used by
    // the chunks after them.
    if (budget !== null) {
      const admitted = admitWithinBudget(
        group.map((g) => g.finding),
        budget - held,
        settings,
        contextFor,
      );
      if (admitted.length === 0) {
        budgetExhausted = true;
        break;
      }
      group = group.slice(0, admitted.length);
      ceilings = admitted.map((a) => a.ceiling);
    }
    next += group.length;

    const settled = await Promise.allSettled(
      group.map((g) =>
        callVerify(url, g.finding, endpoint, contextFor(g.finding), settings),
      ),
    );

    for (const [i, r] of settled.entries()) {
      if (r.status === "fulfilled") {
        spent.tokens += r.value.tokensUsed;
        held += r.value.costUnknown ? (ceilings[i] ?? 0) : r.value.tokensUsed;
        if (r.value.rateLimited) rateLimited = true;
        if (r.value.fatalStatus) fatalStatus = r.value.fatalStatus;
        if (r.value.result) verdicts.set(group[i].position, r.value.result);
      }
    }

    // Awaited so a slow chunk's persistence can't land after (and clobber)
    // a later, more-complete chunk's write.
    await onChunkDone?.(verdicts);

    // Once the provider has said 429, every remaining chunk would be refused
    // the same way. It used to carry on regardless: a scan with forty
    // findings sent forty requests into the same limit, logged forty identical
    // errors, and made the limit last longer by adding to it.
    //
    // On verify-batch the URL and the findings array are the request body,
    // so both go through logValue. The route checks that the url is an http
    // or https address and that findings is an array within the batch cap
    // whose elements are not otherwise checked: one the prompt builder cannot
    // read is skipped (isAskableFinding), an id may be a number or missing,
    // and the count is escaped with the rest rather than trusted to be the
    // number those checks imply.
    if (rateLimited) {
      console.error(
        `[AI-VERIFY] ${logValue(endpoint.baseUrl)} rate-limited the pass for ${logValue(url)}; stopped after ${verdicts.size} of ${logValue(allAskable.length)} verdicts.`,
      );
      break;
    }
    if (fatalStatus) {
      console.error(
        `[AI-VERIFY] ${logValue(endpoint.baseUrl)} returned ${fatalStatus} for model ${logValue(endpoint.model)} verifying ${logValue(url)}; stopped after ${verdicts.size} of ${logValue(allAskable.length)} verdicts. Check the AI key and model.`,
      );
      break;
    }
  }

  return {
    verdicts,
    totalTokens: spent.tokens,
    rateLimited,
    budgetExhausted,
  };
}

/**
 * Closes the route's reservation with the pass's real token count, which
 * returns the unused part of it (see settleAiTokens). Called from a finally,
 * so a pass that returns early or throws still gives the reservation back.
 * Non-fatal: a failure here never fails the surrounding verification call.
 */
async function settleVerifyTokens(
  reservation: AiTokenReservation | null,
  totalTokens: number,
): Promise<void> {
  if (!reservation) return;
  try {
    await settleAiTokens(reservation, totalTokens);
  } catch (err) {
    console.error(
      "[AI-VERIFY] Failed to settle token usage (non-fatal):",
      err instanceof Error ? err.message : err,
    );
  }
}

/**
 * Verifies a caller-supplied findings array, and says whether the pass
 * actually happened.
 *
 * The findings alone cannot say that: "the AI looked and cleared everything",
 * "no AI endpoint is configured" and "the provider was down for every chunk"
 * are all the same array. runAiVerification answers with
 * AiVerificationOutcome for the scan page, and this gives the batch the same
 * answer.
 *
 * Nothing is persisted and nothing extra is logged: the caller has the outcome
 * to act on. A batch with nothing in it counts as configured, as it does for
 * runAiVerification, because no endpoint was looked for.
 *
 * `reservation` is what the route's reserveAiTokens gate took for this pass:
 * the pass is held to its budget and settles it with the real count. It is a
 * required argument on purpose, null only for a caller that charges nobody
 * (an evaluation run, a test), so a new route cannot verify on the operator's
 * key by forgetting the gate.
 */
export async function verifyFindingsBatchWithOutcome(
  url: string,
  findings: Vulnerability[],
  userId: number | null,
  reservation: AiTokenReservation | null,
): Promise<{ findings: Vulnerability[]; outcome: AiVerificationOutcome }> {
  const spent = { tokens: 0 };
  try {
    // `attempted` counts what there was to ask about. An element the pass
    // does not ask about (isAskableFinding) is handed back as sent rather
    // than judged, so counting it would report it as stopped by the budget or
    // the provider when neither reached it. A batch with nothing else in it
    // returns here, before the endpoint lookup and the probe of the target:
    // nothing in it would use either.
    const attempted = askableFindings(findings).length;
    if (attempted === 0) {
      return {
        findings,
        outcome: { configured: true, verdicts: 0, attempted: 0 },
      };
    }

    const endpoint = await resolveEndpointFor(userId);

    if (!endpoint) {
      return {
        findings,
        outcome: { configured: false, verdicts: 0, attempted },
      };
    }
    if (isUnreadableAiKey(endpoint)) {
      return { findings, outcome: unreadableKeyOutcome(attempted) };
    }

    const settings = await resolveVerifySettings();
    const contextFor = await buildPassContext(url, askableFindings(findings), {
      probeTimeoutMs: settings.probeTimeoutMs,
      probeBodySnippetChars: settings.probeBodySnippetChars,
    });
    const deadline = Date.now() + settings.totalTimeoutMs;
    const pass = await verifyInChunks(
      url,
      findings,
      endpoint,
      contextFor,
      deadline,
      settings,
      reservation?.budget ?? null,
      spent,
    );

    return {
      findings: applyVerdicts(findings, pass.verdicts),
      outcome: passOutcome(pass, attempted),
    };
  } finally {
    await settleVerifyTokens(reservation, spent.tokens);
  }
}

/**
 * Maps an AI verdict onto the user-facing "Mark this result" feedback
 * verdict (components/scanner/issue-detail.tsx's FindingFeedback, persisted
 * via app/api/v3/scan/feedback/route.ts's scan_finding_feedback table) so
 * a finding AI already confirmed or flagged as a likely false positive
 * carries that suggestion. The row is the AI's, not the user's: the finding
 * view shows it as a suggestion with no button pressed, it suppresses nothing
 * (owner decision T2), and only a click makes it a verdict. "uncertain" has
 * no entry on purpose: none of the three feedback options (confirmed/false_positive/
 * not_applicable) honestly represents "the AI couldn't tell", so that case
 * is left for a human to actually decide rather than guessed at.
 */
const AI_VERDICT_TO_FEEDBACK: Partial<Record<AiVerdict, string>> = {
  confirmed: "confirmed",
  possible_fp: "false_positive",
};

/**
 * Records the AI's own verdict as a suggestion on "Mark this result", one row per
 * finding that has a mapped verdict (see AI_VERDICT_TO_FEEDBACK). Uses
 * ON CONFLICT DO NOTHING, not DO UPDATE: this only fills in a gap where
 * nothing has been decided yet. It never overwrites an existing row,
 * whether that row came from the user's own earlier click or from an
 * earlier AI-verify run, so "the user can change it if they disagree"
 * always wins once they've actually made a choice. Best-effort: a failure
 * here never fails the surrounding AI verification call.
 */
async function syncFeedbackFromAiVerdicts(
  userId: number | null | undefined,
  scanHistoryId: number | null | undefined,
  url: string,
  verdicts: PositionedVerdicts,
): Promise<void> {
  if (!userId) return;

  const findingIds: string[] = [];
  const feedbackVerdicts: string[] = [];
  const reasons: string[] = [];
  const probeStatuses: string[] = [];
  for (const v of verdicts.values()) {
    const feedbackVerdict = AI_VERDICT_TO_FEEDBACK[v.verdict];
    if (!feedbackVerdict) continue;
    findingIds.push(v.id);
    feedbackVerdicts.push(feedbackVerdict);
    // The model's text can carry a NUL, which a TEXT column refuses for the
    // whole statement.
    reasons.push(maskSecrets(v.reason.replaceAll("\u0000", "")));
    probeStatuses.push(v.probeStatus ?? "ok");
  }
  if (findingIds.length === 0) return;

  // One statement for the whole chunk. This ran a query per finding, so a
  // chunk of ten meant ten round trips, and a failure that applied to all of
  // them (see below) was logged ten times over.
  const insert = (historyId: number | null) =>
    pool.query(
      `INSERT INTO scan_finding_feedback
         (user_id, scan_history_id, finding_id, finding_url, verdict, notes, source,
          ai_reason, ai_probe_status)
       SELECT $1, $2, f.finding_id, $3, f.verdict,
              '${AI_FEEDBACK_NOTE}', 'ai', f.reason, f.probe_status
         FROM UNNEST($4::text[], $5::text[], $6::text[], $7::text[])
              AS f(finding_id, verdict, reason, probe_status)
       ON CONFLICT (user_id, finding_id, finding_url) DO NOTHING`,
      [
        userId,
        historyId,
        url,
        findingIds,
        feedbackVerdicts,
        reasons,
        probeStatuses,
      ],
    );

  try {
    await insert(scanHistoryId ?? null);
  } catch (err) {
    // 23503 is foreign_key_violation: the scan row went away while we were
    // verifying it, which a delete or a "Clear history" during a run that
    // can last minutes will do. The verdicts are still worth keeping, and
    // the schema already says so: scan_history_id is nullable and the
    // constraint is ON DELETE SET NULL, so a feedback row is designed to
    // outlive its scan. Re-insert unlinked rather than throw the chunk away
    // and log a foreign key error once per finding for something benign.
    if ((err as { code?: string })?.code === "23503") {
      try {
        await insert(null);
        return;
      } catch (unlinkedErr) {
        console.error(
          "[AI-VERIFY] Could not record 'Mark this result' feedback unlinked either (non-fatal):",
          unlinkedErr instanceof Error ? unlinkedErr.message : unlinkedErr,
        );
        return;
      }
    }
    console.error(
      `[AI-VERIFY] Failed to sync 'Mark this result' feedback for ${findingIds.length} finding(s) (non-fatal):`,
      err instanceof Error ? err.message : err,
    );
  }
}

function applyVerdicts(
  findings: Vulnerability[],
  verdicts: PositionedVerdicts,
): Vulnerability[] {
  return findings.map((f, position) => {
    // No verdict at this position covers every finding the pass did not get
    // an answer for: one it skipped, one after the stop, one whose call
    // failed. Each comes back as it was sent, whatever its id.
    const v = verdicts.get(position);
    if (!v) return f;
    // The model read the page itself, so its answer can quote what the
    // finding no longer does.
    const judged: Vulnerability = maskFinding({
      ...f,
      aiVerdict: v.verdict,
      aiConfidence: v.confidence,
      aiReason: v.reason,
      aiChecks: v.checks,
      aiModel: v.model,
      aiCheckedAt: v.checkedAt,
    });
    // The verdict moves the confidence shown on the finding and its reasons,
    // nothing else: no score or grade is recomputed here, and the grade's own
    // confidence reads no AI factor (owner decision T2), because the site
    // being judged wrote the page the verifier read.
    try {
      return {
        ...judged,
        // combineConfidence reads the ai factor from aiVerdict/aiConfidence.
        ...combineConfidence(judged),
      };
    } catch {
      // verify-batch hands back elements of any shape it was sent; one the
      // confidence model cannot read keeps the confidence it came with.
      return judged;
    }
  });
}

/**
 * Whether the verification pass actually happened, for the caller to say so.
 *
 * It used to return void, and the route answered `success: true` either way,
 * so "the AI looked and cleared everything" and "no AI endpoint is configured"
 * and "the provider was down for every chunk" all arrived at the browser as
 * the same green modal reading "AI didn't confirm any findings". On a security
 * tool that is the worst direction for an ambiguity to fall in.
 */
export interface AiVerificationOutcome {
  /** An endpoint resolved at all (instance config, or the user's own key). */
  configured: boolean;
  /**
   * Findings that came back with a verdict, counted per finding rather than
   * per distinct id. Zero means nothing was judged.
   */
  verdicts: number;
  /** Findings there were to ask about: see isAskableFinding for what is not. */
  attempted: number;
  /**
   * The AI provider refused the pass with a rate limit. The modal says so
   * specifically: "try again in a minute" is the right advice for an outage
   * and the wrong one for a plan limit that resets on the provider's
   * schedule.
   */
  rateLimited?: boolean;
  /**
   * The account's AI allowance and credits covered only part of the pass,
   * which stopped at the first finding they could not pay for. `verdicts`
   * against `attempted` says how far it got.
   */
  budgetExhausted?: boolean;
  /**
   * Why the pass was refused, in words for the user, when the reason is
   * theirs to fix: today only a saved AI key that no longer decrypts.
   */
  message?: string;
}

/** A pass refused because the user's saved key does not decrypt. */
function unreadableKeyOutcome(attempted: number): AiVerificationOutcome {
  return {
    configured: true,
    verdicts: 0,
    attempted,
    message: UNREADABLE_AI_KEY_MESSAGE,
  };
}

/** The outcome of a pass that ran. Both routes report through this, so they count alike. */
function passOutcome(
  pass: VerifyInChunksResult,
  attempted: number,
): AiVerificationOutcome {
  return {
    configured: true,
    verdicts: pass.verdicts.size,
    attempted,
    ...(pass.rateLimited ? { rateLimited: true } : {}),
    ...(pass.budgetExhausted ? { budgetExhausted: true } : {}),
  };
}

/**
 * What the stored scan itself received on its entry page, for the prompt to
 * set beside the probe. Best-effort: a scan row that cannot be read leaves the
 * pass exactly as it was, judging against the probe alone.
 */
async function readScannerSaw(
  scanHistoryId: number,
): Promise<ScannerSaw | undefined> {
  try {
    const result = await pool.query(
      "SELECT response_headers, result_meta FROM scan_history WHERE id = $1",
      [scanHistoryId],
    );
    const row = result?.rows?.[0];
    return row ? scannerSawFromRow(row) : undefined;
  } catch (err) {
    console.error(
      "[AI-VERIFY] Could not read the scan's own response (non-fatal):",
      err instanceof Error ? err.message : err,
    );
    return undefined;
  }
}

/**
 * Writes a chunk's verdicts onto the stored scan. The row is read again under
 * a lock and the verdicts are applied to the findings as they are now, matched
 * by id, so a re-check or another Re-run that finished while the pass was
 * running keeps its change. Writing back the array read when the request began
 * overwrote both.
 */
async function saveVerdicts(
  scanHistoryId: number,
  allFindings: Vulnerability[],
  partial: PositionedVerdicts,
): Promise<void> {
  // A repeated id is told apart by how many of it came before, as the pass
  // does by position, so two findings that share one keep their own verdicts.
  const keyOf = (id: unknown, seen: Map<string, number>): string | null => {
    if (typeof id !== "string") return null;
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    return `${id}#${n}`;
  };
  const byKey = new Map<string, VerifyResult>();
  const seenBefore = new Map<string, number>();
  allFindings.forEach((f, position) => {
    const key = keyOf(f?.id, seenBefore);
    const verdict = partial.get(position);
    if (key && verdict) byKey.set(key, verdict);
  });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ findings: unknown }>(
      "SELECT findings FROM scan_history WHERE id = $1 FOR UPDATE",
      [scanHistoryId],
    );
    const current = rows[0]?.findings;
    if (!Array.isArray(current)) {
      await client.query("ROLLBACK");
      return;
    }
    const fresh: PositionedVerdicts = new Map();
    const seenNow = new Map<string, number>();
    current.forEach((f: Vulnerability | null, position) => {
      const key = keyOf(f?.id, seenNow);
      const verdict = key ? byKey.get(key) : undefined;
      if (verdict) fresh.set(position, verdict);
    });
    await client.query("UPDATE scan_history SET findings = $1 WHERE id = $2", [
      JSON.stringify(applyVerdicts(current, fresh)),
      scanHistoryId,
    ]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Verifies a stored scan's findings and writes the verdicts back onto it.
 * `reservation` is the route's reserveAiTokens gate, as for
 * verifyFindingsBatchWithOutcome: the pass is held to its budget and settles
 * it, on every path out of here.
 *
 * `onlyFindingId` is the Re-run on one finding: only that finding is asked
 * about, and the other findings are written back as they are stored, so they
 * keep their verdicts.
 */
export async function runAiVerification(
  url: string,
  allFindings: Vulnerability[],
  scanHistoryId: number,
  userId: number | null,
  reservation: AiTokenReservation | null,
  onlyFindingId?: string,
): Promise<AiVerificationOutcome> {
  const spent = { tokens: 0 };
  // A finding left out becomes a null slot, which the pass never asks about
  // and applyVerdicts hands back untouched, so positions still line up.
  const findings =
    onlyFindingId === undefined
      ? allFindings
      : (allFindings.map((f) =>
          f?.id === onlyFindingId ? f : null,
        ) as Vulnerability[]);
  try {
    const attempted = askableFindings(findings).length;
    if (attempted === 0) {
      return { configured: true, verdicts: 0, attempted: 0 };
    }

    const endpoint = await resolveEndpointFor(userId);

    if (!endpoint) {
      console.error(
        "[AI-VERIFY] No endpoint resolved. Check AI_BASE_URL and AI_PROVIDER, or the user's own AI settings.",
      );
      return { configured: false, verdicts: 0, attempted };
    }
    if (isUnreadableAiKey(endpoint)) return unreadableKeyOutcome(attempted);

    const settings = await resolveVerifySettings();
    const contextFor = await buildPassContext(url, askableFindings(findings), {
      probeTimeoutMs: settings.probeTimeoutMs,
      probeBodySnippetChars: settings.probeBodySnippetChars,
      scannerSaw: await readScannerSaw(scanHistoryId),
    });
    const deadline = Date.now() + settings.totalTimeoutMs;

    // Verdicts are written to scan_history after every chunk, not just once
    // at the end, so a scan with a lot of findings keeps whatever got
    // verified even if the process is cut off (by the deadline above, or by
    // the calling route's own request timeout) before covering all of them.
    const pass = await verifyInChunks(
      url,
      findings,
      endpoint,
      contextFor,
      deadline,
      settings,
      reservation?.budget ?? null,
      spent,
      async (partial) => {
        try {
          await saveVerdicts(scanHistoryId, allFindings, partial);
        } catch (err) {
          console.error(
            "[AI-VERIFY] DB update failed:",
            err instanceof Error ? err.message : err,
          );
        }
        await syncFeedbackFromAiVerdicts(userId, scanHistoryId, url, partial);
      },
    );

    // A pass the budget stopped before its first finding judged nothing
    // because of the account, not the endpoint, so it is not reported as an
    // endpoint failure.
    if (pass.verdicts.size === 0 && !pass.budgetExhausted) {
      console.error(
        `[AI-VERIFY] All ${attempted} findings returned null or timed out for ${logValue(url)}. Check the configured AI endpoint and model.`,
      );
    }

    return passOutcome(pass, attempted);
  } finally {
    await settleVerifyTokens(reservation, spent.tokens);
  }
}
